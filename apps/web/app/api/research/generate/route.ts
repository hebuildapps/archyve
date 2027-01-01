import { isWithinRateLimit } from '@/lib/cache/redis';
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { NormalizedPaperSchema, Source } from '@archyve/shared';
import { getAdapterForUrl } from '@/lib/adapters';
import { getCacheKey, setCachedResult } from '@/lib/cache/redis';
import { getStoredPaper, storePaperResult, logAnalytics } from '@/lib/db/supabase';
import { fetchCrossrefMetadata } from '@/lib/enrichment/crossref';
import { fetchOpenAlexMetadata, findDoiByTitleAndAuthor } from '@/lib/enrichment/openalex';
import { checkUnpaywallOpenAccess, OpenAccessResult } from '@/lib/enrichment/unpaywall';
import { trackOutcome } from '@/lib/observability/outcomes';
import { validateAndMergeMetadata } from '@/lib/enrichment/validation';
import { isSignedPaper } from '@/lib/security/paperSignature';
import { generateResearchDossier } from '@/lib/ai/pipeline';

export const dynamic = 'force-dynamic';

const ASSESSMENTS_PER_HOUR = 60;

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';

export async function POST(req: NextRequest) {
  const startTime = Date.now();
  
  try {
    // 1. Verify Authentication Session (Supabase Auth)
    const authHeader = req.headers.get('Authorization');
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      trackOutcome(req, 'generate', 'unknown').update('error', { reason: 'signed_out' });
      return NextResponse.json(
        { error: 'Unauthorized: Session token missing' },
        { status: 401 }
      );
    }
    const token = authHeader.split(' ')[1];
    
    const client = createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    });

    const { data: { user }, error: authError } = await client.auth.getUser(token);
    if (authError || !user) {
      console.error('Supabase auth error in generate route:', authError);
      trackOutcome(req, 'generate', 'unknown').update('error', { reason: 'signed_out' });
      return NextResponse.json(
        { error: 'Unauthorized: Invalid or expired session' },
        { status: 401 }
      );
    }
    
    if (!(await isWithinRateLimit(`generate:${user.id}`, ASSESSMENTS_PER_HOUR, 3600))) {
      trackOutcome(req, 'generate', 'unknown').update('error', { reason: 'rate_limited' });
      return NextResponse.json({ error: 'You have reached the limit of 60 assessments an hour. Please try again later.' }, { status: 429 });
    }

    // 2. An AI key is optional for viewing verified metadata.
    const apiKey = req.headers.get('x-gemini-key') || req.headers.get('x-groq-key') || req.headers.get('x-ai-key');
    const provider = req.headers.get('x-ai-provider') || 'gemini';
    const model = req.headers.get('x-ai-model');

    // 3. Validate NormalizedPaper request body
    const body = await req.json();
    const trigger = typeof body.trigger === 'string' ? body.trigger : 'url_prepend';
    const parseResult = NormalizedPaperSchema.safeParse(body.paper);
    
    if (!parseResult.success) {
      trackOutcome(req, 'generate', 'unknown').update('error', { reason: 'invalid_request' });
      return NextResponse.json(
        { error: 'Invalid paper metadata payload', details: parseResult.error.format() },
        { status: 400 }
      );
    }
    
    const paper = parseResult.data;
    // A changed or unsigned record still gets an assessment for this reader, but is never saved for others.
    const isChecked = isSignedPaper(paper, body.paper?.signature);
    const adapter = getAdapterForUrl(paper.url);
    if (!adapter) {
      trackOutcome(req, 'generate', 'unknown').update('error', { reason: 'unsupported_link' });
      return NextResponse.json(
        { error: 'Unsupported paper publisher adapter' },
        { status: 400 }
      );
    }

    const outcome = trackOutcome(req, 'generate', adapter.name);
    const encoder = new TextEncoder();
    let cancelled = false;
    const stream = new ReadableStream({
      cancel() {
        cancelled = true;
        outcome.abandoned();
      },
      async start(controller) {
        const sendUpdate = (status: string, percentage: number, message: string, data?: any) => {
          if (cancelled) return;
          console.log(`[STREAM UPDATE] Status: ${status} | %: ${percentage} | Msg: ${message}`);
          outcome.update(status, data);
          controller.enqueue(encoder.encode(JSON.stringify({ status, percentage, message, data }) + '\n'));
        };

        try {
          console.log('>> AI GENERATION STREAM START');
          sendUpdate('resuming', 20, 'Resuming generation pipeline...');

          // 4. Resolve identifiers
          const urlIdentifiers = adapter.parseUrl(paper.url);
          console.log('>> resolved identifiers:', JSON.stringify(urlIdentifiers));
          let doi = paper.doi || urlIdentifiers.doi;
          if (!doi && paper.title && !paper.title.startsWith('IEEE Document')) {
            console.log('>> DOI is missing, attempting findDoiByTitleAndAuthor...');
            sendUpdate('enriching', 22, 'Resolving missing paper DOI via scientific index...');
            doi = await findDoiByTitleAndAuthor(paper.title, paper.authors);
            console.log('>> Resolved DOI:', doi);
          }
          
          // 5. Research Discovery (Retrieval Phase)
          let crossrefData = null;
          let openalexData = null;
          let openAccessResult: OpenAccessResult = { available: false, sourceName: null, url: null };
          
          if (doi) {
            console.log('>> DOI available:', doi, '. Fetching bibliographic registries...');
            sendUpdate('enriching', 25, 'Querying Crossref, OpenAlex and Unpaywall...');
            [crossrefData, openalexData, openAccessResult] = await Promise.all([
              fetchCrossrefMetadata(doi).catch((err) => {
                console.error('>> Discovery (Crossref) failed:', err);
                return null;
              }),
              fetchOpenAlexMetadata(doi).catch((err) => {
                console.error('>> Discovery (OpenAlex) failed:', err);
                return null;
              }),
              checkUnpaywallOpenAccess(doi).catch((err) => {
                console.error('>> Discovery (Unpaywall) failed:', err);
                return { available: false, sourceName: null, url: null };
              }),
            ]);
            console.log('>> Registry fetches done.');
          } else {
            console.log('>> No DOI available, skipping discovery phase.');
          }
          
          // 6. Evidence Validation (Validation Phase)
          console.log('>> Running validateAndMergeMetadata...');
          sendUpdate('validating', 70, 'Running final identity verification & merge...');
          const mergedPaper = validateAndMergeMetadata(paper, crossrefData, openalexData);
          console.log('>> Validation merge complete. Confidence:', mergedPaper.confidenceScore);
          
          console.log('Resolved Paper Metadata for AI synthesis:', JSON.stringify(mergedPaper, null, 2));

          if (mergedPaper.confidenceScore < 0.5) {
            console.log('>> Confidence Score too low (<0.5). Blocking AI generation.');
            if (!crossrefData && !openalexData) {
              sendUpdate('metadata_only', 100,
                'The registries could not reverify this record. Retry later for an AI assessment.',
                { paper: mergedPaper, reason: 'unverified_metadata' });
            } else {
              sendUpdate('error', 0, 'The registry records did not match this paper. Check its DOI before retrying.');
            }
            return;
          }
          
          // 7. Only a validated synthesis may be attributed to AI, stored or counted as generated.
          sendUpdate('interpreting', 75, 'Checking available evidence for analysis...');
          const analysis = await generateResearchDossier(mergedPaper, openAccessResult, apiKey, provider, model);
          if (analysis.status === 'metadata_only') {
            sendUpdate('metadata_only', 100, analysis.message, {
              paper: mergedPaper,
              reason: analysis.reason,
              openAccess: openAccessResult,
            });
            return;
          }
          const dossier = analysis.result;

          // 8. Attach Attributions
          console.log('>> Attaching source attributions...');
          sendUpdate('indexing', 90, 'Attaching data source attributions...');
          const sources: Source[] = [
            {
              id: 'publisher',
              name: `${adapter.name.toUpperCase()} Publisher Source`,
              url: paper.url,
              type: 'publisher',
              confidence: paper.confidenceScore,
            },
          ];
          
          if (doi) {
            if (crossrefData) {
              sources.push({
                id: 'crossref',
                name: 'Crossref Citation Database',
                url: `https://api.crossref.org/works/${encodeURIComponent(doi)}`,
                type: 'crossref',
              });
            }
            if (openalexData) {
              sources.push({
                id: 'openalex',
                name: 'OpenAlex Scientific Index',
                url: `https://api.openalex.org/works/https://doi.org/${encodeURIComponent(doi)}`,
                type: 'openalex',
              });
            }
            if (openAccessResult.available && openAccessResult.url) {
              sources.push({
                id: 'unpaywall',
                name: 'Unpaywall Open Access Registry',
                url: `https://api.unpaywall.org/v2/${encodeURIComponent(doi)}`,
                type: 'unpaywall',
              });
            }
          }
          
          sources.push({
            id: 'ai_analysis',
            name: 'Archyve AI Research Engine',
            url: 'https://github.com/hebuildapps/archyve',
            type: 'community',
          });
          
          dossier.sources = sources;
          console.log('>> Attributions attached.');
          
          // 9. Persist to L2 Database (Supabase) & L1 Cache (Redis)
          console.log('>> Persisting results...');
          sendUpdate('saving', 95, 'Persisting generated research dossier...');
          // An assessment that readers already see is not replaced by a later one from someone else's model.
          const canSave = isChecked && !(await getStoredPaper(mergedPaper.url, doi))?.result;
          const paperId = canSave ? await storePaperResult(mergedPaper, dossier) : null;
          
          if (!isChecked) {
            console.warn('>> Paper record was not signed by this site. Result not saved.');
          } else if (!canSave) {
            console.log('>> An assessment is already saved for this paper. Result not saved.');
          } else if (!paperId) {
            console.error('>> Database persistence failed. Degraded state.');
            sendUpdate('degraded', 95, 'Warning: Database persistence failed. Dossier cached in Redis only.');
          } else {
            console.log('>> Result stored in database. Paper ID:', paperId);
          }
          
          const outputData = { 
            paper: mergedPaper, 
            result: dossier,
            persistenceStatus: paperId || (isChecked && !canSave) ? 'success' : 'degraded'
          };
          
          // Cache under multiple keys to ensure page refresh can find it by URL or publisherId
          const cacheKeysToSet = new Set<string>();
          if (doi) cacheKeysToSet.add(getCacheKey(doi, 'doi'));
          if (urlIdentifiers.publisherId) cacheKeysToSet.add(getCacheKey(urlIdentifiers.publisherId, adapter.name));
          cacheKeysToSet.add(getCacheKey(paper.url, 'url'));

          for (const key of canSave ? cacheKeysToSet : []) {
            console.log('>> Setting Redis cache key:', key);
            await setCachedResult(key, outputData).catch((err) => {
              console.error(`>> Failed to set Redis cache key ${key}:`, err);
            });
          }
          console.log('>> Redis cache set.');
          
          const latencyMs = Date.now() - startTime;
          logAnalytics(paperId, trigger, false, latencyMs).catch(console.error);
          
          console.log('>> AI Dossier Generation Complete. Sending finished status...');
          sendUpdate('completed', 100, 'Dossier successfully generated.', outputData);
          console.log('>> STREAM CLOSED SUCCESS');

        } catch (streamError: any) {
          console.error('>> STREAM RUNTIME ERROR:', streamError);
          sendUpdate('error', 0, streamError.message || 'Stream processing error');
        } finally {
          if (!cancelled) controller.close();
        }
      }
    });

    return new Response(stream, {
      headers: {
        'Content-Type': 'application/x-ndjson',
        'Cache-Control': 'no-cache',
        'Connection': 'keep-alive',
      }
    });
    
  } catch (error) {
    console.error('API /api/research/generate error:', error);
    return NextResponse.json(
      { error: 'Internal Server Error during dossier generation' },
      { status: 500 }
    );
  }
}
