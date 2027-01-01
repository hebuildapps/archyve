import { createClient } from '@supabase/supabase-js';
import { NormalizedPaper, ResearchResult, Source } from '@archyve/shared';
import { checkSavedDossier } from '@/lib/ai/savedDossier';
import type { AnalyzeOutcome } from '@/lib/observability/outcomes';
import { findImplementations } from '@/lib/enrichment/github';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || '';

// Suppress client instantiation if env vars are missing
let supabase: any = null;

try {
  if (supabaseUrl && supabaseServiceKey) {
    supabase = createClient(supabaseUrl, supabaseServiceKey, {
      auth: {
        persistSession: false,
      },
    });
  } else {
    console.warn('Supabase credentials missing. Persistent DB is disabled.');
  }
} catch (e) {
  console.error('Failed to initialize Supabase client:', e);
}

export interface StoredPaperData {
  paper: NormalizedPaper;
  /** Null when the saved assessment does not pass the checks that new ones must pass. */
  result: ResearchResult | null;
}

/** A search pattern that matches one DOI in any letter case. Signs that stand for "anything" are taken literally. */
export const doiPattern = (doi: string) => doi.replace(/[\\%_]/g, '\\$&').replace(/\*/g, '_');

/**
 * Retrieve a stored paper and its research dossier by URL or DOI.
 */
export async function getStoredPaper(url: string, doi?: string | null): Promise<StoredPaperData | null> {
  if (!supabase) return null;

  try {
    // DOIs have no letter case, but older rows keep the publisher's spelling.
    const findBy = (column: 'doi' | 'url', value: string) => {
      const rows = supabase!
        .from('papers')
        .select(`
        *,
        research_results (
          *,
          sources (*)
        )
      `);
      return (column === 'doi' ? rows.ilike('doi', doiPattern(value)).order('updated_at', { ascending: false }) : rows.eq('url', value))
        .limit(1).maybeSingle();
    };

    // Search by DOI first (preferred), then by URL. The stored DOI can differ from the one
    // derived from the URL (e.g. an arXiv paper saved under its journal DOI).
    let { data, error } = doi ? await findBy('doi', doi) : await findBy('url', url);
    if (doi && !error && !data?.research_results) {
      ({ data, error } = await findBy('url', url));
    }

    if (error) {
      console.error('Supabase get paper error:', error);
      return null;
    }

    if (!data || !data.research_results) {
      return null;
    }

    const paperDb = data;
    const resultDb = data.research_results;

    const paper: NormalizedPaper = {
      title: paperDb.title,
      authors: paperDb.authors,
      doi: paperDb.doi,
      publisher: paperDb.publisher,
      publicationYear: paperDb.publication_year,
      venue: paperDb.venue,
      url: paperDb.url,
      abstract: paperDb.abstract,
      publisherId: paperDb.publisher_id,
      confidenceScore: paperDb.confidence_score,
    };

    const sources: Source[] = (resultDb.sources || []).map((s: any) => ({
      id: s.id || String(s.source_id),
      name: s.name,
      url: s.url,
      type: s.type,
      confidence: s.confidence,
    }));

    const result: ResearchResult = {
      summary: resultDb.summary,
      keyContributions: resultDb.key_contributions,
      contributionEvidence: resultDb.read_recommendation.contributionEvidence,
      readRecommendation: {
        score: resultDb.read_recommendation.score,
        explanation: resultDb.read_recommendation.explanation,
        relevanceTopics: resultDb.read_recommendation.relevanceTopics,
        difficulty: resultDb.read_recommendation.difficulty,
        estimatedReadingTime: resultDb.read_recommendation.estimatedReadingTime,
      },
      openAccess: {
        available: resultDb.open_access.available,
        sourceName: resultDb.open_access.sourceName,
        url: resultDb.open_access.url,
      },
      researchContext: resultDb.research_context,
      relatedConcepts: resultDb.related_concepts,
      relatedPapers: resultDb.related_papers || [],
      // Links saved before evidence was recorded came from a title search, which was often wrong.
      implementations: (resultDb.implementations || []).filter((link: { evidence?: string }) => link.evidence),
      sources: sources,
    };
    if (resultDb.implementations?.some((link: { unchecked?: boolean }) => link.unchecked)) {
      const found = await findImplementations(paper).catch(() => null);
      if (found) {
        result.implementations = found;
        await supabase.from('research_results').update({ implementations: found }).eq('id', resultDb.id);
      }
    }

    return { paper, result: checkSavedDossier(result, paper) };
  } catch (error) {
    console.error('Supabase query exception:', error);
    return null;
  }
}

/**
 * Stores or updates a paper and its associated AI intelligence dossier.
 */
export async function storePaperResult(
  paper: NormalizedPaper,
  result: ResearchResult
): Promise<string | null> {
  if (!supabase) return null;

  try {
    // 1. Insert or update the paper record
    const paperPayload = {
      title: paper.title,
      authors: paper.authors,
      doi: paper.doi || null,
      publisher: paper.publisher,
      publication_year: paper.publicationYear || null,
      venue: paper.venue || null,
      url: paper.url,
      abstract: paper.abstract || null,
      publisher_id: paper.publisherId || null,
      confidence_score: paper.confidenceScore,
      updated_at: new Date().toISOString(),
    };

    // The same paper may be saved under another link. A second row with its DOI is refused, so update that one.
    if (paper.doi) {
      const { data: same } = await supabase.from('papers').select('url').ilike('doi', doiPattern(paper.doi))
        .order('updated_at', { ascending: false }).limit(1).maybeSingle();
      if (same) paperPayload.url = same.url;
    }

    // Upsert using URL as the unique constraint
    const { data: paperData, error: paperError } = await supabase
      .from('papers')
      .upsert(paperPayload, { onConflict: 'url' })
      .select('id')
      .single();

    if (paperError || !paperData) {
      console.error('Supabase paper store error:', paperError);
      return null;
    }

    const paperId = paperData.id;

    // 2. Insert or update the research result record
    const resultPayload = {
      paper_id: paperId,
      summary: result.summary,
      key_contributions: result.keyContributions,
      // Kept inside this JSON column so the quotes need no database change.
      read_recommendation: { ...result.readRecommendation, contributionEvidence: result.contributionEvidence },
      open_access: result.openAccess,
      research_context: result.researchContext,
      related_concepts: result.relatedConcepts,
      related_papers: result.relatedPapers,
      // The mark makes the next reader's visit search again.
      implementations: result.codeUnchecked ? [{ unchecked: true }] : result.implementations,
      updated_at: new Date().toISOString(),
    };

    const { data: resultData, error: resultError } = await supabase
      .from('research_results')
      .upsert(resultPayload, { onConflict: 'paper_id' })
      .select('id')
      .single();

    if (resultError || !resultData) {
      console.error('Supabase research result store error:', resultError);
      return null;
    }

    const resultId = resultData.id;

    // 3. Re-insert source attributions
    // First, delete old sources linked to this research result
    await supabase.from('sources').delete().eq('research_result_id', resultId);

    if (result.sources && result.sources.length > 0) {
      const sourcesPayload = result.sources.map((s) => ({
        research_result_id: resultId,
        name: s.name,
        url: s.url,
        type: s.type,
        confidence: s.confidence || null,
      }));

      const { error: sourcesError } = await supabase.from('sources').insert(sourcesPayload);
      if (sourcesError) {
        console.error('Supabase sources insertion error:', sourcesError);
        return null;
      }
    }

    return paperId;
  } catch (error) {
    console.error('Supabase store transaction exception:', error);
    return null;
  }
}

/**
 * Log analytics event for requests
 */
export async function logAnalytics(
  paperId: string | null,
  triggerType: string,
  cacheHit: boolean,
  latencyMs: number
): Promise<void> {
  if (!supabase) return;
  try {
    await supabase.from('analytics').insert({
      paper_id: paperId || null,
      trigger_type: triggerType,
      cache_hit: cacheHit,
      latency_ms: latencyMs,
    });
  } catch (error) {
    console.error('Analytics log exception:', error);
  }
}

/**
 * Save how one stage of an Analyze attempt ended. A retried stage replaces its earlier row.
 */
export async function storeOutcome(outcome: AnalyzeOutcome): Promise<void> {
  if (!supabase) return;
  const { error } = await supabase
    .from('analyze_outcomes')
    .upsert(outcome, { onConflict: 'attempt_id,stage' })
    .then((response: { error: { code?: string } | null }) => response, () => ({ error: { code: 'network' } }));
  if (error) console.warn('Analyze outcome not stored:', error.code);
}

/**
 * Retrieve recent papers from the persistent database
 */
export async function getRecentPapers(limit: number = 10): Promise<Array<{
  id: string;
  title: string;
  publisher: string;
  publication_year: number | null;
  url: string;
  updated_at: string;
  abstract?: string | null;
  authors?: string[];
  doi?: string | null;
  venue?: string | null;
  confidence_score?: number;
  publisher_id?: string | null;
}>> {
  if (!supabase) return [];

  try {
    const { data, error } = await supabase
      .from('papers')
      .select('id, title, publisher, publication_year, url, updated_at, abstract, authors, doi, venue, confidence_score, publisher_id')
      .order('updated_at', { ascending: false })
      .limit(limit);

    if (error) {
      console.error('Supabase get recent papers error:', error);
      return [];
    }

    return data || [];
  } catch (error) {
    console.error('Supabase get recent papers exception:', error);
    return [];
  }
}


const FEEDBACK_BUCKET = 'feedback';

export interface FeedbackReport {
  paperUrl: string;
  errorMessage: string;
  userAgent: string;
}

/**
 * Saves a feedback report and its screenshot to the private `feedback` storage bucket,
 * creating the bucket on first use. Returns false if the report could not be saved.
 */
export async function storeFeedback(report: FeedbackReport, screenshot: Uint8Array | null): Promise<boolean> {
  if (!supabase) return false;

  try {
    const createdAt = new Date().toISOString();
    const folder = `${createdAt.replace(/[:.]/g, '-')}-${crypto.randomUUID().slice(0, 8)}`;
    const upload = (name: string, body: Uint8Array | string, contentType: string) =>
      supabase.storage.from(FEEDBACK_BUCKET).upload(`${folder}/${name}`, body, { contentType });
    const saveReport = () =>
      upload('report.json', JSON.stringify({ createdAt, ...report }, null, 2), 'application/json');

    let { error } = await saveReport();
    if (error && /bucket not found/i.test(error.message)) {
      await supabase.storage.createBucket(FEEDBACK_BUCKET, { public: false });
      ({ error } = await saveReport());
    }
    if (!error && screenshot) {
      ({ error } = await upload('screenshot.jpg', screenshot, 'image/jpeg'));
    }
    if (error) {
      console.error('Supabase feedback error:', error);
      return false;
    }
    return true;
  } catch (e) {
    console.error('Failed to store feedback:', e);
    return false;
  }
}
