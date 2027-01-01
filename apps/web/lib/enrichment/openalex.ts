import { NormalizedPaper } from '@archyve/shared';
import { arxivIdFromDoi, bareDoi } from '../utils/doi';
import { ENRICHMENT_CACHE, RegistryMiss } from './fetchCache';
import { openAlexUrl } from './openAlexUrl';

// Reject sparse, conflicting or excessive indexes instead of filling gaps with guesses.
export function restoreAbstract(index: unknown): string | undefined {
  if (!index || typeof index !== 'object' || Array.isArray(index)) return;
  const words = new Map<number, string>();
  for (const [word, positions] of Object.entries(index)) {
    if (!word.trim() || !Array.isArray(positions)) return;
    for (const position of positions) {
      if (!Number.isInteger(position) || position < 0 || position >= 20000 || words.has(position)) return;
      words.set(position, word);
    }
  }
  const ordered: string[] = [];
  for (let i = 0; i < words.size; i++) {
    const word = words.get(i);
    if (!word) return;
    ordered.push(word);
  }
  return ordered.join(' ') || undefined;
}

/**
 * OpenAlex files a preprint under its journal DOI once published (BERT is one example), so a
 * different DOI is only accepted when the record itself lists the requested arXiv ID.
 */
function isRequestedWork(item: { doi?: unknown; ids?: { arxiv?: unknown } }, requested: string): boolean {
  if (bareDoi(item.doi) && bareDoi(item.doi) === bareDoi(requested)) return true;
  const arxivId = arxivIdFromDoi(requested);
  const listed = item.ids?.arxiv;
  return Boolean(arxivId && typeof listed === 'string' &&
    listed.toLowerCase().replace(/^https?:\/\/arxiv\.org\/abs\//, '').replace(/v\d+$/, '') === arxivId);
}

/**
 * Fetch paper metadata from OpenAlex by DOI.
 */
export async function fetchOpenAlexMetadata(doi: string, onMiss?: (reason: RegistryMiss) => void): Promise<Partial<NormalizedPaper> | null> {
  const cleanDoi = doi.trim();
  // OpenAlex works URL format for DOIs
  const url = `https://api.openalex.org/works/https://doi.org/${encodeURIComponent(cleanDoi)}`;

  try {
    const response = await fetch(openAlexUrl(url), {
      ...ENRICHMENT_CACHE,
      signal: AbortSignal.timeout(6500),
      headers: {
        'User-Agent': 'ArchyveResearchAgent/2.0 (mailto:archyveai@gmail.com)',
      },
    });

    if (!response.ok) {
      onMiss?.(response.status === 404 ? 'not_listed' : 'unavailable');
      console.warn(`OpenAlex API responded with status ${response.status} for DOI ${cleanDoi}`);
      return null;
    }

    const item = await response.json();

    const title = item.title;
    
    if (!isRequestedWork(item, cleanDoi) || typeof title !== 'string' || !title.trim()) {
      onMiss?.('not_listed');
      return null;
    }

    // Extract authors
    const authors: string[] = [];
    if (Array.isArray(item.authorships)) {
      for (const authorship of item.authorships) {
        const authorName = authorship.author?.display_name;
        if (authorName) authors.push(authorName.trim());
      }
    }

    // Extract publication year
    const publicationYear = item.publication_year ? parseInt(item.publication_year, 10) : null;

    // Extract venue
    const venue = item.primary_location?.source?.display_name || null;

    return {
      title: title || undefined,
      authors: authors.length > 0 ? authors : undefined,
      doi: cleanDoi,
      publisher: item.primary_location?.source?.host_organization_name || undefined,
      publicationYear,
      venue,
      abstract: (typeof item.abstract === 'string' && item.abstract.trim()) || restoreAbstract(item.abstract_inverted_index),
    };
  } catch (error) {
    console.error(`OpenAlex lookup failed for DOI ${cleanDoi}:`, error);
    onMiss?.('unavailable');
    return null;
  }
}

/**
 * Discovery fallback: Search OpenAlex by title + author to find a matching DOI.
 */
export async function findDoiByTitleAndAuthor(title: string, authors?: string[]): Promise<string | null> {
  // Query format for search
  const authorQuery = authors && authors.length > 0 ? `+${authors[0]}` : '';
  const query = encodeURIComponent(`${title}${authorQuery}`);
  const url = `https://api.openalex.org/works?filter=title.search:${query}&per_page=3`;

  try {
    const response = await fetch(openAlexUrl(url), {
      ...ENRICHMENT_CACHE,
      signal: AbortSignal.timeout(6500),
      headers: {
        'User-Agent': 'ArchyveResearchAgent/2.0 (mailto:archyveai@gmail.com)',
      },
    });

    if (!response.ok) return null;

    const data = await response.json();
    if (!data.results || data.results.length === 0) return null;

    // Look at top result
    const topResult = data.results[0];
    
    // Simple verification check: check if title similarity is high
    const resultTitle = (topResult.title || '').toLowerCase();
    const inputTitle = title.toLowerCase();
    
    // A primitive overlap score: check if keywords exist
    const inputKeywords = inputTitle.split(/\s+/).filter(w => w.length > 3);
    const matches = inputKeywords.filter(k => resultTitle.includes(k));
    const overlapRatio = matches.length / inputKeywords.length;

    if (overlapRatio > 0.6 && topResult.doi) {
      // Strip DOI URL prefix to return clean DOI string e.g., "10.1109/..."
      return topResult.doi.replace('https://doi.org/', '');
    }

    return null;
  } catch (error) {
    console.error('OpenAlex reverse DOI search failed:', error);
    return null;
  }
}
