import { isWithinRateLimit } from '@/lib/cache/redis';
import { visitorOf } from '@/lib/security/visitor';
import { NextRequest, NextResponse } from 'next/server';
import { PaperRequestSchema } from '@archyve/shared';
import { DoiAdapter, getAdapterForUrl } from '@/lib/adapters';
import {
  getCacheKey,
  getCachedResult,
  setCachedResult,
} from '@/lib/cache/redis';
import { getStoredPaper, logAnalytics } from '@/lib/db/supabase';
import { checkSavedDossier, HIDDEN_ASSESSMENT } from '@/lib/ai/savedDossier';
import { fetchCrossrefMetadata } from '@/lib/enrichment/crossref';
import { fetchOpenAlexMetadata, findDoiByTitleAndAuthor } from '@/lib/enrichment/openalex';
import type { RegistryMiss } from '@/lib/enrichment/fetchCache';
import { checkUnpaywallOpenAccess } from '@/lib/enrichment/unpaywall';
import { findDoiByPublisherId } from '@/lib/enrichment/publisherIds';
import { signPaper } from '@/lib/security/paperSignature';
import { trackOutcome } from '@/lib/observability/outcomes';
import { isPlaceholderTitle, validateAndMergeMetadata } from '@/lib/enrichment/validation';
import { readPaperLink } from '@/lib/utils/paperLink';

export const dynamic = 'force-dynamic';

const NO_PAPER_IN_LINK = 'We could not find a paper in this link. Paste its DOI, or a link to the paper on arXiv, PubMed or the publisher’s site.';

export async function POST(req: NextRequest) {
  const startTime = Date.now();
  // Only papers that are not saved yet count. High enough for a classroom behind one address.
  const NEW_PAPERS_PER_HOUR = 120;
  
  try {
    const body = await req.json();
    if (typeof body?.url === 'string') body.url = readPaperLink(body.url.slice(0, 2000));
    const parseResult = PaperRequestSchema.safeParse(body);
    if (!parseResult.success) {
      trackOutcome(req, 'lookup', 'unknown').update('error', { reason: 'invalid_request' });
      return NextResponse.json(
        { error: parseResult.error.issues.some(({ path }) => path[0] === 'url') ? NO_PAPER_IN_LINK : 'Invalid request format', details: parseResult.error.format() },
        { status: 400 }
      );
    }
    
    const requestData = parseResult.data;
    // Set by the button that asks for a new assessment in place of a hidden one. It never skips a good one.
    const replaceHidden = body?.replaceHidden === true;
    const { url, trigger } = requestData;
    
    const adapter = getAdapterForUrl(url);
    if (!adapter) {
      trackOutcome(req, 'lookup', 'unknown').update('error', { reason: 'unsupported_link' });
      return NextResponse.json(
        { error: NO_PAPER_IN_LINK },
        { status: 404 }
      );
    }

    const outcome = trackOutcome(req, 'lookup', adapter.name);
    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      cancel: outcome.abandoned,
      async start(controller) {
        const sendUpdate = (status: string, percentage: number, message: string, data?: any) => {
          outcome.update(status, data);
          controller.enqueue(encoder.encode(JSON.stringify({ status, percentage, message, data }) + '\n'));
        };

        try {
          // 1. Resolve identifiers
          const urlIdentifiers = adapter.parseUrl(url);
          console.log('>> RESEARCH ROUTE START. identifiers:', JSON.stringify(urlIdentifiers));
          const identifierKey = urlIdentifiers.doi || urlIdentifiers.publisherId || url;
          const cacheKey = getCacheKey(identifierKey,
            urlIdentifiers.doi ? 'doi' : urlIdentifiers.publisherId ? adapter.name : 'url');
          
          sendUpdate('cache', 2, 'Checking cache & database persistence...');

          // 2. L1 Cache Lookup (Upstash Redis)
          console.log('>> Checking L1 Redis cache for key:', cacheKey);
          const cached = await getCachedResult(cacheKey);
          // An entry can be older than the checks that are in force now.
          const cachedResult = cached && checkSavedDossier(cached.result, cached.paper);
          if (cached && cachedResult) {
            console.log('>> L1 Redis Cache Hit!');
            const latencyMs = Date.now() - startTime;
            logAnalytics(null, trigger, true, latencyMs).catch(console.error);
            sendUpdate('completed', 100, 'Loaded from cache.', { ...cached, result: cachedResult });
            controller.close();
            return;
          }
          console.log('>> L1 Redis Cache Miss.');
          
          // 3. L2 Cache Lookup (Supabase Database)
          console.log('>> Checking L2 Supabase DB...');
          const dbRecord = await getStoredPaper(url, urlIdentifiers.doi);
          if (dbRecord && !dbRecord.result && !replaceHidden) {
            sendUpdate('metadata_only', 100, HIDDEN_ASSESSMENT, { paper: dbRecord.paper, reason: 'hidden_assessment' });
            controller.close();
            return;
          }
          if (dbRecord?.result) {
            console.log('>> L2 Supabase DB Hit! Caching result to Redis...');
            setCachedResult(cacheKey, { ...dbRecord, result: dbRecord.result }).catch(console.error);
            const latencyMs = Date.now() - startTime;
            logAnalytics(null, trigger, true, latencyMs).catch(console.error);
            sendUpdate('completed', 100, 'Loaded from database.', dbRecord);
            controller.close();
            return;
          }
          console.log('>> L2 Supabase DB Miss.');

          // 4. Scrape publisher metadata (0% - 15%)
          console.log('>> Triggering publisher adapter fetchMetadata...');
          if (!(await isWithinRateLimit(`lookup:${visitorOf(req)}`, NEW_PAPERS_PER_HOUR, 3600))) {
            sendUpdate('error', 0, 'Too many new papers were opened from your network in the last hour. Saved papers still open. Please try again later.');
            controller.close();
            return;
          }
          sendUpdate('scraping', 5, `Contacting ${adapter.name.toUpperCase()} publisher scraper...`);
          
          const registry = adapter instanceof DoiAdapter ? await adapter.resolve(url) : null;
          const adapterPaper = adapter instanceof DoiAdapter ? registry?.paper : await adapter.fetchMetadata(url, (statusText, percentOffset) => {
            const mappedPercent = 5 + Math.round((percentOffset / 100) * 10);
            console.log(`>> Scraper progress: ${mappedPercent}% - ${statusText}`);
            sendUpdate('scraping', mappedPercent, statusText);
          });

          if (!adapterPaper) {
            console.error('>> Scraper returned null paper!');
            sendUpdate('error', 0, adapter instanceof DoiAdapter
              ? 'No matching DOI record was returned by Crossref or OpenAlex. Check the DOI, retry later or paste the publisher link.'
              : 'No paper was found at this link. Check that it opens one paper and not a journal or a search page, or paste the DOI.');
            controller.close();
            return;
          }
          console.log('>> Scraped Paper Metadata:', JSON.stringify(adapterPaper));

          // 5. Query Crossref/OpenAlex/Unpaywall for identity validation before 20% checkpoint
          console.log('>> Querying Crossref/OpenAlex for 20% identity check...');
          sendUpdate('enriching', 15, 'Querying discovery sources for identity validation...');
          let doi = adapterPaper.doi || urlIdentifiers.doi;
          if (!doi && urlIdentifiers.publisherId) {
            doi = await findDoiByPublisherId(adapter.name, urlIdentifiers.publisherId);
            if (doi) adapterPaper.doi = doi;
          }
          if (!doi && adapterPaper.title && !isPlaceholderTitle(adapterPaper.title)) {
            console.log('>> DOI missing, querying findDoiByTitleAndAuthor...');
            doi = await findDoiByTitleAndAuthor(adapterPaper.title, adapterPaper.authors);
            console.log('>> Resolved DOI:', doi);
          }

          const misses: RegistryMiss[] = [];
          let crossrefData = null;
          let openalexData = null;
          if (registry) {
            crossrefData = registry.crossref;
            openalexData = registry.openalex;
          } else if (doi) {
            console.log('>> Fetching crossref and openalex for validation...');
            const [cr, oa] = await Promise.all([
              fetchCrossrefMetadata(doi, (reason) => misses.push(reason)).catch(() => null),
              fetchOpenAlexMetadata(doi, (reason) => misses.push(reason)).catch(() => null),
            ]);
            crossrefData = cr;
            openalexData = oa;
          }

          console.log('>> Running validateAndMergeMetadata for 20% checkpoint...');
          sendUpdate('validating', 18, 'Validating resolved paper identity...');
          const validatedPaper = validateAndMergeMetadata(adapterPaper, crossrefData, openalexData);
          console.log('>> 20% validation complete. Confidence Score:', validatedPaper.confidenceScore);

          if (validatedPaper.confidenceScore < 0.5) {
            console.log('>> Confidence Score too low (<0.5). Blocking checkpoint.');
            const hasRecord = adapterPaper.title.trim() && adapterPaper.authors.some(
              author => author.trim() && author !== 'Unknown Author'
            ) && adapterPaper.confidenceScore >= 0.5;
            const notListed = Boolean(doi) && misses.length > 0 && misses.every((reason) => reason === 'not_listed');
            if (!crossrefData && !openalexData && hasRecord) {
              sendUpdate('metadata_only', 100,
                !doi
                  ? 'This record has no DOI that we could find, so Crossref and OpenAlex cannot confirm it. You can still read it at the source.'
                  : notListed
                  ? 'Crossref and OpenAlex do not list this paper yet, so we could not verify it. New papers can take a few days to appear.'
                  : 'The services we use to verify papers did not respond. Retry in a few minutes to get an AI assessment.',
                { paper: validatedPaper, reason: !doi || notListed ? 'not_listed_yet' : 'registries_unavailable' });
            } else {
              sendUpdate('error', 0, crossrefData || openalexData
                ? 'The records did not match reliably. Check the title and DOI on the publisher page before retrying.'
                : 'No verifiable paper record was returned. Check the article link or retry later.');
            }
            controller.close();
            return;
          }

          // The scrape can reveal a DOI or canonical URL the request did not carry. Check the
          // database again under those before sending the client on to a full AI generation.
          const storedMatch = await getStoredPaper(validatedPaper.url, validatedPaper.doi);
          if (storedMatch && !storedMatch.result && !replaceHidden) {
            sendUpdate('metadata_only', 100, HIDDEN_ASSESSMENT, { paper: storedMatch.paper, reason: 'hidden_assessment' });
            controller.close();
            return;
          }
          if (storedMatch?.result) {
            console.log('>> L2 Supabase DB Hit under resolved identifiers. Skipping generation.');
            setCachedResult(cacheKey, { ...storedMatch, result: storedMatch.result }).catch(console.error);
            logAnalytics(null, trigger, true, Date.now() - startTime).catch(console.error);
            sendUpdate('completed', 100, 'Loaded from database.', storedMatch);
            controller.close();
            return;
          }

          // 6. Reach 20% checkpoint
          console.log('>> Reached 20% checkpoint. Emitting checkpoint chunk.');
          sendUpdate('checkpoint', 20, 'Paper identity confidently validated. Checkpoint reached.', {
            paper: signPaper(validatedPaper),
            isNew: true,
          });
          controller.close();
          console.log('>> RESEARCH ROUTE STREAM CLOSED');

        } catch (streamError: any) {
          console.error('>> RESEARCH ROUTE RUNTIME ERROR:', streamError);
          sendUpdate('error', 0, streamError.message || 'Stream processing error');
          controller.close();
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
    console.error('API /api/research error:', error);
    return NextResponse.json(
      { error: 'Internal Server Error during paper lookup' },
      { status: 500 }
    );
  }
}
