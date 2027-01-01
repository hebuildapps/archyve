import { openAlexUrl } from '../enrichment/openAlexUrl';
import { arxivIdFromDoi, bareDoi } from '../utils/doi';

/** What each registry did: gave a record, does not list the DOI, or could not answer. */
export type Check = 'checked' | 'not_listed' | 'unavailable';

export type NoticeKind = 'retraction' | 'withdrawal' | 'concern' | 'correction';
export interface Notice {
  kind: NoticeKind;
  /** DOI of the notice itself, so a reader can open it. */
  doi: string | null;
  date: string | null;
  /** Who says so, such as "the publisher" or "Retraction Watch". */
  sources: string[];
}

export interface PublishedVersion {
  venue: string;
  url: string;
  doi: string | null;
  retracted: boolean;
}

export interface PaperStatus {
  doi: string;
  title: string | null;
  authors: string[];
  crossref: Check;
  openalex: Check;
  notices: Notice[];
  isPreprint: boolean;
  /** Set only for a preprint that a registry links to a published version. */
  published: PublishedVersion | null;
  /** When the older of the two registry answers was given. */
  checkedAt: string | null;
}

/* eslint-disable @typescript-eslint/no-explicit-any -- registry responses are untyped JSON, checked field by field */

export const REGISTRY_HEADERS = { 'User-Agent': 'ArchyveResearchAgent/2.0 (mailto:archyveai@gmail.com)' };
const BATCH = 50;
const MAX_SINGLE_LOOKUPS = 15;

const KINDS: Record<string, NoticeKind> = {
  retraction: 'retraction', partial_retraction: 'retraction', removal: 'withdrawal', withdrawal: 'withdrawal',
  expression_of_concern: 'concern', correction: 'correction', corrigendum: 'correction', erratum: 'correction',
};
const SERIOUSNESS: NoticeKind[] = ['retraction', 'withdrawal', 'concern', 'correction'];
const SOURCES: Record<string, string> = { publisher: 'the publisher', 'retraction-watch': 'Retraction Watch' };

/** One request with a single short retry when the registry asks us to slow down. */
export async function registryFetch(url: string, cache: RequestInit = {}): Promise<Response> {
  const request = () => fetch(url, { ...cache, headers: REGISTRY_HEADERS, signal: AbortSignal.timeout(12_000) });
  const response = await request();
  if (response.status !== 429) return response;
  await new Promise((resolve) => setTimeout(resolve, 1500));
  return request();
}

function readNotices(updates: unknown): Notice[] {
  const notices = new Map<string, Notice>();
  for (const update of Array.isArray(updates) ? updates as any[] : []) {
    const kind = KINDS[String(update?.type).toLowerCase()];
    if (!kind) continue;
    const doi = bareDoi(update.DOI);
    const parts = update.updated?.['date-parts']?.[0];
    const date = Array.isArray(parts) ? parts.map((part: number) => String(part).padStart(2, '0')).join('-') : null;
    const source = SOURCES[update.source] ?? 'Crossref';
    // The publisher and Retraction Watch often report the same notice.
    const key = `${kind}:${doi}`;
    const known = notices.get(key);
    if (known) {
      if (!known.sources.includes(source)) known.sources.push(source);
    } else notices.set(key, { kind, doi, date, sources: [source] });
  }
  // A publisher sometimes links its retraction to the wrong article, such as a comment on the paper.
  // Retraction Watch is checked by people, so its entry is the one that is shown.
  const all = [...notices.values()];
  const checked = all.find(({ kind, sources }) => kind === 'retraction' && sources.includes('Retraction Watch'));
  return checked ? all.filter((notice) => notice.kind !== 'retraction' || notice === checked) : all;
}

/** The journal or conference version of a preprint, if OpenAlex lists one on the same record. */
function readPublished(work: any, requested: string): PublishedVersion | null {
  for (const location of Array.isArray(work?.locations) ? work.locations : []) {
    const venue = location?.source?.display_name;
    const url = location?.landing_page_url;
    if (location?.version !== 'publishedVersion' || typeof venue !== 'string' || typeof url !== 'string') continue;
    if (!['journal', 'conference', 'book series'].includes(location.source.type) || !/^https?:\/\//.test(url)) continue;
    const doi = bareDoi(url);
    if (doi !== requested && !arxivIdFromDoi(doi)) return { venue, url, doi, retracted: work.is_retracted === true };
  }
  return null;
}

const chunks = <T>(items: T[]) =>
  Array.from({ length: Math.ceil(items.length / BATCH) }, (_, i) => items.slice(i * BATCH, (i + 1) * BATCH));

const older = (a: string | null, b: string | null) => (!a || !b ? a ?? b : Date.parse(a) < Date.parse(b) ? a : b);
const servedAt = (response: Response) => {
  const date = response.headers.get('date');
  return date && !Number.isNaN(Date.parse(date)) ? new Date(date).toISOString() : new Date().toISOString();
};

/**
 * Looks up many DOIs in a few requests. A registry that fails is reported as "unavailable", never as
 * a clean result, and so is one that `isOver` left no time for.
 */
export async function fetchStatuses(dois: string[], cache: RequestInit = {}, isOver = () => false): Promise<Map<string, PaperStatus>> {
  const wanted = [...new Set(dois.map(bareDoi).filter((doi): doi is string => Boolean(doi)))];
  const statuses = new Map<string, PaperStatus>(wanted.map((doi) => [doi, {
    doi, title: null, authors: [], crossref: 'unavailable', openalex: 'unavailable', notices: [],
    isPreprint: Boolean(arxivIdFromDoi(doi)), published: null, checkedAt: null,
  }]));

  const readCrossref = (item: any, at: string) => {
    const status = statuses.get(bareDoi(item?.DOI) ?? '');
    if (!status) return;
    status.crossref = 'checked';
    status.checkedAt = older(status.checkedAt, at);
    status.title = (Array.isArray(item.title) ? item.title[0] : null) ?? status.title;
    status.authors = (Array.isArray(item.author) ? item.author : []).map((author: any) => author.family ?? author.name).filter(Boolean);
    status.notices = readNotices(item['updated-by']);
    status.isPreprint ||= item.type === 'posted-content';
  };

  const crossref = async () => {
    // arXiv registers its DOIs with DataCite, so Crossref never lists them.
    const registered = wanted.filter((doi) => !arxivIdFromDoi(doi));
    for (const doi of wanted) if (arxivIdFromDoi(doi)) statuses.get(doi)!.crossref = 'not_listed';
    // A comma separates filters, so those DOIs are asked for one at a time.
    // One paper is also asked for directly: registries allow far more of those than searches, and the
    // dossier has usually just fetched and cached the same address.
    const alone = registered.length === 1;
    const single = registered.filter((doi) => alone || doi.includes(','));
    for (const batch of chunks(alone ? [] : registered.filter((doi) => !doi.includes(',')))) {
      if (isOver()) break;
      const filter = batch.map((doi) => `doi:${encodeURIComponent(doi)}`).join(',');
      try {
        const response = await registryFetch(`https://api.crossref.org/works?rows=${BATCH}&select=DOI,title,author,type,updated-by&filter=${filter}`, cache);
        if (!response.ok) continue;
        const at = servedAt(response);
        for (const item of (await response.json()).message.items) readCrossref(item, at);
        single.push(...batch.filter((doi) => statuses.get(doi)!.crossref !== 'checked'));
      } catch (error) {
        console.warn('Crossref status batch failed:', error instanceof Error ? error.name : 'unknown');
      }
    }
    // Ask again before saying a DOI is not listed: an unusual character can break the batch filter.
    for (const doi of single.slice(0, MAX_SINGLE_LOOKUPS)) {
      if (isOver()) break;
      try {
        const response = await registryFetch(`https://api.crossref.org/works/${encodeURIComponent(doi)}`, cache);
        if (response.status === 404) statuses.get(doi)!.crossref = 'not_listed';
        else if (response.ok) readCrossref((await response.json()).message, servedAt(response));
      } catch { /* stays unavailable */ }
    }
  };

  const readOpenAlex = (doi: string, work: any, at: string) => {
    const status = statuses.get(doi)!;
    status.openalex = work ? 'checked' : 'not_listed';
    status.checkedAt = older(status.checkedAt, at);
    if (!work) return;
    status.title ??= work.title ?? null;
    if (status.authors.length === 0) {
      status.authors = (work.authorships ?? []).map((entry: any) => entry.author?.display_name?.split(' ').at(-1)).filter(Boolean);
    }
    status.published = readPublished(work, doi);
    // A preprint can be filed under its journal DOI. Then the retraction is of the published version,
    // and is shown beside that version when OpenAlex names one.
    if (work.is_retracted !== true || (bareDoi(work.doi) !== doi && status.published)) return;
    const known = status.notices.find(({ kind }) => kind === 'retraction');
    // OpenAlex takes its retractions from Retraction Watch, so it is not a second witness beside it.
    if (known) { if (!known.sources.includes('Retraction Watch')) known.sources.push('OpenAlex'); }
    else status.notices.push({ kind: 'retraction', doi: null, date: null, sources: ['OpenAlex'] });
  };
  const isWorkFor = (doi: string) => {
    const arxivId = arxivIdFromDoi(doi);
    return (item: any) => bareDoi(item?.doi) === doi ||
      // A published preprint is filed under its journal DOI, with the preprint as one of its locations.
      (Array.isArray(item?.locations) ? item.locations : []).some((location: any) => bareDoi(location?.landing_page_url) === doi) ||
      Boolean(arxivId && String(item?.ids?.arxiv ?? '').toLowerCase().endsWith(`/${arxivId}`));
  };

  const openalex = async () => {
    const askAlone = async (doi: string) => {
      try {
        const response = await registryFetch(openAlexUrl(`https://api.openalex.org/works/https://doi.org/${encodeURIComponent(doi)}`), cache);
        if (!response.ok && response.status !== 404) return;
        const work = response.ok ? await response.json() : null;
        readOpenAlex(doi, isWorkFor(doi)(work) ? work : null, servedAt(response));
      } catch (error) {
        console.warn('OpenAlex status lookup failed:', error instanceof Error ? error.name : 'unknown');
      }
    };
    if (wanted.length === 1) return askAlone(wanted[0]);
    for (const batch of chunks(wanted)) {
      if (isOver()) break;
      const usable = batch.filter((doi) => !/[|,]/.test(doi));
      const filter = usable.map(encodeURIComponent).join('|');
      if (!filter) continue;
      try {
        const response = await registryFetch(openAlexUrl(`https://api.openalex.org/works?per-page=100&select=doi,title,is_retracted,ids,locations,authorships&filter=doi:${filter}`), cache);
        if (!response.ok) continue;
        const at = servedAt(response);
        const works = (await response.json()).results as any[];
        for (const doi of usable) readOpenAlex(doi, works.find(isWorkFor(doi)), at);
      } catch (error) {
        console.warn('OpenAlex status batch failed:', error instanceof Error ? error.name : 'unknown');
      }
    }
    // The list search looks only at a record's main DOI, so it misses preprints that were published since.
    const unfound = wanted.filter((doi) => statuses.get(doi)!.isPreprint && statuses.get(doi)!.openalex === 'not_listed');
    for (const doi of unfound.slice(0, MAX_SINGLE_LOOKUPS)) if (!isOver()) await askAlone(doi);
  };

  // Crossref first: its notices carry a date and a link, and OpenAlex only confirms them.
  await crossref();
  await openalex();
  for (const status of statuses.values()) {
    if (!status.isPreprint) status.published = null;
    // The notice that matters most is read first.
    status.notices.sort((a, b) => SERIOUSNESS.indexOf(a.kind) - SERIOUSNESS.indexOf(b.kind));
  }
  return statuses;
}

/** The newest version number of an arXiv paper, or null when arXiv does not answer clearly. */
export async function fetchLatestArxivVersion(arxivId: string): Promise<number | null> {
  try {
    const response = await fetch(`https://export.arxiv.org/api/query?max_results=1&id_list=${encodeURIComponent(arxivId)}`, {
      next: { revalidate: 60 * 60 * 24 }, headers: REGISTRY_HEADERS, signal: AbortSignal.timeout(6500),
    });
    if (!response.ok) return null;
    const entry = (await response.text()).match(/<entry>[\s\S]*?<id>https?:\/\/arxiv\.org\/abs\/(.+?)v(\d+)<\/id>/);
    return entry && entry[1].toLowerCase() === arxivId ? Number(entry[2]) : null;
  } catch {
    return null;
  }
}
