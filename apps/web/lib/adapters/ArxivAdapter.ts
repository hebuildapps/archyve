import { PublisherAdapter } from './PublisherAdapter';
import { NormalizedPaper } from '@archyve/shared';
import { extractAcademicMetaTags } from '../utils/metaExtractor';

export class ArxivAdapter implements PublisherAdapter {
  name = 'arxiv';

  supports(url: string): boolean {
    try {
      const parsedUrl = new URL(url);
      return ['http:', 'https:'].includes(parsedUrl.protocol) &&
        (parsedUrl.hostname === 'arxiv.org' || parsedUrl.hostname.endsWith('.arxiv.org'));
    } catch {
      return false;
    }
  }

  parseUrl(url: string): { publisherId: string | null; doi: string | null } {
    try {
      const parsedUrl = new URL(url);
      if (!this.supports(url)) return { publisherId: null, doi: null };
      // Keep the work-level identifier shared by abs, PDF and HTML revisions.
      const idMatch = parsedUrl.pathname.match(/^\/(?:abs|pdf|html)\/([a-z-]+(?:\.[a-z-]+)?\/\d{7}|\d{4}\.\d{4,5})(?:v\d+)?(?:\.pdf)?\/?$/i);
      if (idMatch) {
        const arxivId = idMatch[1];
        return {
          publisherId: arxivId,
          doi: `10.48550/arXiv.${arxivId}`, // arXiv DOI prefix
        };
      }
      return { publisherId: null, doi: null };
    } catch {
      return { publisherId: null, doi: null };
    }
  }

  async fetchMetadata(
    url: string,
    onProgress?: (status: string, percentage: number) => void
  ): Promise<NormalizedPaper | null> {
    const { publisherId, doi } = this.parseUrl(url);
    if (!publisherId) return null;
    const canonicalUrl = `https://arxiv.org/abs/${publisherId}`;

    try {
      // Fetch metadata from official arXiv API (returns XML)
      const apiUrl = `https://export.arxiv.org/api/query?id_list=${publisherId}`;
      const response = await fetch(apiUrl, { signal: AbortSignal.timeout(8000) });

      if (!response.ok) {
        throw new Error(`arXiv API error: ${response.statusText}`);
      }

      const xml = await response.text();

      // Locate the <entry>...</entry> block to avoid matching top-level <feed><title>
      const entryXml = xml.match(/<entry\b[^>]*>([\s\S]*?)<\/entry>/)?.[1];
      const entryId = entryXml?.match(/<id>([^<]+)<\/id>/)?.[1].trim();
      if (!entryXml || !entryId || this.parseUrl(entryId).publisherId !== publisherId) {
        throw new Error('No matching arXiv entry');
      }

      const titleMatch = entryXml.match(/<title\b[^>]*>([\s\S]*?)<\/title>/);
      const summaryMatch = entryXml.match(/<summary>([\s\S]*?)<\/summary>/);
      const publishedMatch = entryXml.match(/<published>([\s\S]*?)<\/published>/);
      const doiMatch = entryXml.match(/<arxiv:doi[^>]*>([\s\S]*?)<\/arxiv:doi>/);

      // Collect all authors within the entry
      const authorList: string[] = [];
      const authorRegex = /<author>([\s\S]*?)<\/author>/g;
      let authorBlock;
      while ((authorBlock = authorRegex.exec(entryXml)) !== null) {
        const nameMatch = authorBlock[1].match(/<name>([\s\S]*?)<\/name>/);
        if (nameMatch) {
          authorList.push(nameMatch[1].trim());
        }
      }

      // Format title (remove double spaces/newlines)
      const title = titleMatch?.[1].replace(/\s+/g, ' ').trim();
      if (!title || /^error$/i.test(title)) throw new Error('Invalid arXiv entry title');
      const abstract = summaryMatch 
        ? summaryMatch[1].replace(/\s+/g, ' ').trim() 
        : null;

      // Extract year
      let publicationYear: number | null = null;
      if (publishedMatch) {
        const dateStr = publishedMatch[1].trim();
        const yearMatch = dateStr.match(/\b\d{4}\b/);
        if (yearMatch) {
          publicationYear = parseInt(yearMatch[0], 10);
        }
      }

      return {
        title,
        authors: authorList.length > 0 ? authorList : ['Unknown Author'],
        doi: doiMatch ? doiMatch[1].trim() : doi,
        publisher: 'arXiv',
        publicationYear,
        venue: 'arXiv e-prints',
        url: canonicalUrl,
        abstract,
        publisherId,
        confidenceScore: 0.95, // API response is authoritative
      };
    } catch {
      // PDF links point to binary data. Only scrape the canonical abstract page.
      onProgress?.('Checking the arXiv abstract page...', 10);
      try {
        const response = await fetch(canonicalUrl, { signal: AbortSignal.timeout(8000) });
        if (!response.ok) throw new Error('arXiv abstract page unavailable');
        const html = await response.text();
        const meta = extractAcademicMetaTags(html);
        if (!meta.title || !meta.authors.length) throw new Error('Missing arXiv metadata');

        return {
          title: meta.title,
          authors: meta.authors,
          // The shared extractor may return citation_arxiv_id instead of a DOI.
          doi: meta.doi && /^10\.\d{4,9}\/\S+$/i.test(meta.doi) ? meta.doi : doi,
          publisher: 'arXiv',
          publicationYear: meta.publicationYear || null,
          venue: 'arXiv e-prints',
          url: canonicalUrl,
          abstract: meta.abstract || null,
          publisherId,
          confidenceScore: 0.6,
        };
      } catch {
        return {
          title: `arXiv Paper ${publisherId}`,
          authors: ['Unknown Author'],
          doi: doi,
          publisher: 'arXiv',
          publicationYear: null,
          venue: 'arXiv e-prints',
          url: canonicalUrl,
          abstract: null,
          publisherId,
          confidenceScore: 0.15,
        };
      }
    }
  }
}
