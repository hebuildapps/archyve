import { PublisherAdapter } from './PublisherAdapter';
import { NormalizedPaper } from '@archyve/shared';
import { extractAcademicMetaTags } from '../utils/metaExtractor';

export class JSTORAdapter implements PublisherAdapter {
  name = 'jstor';

  private resolve(url: string) {
    try {
      const parsed = new URL(url);
      if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) return null;
      // Library proxies add their own address after the publisher's, sometimes with a port. Only the article ID
      // is read from such a link: the page itself is always fetched from the publisher.
      if (!/^(?:www\.)?jstor\.org(?:\.|$)/.test(parsed.hostname)) return null;
      const path = decodeURIComponent(parsed.pathname);
      const match = path.match(/^\/stable\/(pdf\/)?((?:10\.\d{4,9}\/)?[\w:-]+(?:\.[\w:-]+)*)([\s\S]*)$/);
      // Only stray text copied with the link may follow the ID, never more of a path.
      if (!match || !/^(?:&[\s\S]*|[\s\p{P}\p{Cf}]*)$/u.test(match[3])) return null;
      const publisherId = match[1] ? match[2].replace(/\.pdf$/i, '') : match[2];
      const doi = publisherId.startsWith('10.') && publisherId.includes('/') ? publisherId : null;
      return { publisherId, doi, url: `https://www.jstor.org/stable/${publisherId}` };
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
    const { url, publisherId, doi } = record;

    try {
      const response = await fetch(url, {
        signal: AbortSignal.timeout(10_000),
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        },
      });

      if (!response.ok) {
        throw new Error(`Failed to fetch JSTOR page: ${response.statusText}`);
      }

      const html = await response.text();
      const meta = extractAcademicMetaTags(html);

      return {
        title: meta.title || `JSTOR Document`,
        authors: meta.authors.length > 0 ? meta.authors : ['Unknown Author'],
        doi: meta.doi || doi || null,
        publisher: meta.publisher || 'JSTOR',
        publicationYear: meta.publicationYear || null,
        venue: meta.venue || null,
        url: url,
        abstract: meta.abstract || null,
        publisherId: publisherId,
        confidenceScore: meta.title && meta.authors.length > 0 ? 0.9 : 0.5,
      };
    } catch (error) {
      console.error('Error in JSTORAdapter:', error);
      return {
        title: `JSTOR Document`,
        authors: ['Unknown Author'],
        doi: doi || null,
        publisher: 'JSTOR',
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
