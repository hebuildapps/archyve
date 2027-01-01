import { ENRICHMENT_CACHE } from './fetchCache';
import { bareDoi } from '../utils/doi';

interface CrossrefWork {
  DOI?: unknown;
  'alternative-id'?: unknown;
  resource?: { primary?: { URL?: unknown } };
}

const MAX_WAIT_SECONDS = 3;

async function crossref(path: string) {
  const request = () => fetch(`https://api.crossref.org/works${path}`, {
    ...ENRICHMENT_CACHE,
    signal: AbortSignal.timeout(6500),
    headers: { 'User-Agent': 'ArchyveResearchAgent/2.0 (mailto:archyveai@gmail.com)' },
  });
  let response = await request();
  if (response.status === 429) {
    // Crossref allows one search per second. Wait once, and not at all if it asks for longer than a person would.
    const seconds = Number(response.headers.get('retry-after') ?? 1.2);
    if (!(seconds <= MAX_WAIT_SECONDS)) return null;
    await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
    response = await request();
  }
  return response.ok ? (await response.json()).message : null;
}

/**
 * Finds the DOI Crossref has registered for a publisher's own article ID, so a paper can still be
 * identified when its page is blocked. Returns null unless the record itself names that exact ID.
 */
export async function findDoiByPublisherId(publisher: string, id: string): Promise<string | null> {
  try {
    if (publisher === 'elsevier') {
      const items: CrossrefWork[] = (await crossref(`?filter=alternative-id:${encodeURIComponent(id)}&rows=2`))?.items ?? [];
      const exact = items.filter((item) => Array.isArray(item['alternative-id']) &&
        item['alternative-id'].some((value) => String(value).toUpperCase() === id.toUpperCase()));
      return exact.length === 1 ? bareDoi(exact[0].DOI) : null;
    }
    if (publisher === 'jstor' && /^\d+$/.test(id)) {
      // Not every stable ID has this DOI, so the record must point back to the same JSTOR page.
      const work: CrossrefWork | null = await crossref(`/10.2307/${id}`);
      const page = new URL(String(work?.resource?.primary?.URL));
      return page.hostname === 'www.jstor.org' && page.pathname === `/stable/${id}` ? bareDoi(work?.DOI) : null;
    }
  } catch {
    // Recovery is optional. The normal lookup continues without it.
  }
  return null;
}
