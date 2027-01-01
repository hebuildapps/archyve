import { PublisherAdapter } from './PublisherAdapter';
import { NormalizedPaper } from '@archyve/shared';
import { extractAcademicMetaTags } from '../utils/metaExtractor';

const TABS = new Set(['figures', 'tables', 'metrics', 'peer-review', 'fulltext.html']);

export class SpringerAdapter implements PublisherAdapter {
  name = 'springer';

  private resolve(url: string) {
    try {
      const parsed = new URL(url);
      if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) return null;
      // Library proxies add their own address after the publisher's, sometimes with a port. Only the article ID
      // is read from such a link: the page itself is always fetched from the publisher.
      if (!/^link\.springer\.com(?:\.|$)/.test(parsed.hostname)) return null;
      const path = decodeURIComponent(parsed.pathname);
      const [, section, ...rest] = path.split('/');
      const isPage = ['article', 'chapter', 'referenceworkentry'].includes(section);
      // Tabs such as /figures/1 follow the DOI, which itself has at least two parts.
      const tab = rest.findIndex((part, i) => i > 1 && TABS.has(part));
      const doi = isPage
        ? rest.slice(0, tab < 0 ? undefined : tab).join('/').replace(/\/$/, '')
        : path.match(/^\/content\/pdf\/(.+)\.pdf\/?$/i)?.[1];
      if (!doi || !/^10\.\d{4,9}\/[\w.:();-]+(?:\/[\w.:();-]+)*$/.test(doi) || doi.endsWith('.')) return null;
      const kind = isPage ? section : (/_\d+$/.test(doi) ? 'chapter' : 'article');
      return { publisherId: doi.replace(/\//g, '_'), doi, url: `https://link.springer.com/${kind}/${doi}` };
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
        throw new Error(`Failed to fetch Springer page: ${response.statusText}`);
      }

      const html = await response.text();
      const meta = extractAcademicMetaTags(html);

      return {
        title: meta.title || `Springer Document`,
        authors: meta.authors.length > 0 ? meta.authors : ['Unknown Author'],
        doi: meta.doi || doi || null,
        publisher: meta.publisher || 'Springer',
        publicationYear: meta.publicationYear || null,
        venue: meta.venue || null,
        url: url,
        abstract: meta.abstract || null,
        publisherId: publisherId,
        confidenceScore: meta.title && meta.authors.length > 0 ? 0.9 : 0.5,
      };
    } catch (error) {
      console.error('Error in SpringerAdapter:', error);
      return {
        title: `Springer Document`,
        authors: ['Unknown Author'],
        doi: doi || null,
        publisher: 'Springer',
        publicationYear: null,
        venue: null,
        url: url,
        abstract: null,
        publisherId: publisherId,
        confidenceScore: doi ? 0.3 : 0.1,
      };
    }
  }
}
