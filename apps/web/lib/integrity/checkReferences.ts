import { bareDoi } from '../utils/doi';
import { Reference, sameAuthor, sameTitle } from './bibliography';
import { fetchStatuses, PaperStatus, registryFetch } from './status';

export type Finding =
  /** The DOI in the list leads to a paper with another title. */
  | { kind: 'other_paper'; title: string }
  | { kind: 'unknown_doi' }
  /** A DOI for a reference that had none. */
  | { kind: 'found_doi'; doi: string; title: string }
  | { kind: 'no_record'; expected: boolean }
  /** Several records share this title and author, so choosing one would be a guess. */
  | { kind: 'ambiguous' }
  | { kind: 'not_checked'; why: 'limit' | 'time' | 'unavailable' | 'not_listed' }
  | { kind: 'published'; venue: string; url: string; doi: string | null; retracted: boolean };

export interface CheckedReference {
  key: string;
  title: string | null;
  doi: string | null;
  status: PaperStatus | null;
  findings: Finding[];
}

/** Title searches run one at a time, so their number decides how long a check takes. */
export const MAX_SEARCHES = 60;

/** How many DOIs are looked up at doi.org at once. */
const AT_ONCE = 5;

type Match = { doi: string; title: string; venue: string | null; type: string };

/** The Crossref record for a reference, only when title and author both agree and no other record does. */
async function search(reference: Reference, published = false): Promise<Match | null | 'ambiguous' | 'unavailable'> {
  const query = new URLSearchParams({ rows: '8', select: 'DOI,title,author,type,container-title,issued' });
  if (reference.title && reference.author) {
    query.set('query.title', reference.title.slice(0, 350));
    query.set('query.author', reference.author.slice(0, 50));
  } else {
    query.set('query.bibliographic', (reference.title ?? reference.text).slice(0, 400));
  }
  try {
    const response = await registryFetch(`https://api.crossref.org/works?${query}`);
    if (!response.ok) return 'unavailable';
    const matches: (Match & { year: number | null })[] = [];
    /* eslint-disable-next-line @typescript-eslint/no-explicit-any -- untyped registry JSON */
    for (const item of (await response.json()).message.items as any[]) {
      const doi = bareDoi(item.DOI);
      const title = item.title?.[0];
      if (!doi || typeof title !== 'string') continue;
      const families = (item.author ?? []).map((author: { family?: string; name?: string }) => author.family ?? author.name).filter(Boolean) as string[];
      if (published && !['journal-article', 'proceedings-article'].includes(item.type)) continue;
      if (reference.isBook && !reference.isPaper && ['journal-article', 'proceedings-article', 'posted-content'].includes(item.type)) continue;
      const matched = reference.title
        ? sameTitle(reference.title, title, 0.9) && families.length > 0 && sameAuthor(reference.author, families)
        // A free-text line must contain the whole title and an author of the record.
        : title.length > 15 && contains(reference.text, title) && families.some((name) => contains(reference.text, name));
      if (matched) matches.push({ doi, title, venue: item['container-title']?.[0] ?? null, type: item.type, year: item.issued?.['date-parts']?.[0]?.[0] ?? null });
    }
    // Prefer the published record over a preprint of it, then the one from the stated year.
    const narrow = (keep: (match: (typeof matches)[number]) => boolean, from: typeof matches) => {
      const kept = from.filter(keep);
      return kept.length > 0 ? kept : from;
    };
    const best = narrow(({ year }) => Boolean(reference.year && year && Math.abs(year - reference.year) <= 1),
      narrow(({ type }) => type !== 'posted-content', matches));
    return best.length > 1 ? 'ambiguous' : best[0] ?? null;
  } catch {
    return 'unavailable';
  }
}

const words = (text: string) => ` ${text.normalize('NFKD').toLowerCase().replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;
const contains = (text: string, part: string) => words(text).includes(words(part));

/** DOIs from other agencies, such as DataCite, are unknown to Crossref but still real. */
async function doiExists(doi: string): Promise<boolean | null> {
  try {
    const response = await registryFetch(`https://doi.org/api/handles/${encodeURIComponent(doi)}`);
    if (response.status === 404) return false;
    return response.ok ? (await response.json()).responseCode === 1 : null;
  } catch {
    return null;
  }
}

export async function checkReferences(
  references: Reference[],
  onProgress: (done: number, total: number) => void = () => {},
  /** Seconds left before the answer is due. Whatever has not been checked by then is reported as not checked. */
  secondsLeft: () => number = () => Infinity,
): Promise<CheckedReference[]> {
  const findings = new Map<Reference, Finding[]>(references.map((reference) => [reference, []]));
  const dois = new Map<Reference, string>();
  for (const reference of references) if (reference.doi) dois.set(reference, reference.doi);

  const statuses = await fetchStatuses([...dois.values()], {}, () => secondsLeft() < 60);

  // 1. References without a DOI, then preprints that OpenAlex does not link to a published version.
  const missing = references.filter((reference) => !reference.doi);
  const preprints = references.filter((reference) => {
    const status = reference.doi ? statuses.get(reference.doi) : null;
    return status?.isPreprint && !status.published && (reference.title ?? status.title);
  });
  const total = Math.min(missing.length + preprints.length, MAX_SEARCHES);
  let done = 0;
  onProgress(done, total);
  for (const reference of missing) {
    const found = done >= MAX_SEARCHES ? 'limit' : secondsLeft() < 45 ? 'time' : await search(reference);
    if (found === 'limit' || found === 'time' || found === 'unavailable') findings.get(reference)!.push({ kind: 'not_checked', why: found });
    else if (!found) findings.get(reference)!.push({ kind: 'no_record', expected: Boolean(reference.isPaper) });
    else if (found === 'ambiguous') findings.get(reference)!.push({ kind: 'ambiguous' });
    else {
      dois.set(reference, found.doi);
      findings.get(reference)!.push({ kind: 'found_doi', doi: found.doi, title: found.title });
    }
    if (found !== 'limit' && found !== 'time') onProgress(++done, total);
  }
  for (const reference of preprints) {
    if (done >= MAX_SEARCHES || secondsLeft() < 45) break;
    const status = statuses.get(reference.doi!)!;
    const found = await search({ ...reference, title: reference.title ?? status.title, author: reference.author ?? status.authors[0] ?? null }, true);
    if (found && typeof found === 'object' && found.doi !== reference.doi) {
      findings.get(reference)!.push({ kind: 'published', venue: found.venue ?? 'another venue', url: `https://doi.org/${found.doi}`, doi: found.doi, retracted: false });
    }
    onProgress(++done, total);
  }

  // 2. A DOI found by title needs the same retraction check as one that was in the list.
  const found = [...dois.values()].filter((doi) => !statuses.has(doi));
  if (found.length > 0) for (const [doi, status] of await fetchStatuses(found, {}, () => secondsLeft() < 20)) statuses.set(doi, status);

  // 3. A DOI that neither registry lists can still be real.
  const unlisted = references.filter((reference) => {
    const status = reference.doi ? statuses.get(reference.doi) : null;
    return status?.crossref === 'not_listed' && status.openalex === 'not_listed';
  });
  const exists = new Map<Reference, boolean | null>();
  for (let i = 0; i < unlisted.length && secondsLeft() > 15; i += AT_ONCE) {
    await Promise.all(unlisted.slice(i, i + AT_ONCE).map(async (reference) => exists.set(reference, await doiExists(reference.doi!))));
  }

  return references.map((reference) => {
    const doi = dois.get(reference) ?? null;
    const status = doi ? statuses.get(doi) ?? null : null;
    const own = findings.get(reference)!;
    if (status && reference.doi) {
      if (status.title && reference.title && !sameTitle(reference.title, status.title, 0.35)) {
        own.unshift({ kind: 'other_paper', title: status.title });
      }
      if (status.crossref === 'not_listed' && status.openalex === 'not_listed') {
        const real = exists.get(reference);
        own.push(real === false ? { kind: 'unknown_doi' } : { kind: 'not_checked', why: real ? 'not_listed' : 'unavailable' });
      } else if (status.crossref !== 'checked' && status.openalex !== 'checked') {
        own.push({ kind: 'not_checked', why: 'unavailable' });
      }
      if (status.published) own.push({ kind: 'published', ...status.published });
    }
    return { key: reference.key, title: reference.title ?? status?.title ?? (reference.text || null), doi, status, findings: own };
  });
}
