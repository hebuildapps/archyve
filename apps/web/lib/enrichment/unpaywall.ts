import { ENRICHMENT_CACHE } from './fetchCache';

export interface OpenAccessResult {
  available: boolean;
  sourceName: string | null;
  url: string | null;
}

/**
 * Check Unpaywall API for a free, legal Open-Access PDF.
 */
export async function checkUnpaywallOpenAccess(doi: string): Promise<OpenAccessResult> {
  const cleanDoi = doi.trim();
  // Unpaywall requires an email parameter for rate limits
  const email = 'archyveai@gmail.com';
  const url = `https://api.unpaywall.org/v2/${encodeURIComponent(cleanDoi)}?email=${encodeURIComponent(email)}`;

  try {
    const response = await fetch(url, { ...ENRICHMENT_CACHE, signal: AbortSignal.timeout(5000) });
    if (!response.ok) {
      return { available: false, sourceName: null, url: null };
    }

    const data = await response.json();
    
    if (data.is_oa === true && typeof data.doi === 'string' &&
        data.doi.toLowerCase() === cleanDoi.toLowerCase()) {
      const locations = [data.best_oa_location, ...(Array.isArray(data.oa_locations) ? data.oa_locations : [])];
      for (const location of locations) {
        for (const link of [location?.url_for_pdf, location?.url_for_landing_page]) {
          if (typeof link !== 'string' || !URL.canParse(link)) continue;
          const target = new URL(link);
          if (!['https:', 'http:'].includes(target.protocol) || target.username || target.password) continue;
          return {
            available: true,
            sourceName: location.repository_institution || location.publisher || 'Unpaywall',
            url: target.href,
          };
        }
      }
    }

    return { available: false, sourceName: null, url: null };
  } catch (error) {
    console.error(`Unpaywall OA check failed for DOI ${cleanDoi}:`, error);
    return { available: false, sourceName: null, url: null };
  }
}
