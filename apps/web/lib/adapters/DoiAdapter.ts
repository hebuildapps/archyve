import type { NormalizedPaper } from '@archyve/shared';
import type { PublisherAdapter } from './PublisherAdapter';
import { fetchCrossrefMetadata } from '../enrichment/crossref';
import { fetchOpenAlexMetadata } from '../enrichment/openalex';
import { getTitleSimilarity, normalizeScholarlyTitle } from '../enrichment/validation';

// Resolve against known registries. Never follow an arbitrary publisher redirect.
export class DoiAdapter implements PublisherAdapter {
  name = 'crossref';

  parseUrl(url: string) {
    const unsupported = { publisherId: null, doi: null };
    try {
      const u = new URL(url);
      if (!['https:', 'http:'].includes(u.protocol) || u.username || u.password || u.port ||
          !['doi.org', 'dx.doi.org'].includes(u.hostname)) return unsupported;
      const doi = decodeURIComponent(u.pathname.slice(1)).replace(/\/$/, '');
      if (!/^10\.\d{4,9}\/[^\s\p{Cc}]+$/u.test(doi)) return unsupported;
      return { publisherId: doi, doi };
    } catch {
      return unsupported;
    }
  }

  supports(url: string) {
    return !!this.parseUrl(url).doi;
  }

  async resolve(url: string) {
    const { doi } = this.parseUrl(url);
    if (!doi) return null;
    const [crossref, openalex] = await Promise.all([
      fetchCrossrefMetadata(doi), fetchOpenAlexMetadata(doi),
    ]);
    // There is no publisher page to settle a disagreement, so two unrelated titles mean no answer.
    // One registry leaving out the subtitle is not a disagreement.
    if (crossref?.title && openalex?.title) {
      const [short, long] = [crossref.title, openalex.title].map((title) => normalizeScholarlyTitle(title).toLowerCase())
        .sort((a, b) => a.length - b.length);
      if (!long.startsWith(short) && getTitleSimilarity(short, long) <= 0.35) return null;
    }
    const record = crossref?.title?.trim() ? crossref : openalex;
    if (!record?.title?.trim()) return null;
    const paper: NormalizedPaper = {
      ...record, title: record.title.trim(), authors: record.authors || [],
      publisher: record.publisher || 'Publisher unknown', doi, publisherId: doi,
      url: 'https://doi.org/' + doi.split('/').map(encodeURIComponent).join('/'),
      confidenceScore: 0,
    };
    return { paper, crossref, openalex };
  }

  async fetchMetadata(url: string) {
    return (await this.resolve(url))?.paper ?? null;
  }
}
