import { PublisherAdapter } from './PublisherAdapter';
import { NormalizedPaper } from '@archyve/shared';
import { extractAcademicMetaTags } from '../utils/metaExtractor';

export class ElsevierAdapter implements PublisherAdapter {
  name = 'elsevier';

  private resolve(url: string) {
    try {
      const parsed = new URL(url);
      if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) return null;
      // Library proxies add their own address after the publisher's, sometimes with a port. Only the article ID
      // is read from such a link: the page itself is always fetched from the publisher.
      // Anything after the PII is another view (such as /pdfft) or stray text copied with the link.
      const match = /^(?:www\.)?sciencedirect\.com(?:\.|$)/.test(parsed.hostname)
        ? parsed.pathname.match(/^\/science\/article\/(?:(?:abs|pdf|am)\/)?pii\/([a-z0-9]{12,25})(?![a-z0-9])/i)
        : /^linkinghub\.elsevier\.com(?:\.|$)/.test(parsed.hostname)
          ? parsed.pathname.match(/^\/retrieve\/pii\/([a-z0-9]{12,25})(?![a-z0-9])/i)
          : null;
      if (!match) return null;
      const publisherId = match[1];
      return { publisherId, doi: null, url: `https://www.sciencedirect.com/science/article/pii/${publisherId}` };
    } catch {
      return null;
    }
  }

  supports(url: string): boolean {
    return this.resolve(url) !== null;
  }

  parseUrl(url: string): { publisherId: string | null; doi: string | null } {
    const record = this.resolve(url);
    return { publisherId: record?.publisherId ?? null, doi: record?.doi ?? null };
  }

  async fetchMetadata(
    input: string
  ): Promise<NormalizedPaper | null> {
    const record = this.resolve(input);
    if (!record) return null;
    const { url, publisherId } = record;

    try {
      const response = await fetch(url, {
        signal: AbortSignal.timeout(10_000),
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        },
      });

      if (!response.ok) {
        throw new Error(`Failed to fetch Elsevier page: ${response.statusText}`);
      }

      const html = await response.text();
      const meta = extractAcademicMetaTags(html);

      return {
        title: meta.title || `Elsevier Document`,
        authors: meta.authors.length > 0 ? meta.authors : ['Unknown Author'],
        doi: meta.doi || null,
        publisher: meta.publisher || 'Elsevier',
        publicationYear: meta.publicationYear || null,
        venue: meta.venue || null,
        url: url,
        abstract: meta.abstract || null,
        publisherId: publisherId,
        confidenceScore: meta.title && meta.authors.length > 0 ? 0.9 : 0.5,
      };
    } catch (error) {
      console.error('Error in ElsevierAdapter:', error);
      return {
        title: `Elsevier Document`,
        authors: ['Unknown Author'],
        doi: null,
        publisher: 'Elsevier',
        publicationYear: null,
        venue: null,
        url: url,
        abstract: null,
        publisherId: publisherId,
        confidenceScore: 0.1,
      };
    }
  }
}
