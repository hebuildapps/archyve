import { getTitleSimilarity } from '../enrichment/validation';
import { bareDoi } from '../utils/doi';

export interface Reference {
  /** BibTeX key, or the line number of a plain list. */
  key: string;
  title: string | null;
  /** First author's family name. */
  author: string | null;
  year: number | null;
  doi: string | null;
  isArxiv: boolean;
  /** A journal or conference paper, which Crossref nearly always lists. */
  isPaper?: boolean;
  /** A whole book. Reviews of it in journals carry the same title and often the same author. */
  isBook?: boolean;
  /** Plain text to search with when there is no title field. */
  text: string;
  /** Where the BibTeX entry starts, and where its first field starts, in the original text. */
  start?: number;
  fieldsStart?: number;
}

const ARXIV_ID = /(?:arxiv[:./\s]*(?:org\/(?:abs|pdf|html)\/)?|^)((?:\d{4}\.\d{4,5})|(?:[a-z-]{1,20}(?:\.[a-z]{2})?\/\d{7}))(?:v\d+)?/i;
const DOI = /\b10\.\d{4,9}\/[^\s"{}]{1,300}/i;

/** Readable text from a BibTeX value: accents and commands lose their markup but keep their letters. */
export function plainBibText(value: string): string {
  return value
    .replace(/\\([&%$#_])/g, '$1')
    .replace(/\\((?:La|Bib)?TeX)(?![a-z])/gi, '$1')
    .replace(/\\(?:ss|ae|oe|aa|o|l|i|j)(?![a-z])/gi, (command) => command.slice(1))
    .replace(/\\(?:[a-z]+\s*|[^a-z])/gi, '')
    .replace(/[{}]/g, '').replace(/~/g, ' ').replace(/\s+/g, ' ').trim();
}

function findDoi(value: string | undefined): string | null {
  const plain = value
    // Links often carry the DOI in encoded form, such as %28 for a bracket.
    ?.replace(/%(?:2[0-9a-f]|3[a-f]|5[bdf])/gi, decodeURIComponent)
    // Older Wiley DOIs hold "<" and ">", which LaTeX files write in several ways. HTML tags are not part of a DOI.
    .replace(/\{\\textless\s*\}|\\textless(?:\{\}|\s)?|\$<\$|&lt;/g, '<').replace(/\{\\textgreater\s*\}|\\textgreater(?:\{\}|\s)?|\$>\$|&gt;/g, '>')
    .replace(/<\/[a-z][a-z0-9]{0,20}>/gi, ' ')
    .replace(/\{\\_\}|\$\\?_\$|\\_/g, '_');
  const match = plain?.match(DOI)?.[0];
  if (!match) return null;
  // Closing punctuation belongs to the sentence. A bracket belongs to the DOI only when it was opened inside it.
  let end = match.length;
  for (; end > 0; end--) {
    const kept = match.slice(0, end);
    const last = kept.at(-1)!;
    const count = (char: string) => kept.split(char).length;
    const extra = '.,;:'.includes(last) || (last === ')' && count(')') > count('(')) || (last === '>' && count('>') > count('<'));
    if (!extra) break;
  }
  return bareDoi(match.slice(0, end));
}

const findArxiv = (value: string | undefined) => value?.trim().match(ARXIV_ID)?.[1].toLowerCase() ?? null;

/** End index of a braced, quoted or bare BibTeX value that starts at `at`, never past `limit`. */
function valueEnd(text: string, at: number, limit = text.length): number {
  let depth = 0;
  let quoted = false;
  for (let i = at; i < limit; i++) {
    const char = text[i];
    if (char === '\\') i++;
    else if (char === '{') depth++;
    else if (char === '}') {
      if (depth === 0) return i;
      depth--;
    } else if (char === '"' && depth === 0) quoted = !quoted;
    else if (char === ',' && depth === 0 && !quoted) return i;
  }
  return limit;
}

function parseBibtex(text: string): Reference[] {
  const references: Reference[] = [];
  const starts = [...text.matchAll(/^[ \t]*@[a-z]+[ \t]*\{/gim)].map(({ index }) => index).reverse();
  let blocksClose = true;
  const entry = /@(?:(comment|string|preamble)\s*\{|([a-z]+)\s*\{\s*([^\s,{}"]+)\s*,)/gi;
  for (let match = entry.exec(text); match; match = entry.exec(text)) {
    if (match[1]) {
      // Skip the whole block, so an entry that was commented out stays out. A block that is never
      // closed is skipped by its first line only, and that is remembered to avoid scanning again.
      let at = entry.lastIndex;
      while (blocksClose && at <= text.length && text[at - 1] !== '}') at = valueEnd(text, at) + 1;
      if (at > text.length) blocksClose = false;
      else if (blocksClose) entry.lastIndex = at;
      continue;
    }
    // An entry ends where the next one starts, so a missing brace cannot swallow the rest of the list.
    while (starts.length > 0 && starts.at(-1)! <= match.index) starts.pop();
    const limit = starts.at(-1) ?? text.length;
    const fields: Record<string, string> = {};
    let at = entry.lastIndex;
    while (at < limit) {
      const field = /^[\s,]*([a-z][\w-]*)\s*=\s*/i.exec(text.slice(at, Math.min(at + 200, limit)));
      if (!field) break;
      const start = at + field[0].length;
      const end = valueEnd(text, start, limit);
      fields[field[1].toLowerCase()] ??= text.slice(start, end).trim().replace(/^["{]([\s\S]*)["}]$/, '$1');
      at = end;
      if (text[at] === '}') break;
    }
    const eprint = /^arxiv$/i.test(plainBibText(fields.archiveprefix ?? fields.eprinttype ?? '')) || /arxiv/i.test(fields.journal ?? '')
      ? findArxiv(fields.eprint) : null;
    const arxiv = eprint ?? [fields.journal, fields.url, fields.note, fields.howpublished, fields.volume]
      .filter((value) => /arxiv/i.test(value ?? '')).map(findArxiv).find(Boolean) ?? null;
    const doi = findDoi(fields.doi) ?? findDoi(fields.url) ?? (arxiv ? bareDoi(`10.48550/arXiv.${arxiv}`) : null);
    const authors = plainBibText(fields.author ?? fields.editor ?? '').split(/\s+and\s+/i)[0];
    references.push({
      key: match[3],
      title: plainBibText(fields.title ?? '') || null,
      author: (authors.includes(',') ? authors.split(',')[0] : authors.split(' ').at(-1)) || null,
      year: Number((fields.year ?? fields.date ?? '').match(/\d{4}/)?.[0]) || null,
      doi,
      isArxiv: Boolean(doi?.startsWith('10.48550/arxiv.')),
      isPaper: /^(?:article|inproceedings|conference)$/i.test(match[2]),
      isBook: /^(?:book|inbook|booklet|manual|phdthesis|mastersthesis|thesis|collection)$/i.test(match[2]),
      text: '',
      start: match.index,
      fieldsStart: match.index + match[0].length,
    });
    entry.lastIndex = Math.max(at, entry.lastIndex);
  }
  return references;
}

/** "12(3), 45-67", "12:345-9" or "vol. 12", which only articles have. */
const VOLUME = /\b\d{1,4}\s?\(\d{1,4}(?:[-–]\d{1,4})?\)|\b\d{1,4}\s?[:,]\s?(?:pp?\.\s?)?[a-z]?\d{1,6}\s?[-–]\s?[a-z]?\d{1,6}\b|\bvol(?:ume|\.)\s?\d|\bin proceedings\b|\bproc\./i;
/** A publisher or an edition, which articles do not name. */
const BOOK = /\b(?:university press|press|publishers?|publishing|verlag|\d(?:st|nd|rd|th) ed(?:ition|n|\.)|& sons|and sons|oliver (?:and|&) boyd|isbn)\b/i;

function parseLines(text: string): Reference[] {
  return text.split(/\r?\n/).flatMap((raw, index) => {
    const line = raw.trim();
    if (line.length < 8) return [];
    const arxiv = findArxiv(line);
    const doi = findDoi(line) ?? (arxiv ? bareDoi(`10.48550/arXiv.${arxiv}`) : null);
    return [{
      key: `Line ${index + 1}`, title: null, author: null, year: null, doi,
      isArxiv: Boolean(doi?.startsWith('10.48550/arxiv.')), isPaper: VOLUME.test(line.slice(0, 600)), isBook: BOOK.test(line.slice(0, 600)),
      text: line.slice(0, 400),
    }];
  });
}

export const isBibtex = (text: string) => /@[a-z]+\s*\{/i.test(text);

export const parseReferences = (text: string) => isBibtex(text) ? parseBibtex(text) : parseLines(text);

/** Publishers put "RETRACTED:" in front of a title, which must not make it look like another paper. */
const withoutMarker = (title: string) => title.replace(/^\s*(?:retracted(?:\s+article)?|withdrawn)\s*[:.-]\s*/i, '');

/** Whether two titles can be the same work. A missing subtitle is not a difference. */
export function sameTitle(a: string, b: string, threshold: number): boolean {
  const [short, long] = [withoutMarker(a), withoutMarker(b)].map((title) => title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim())
    .sort((x, y) => x.length - y.length);
  if (short.length >= 12 && long.startsWith(short)) return true;
  return getTitleSimilarity(short, long) >= threshold;
}

const fold = (name: string) => name.normalize('NFKD').toLowerCase().replace(/[^\p{L}]/gu, '');

export const sameAuthor = (author: string | null, family: string[]) =>
  !author || family.length === 0 || family.some((name) => fold(name) === fold(author) || fold(name).endsWith(fold(author)) || fold(author).endsWith(fold(name)));

/**
 * The original file with accepted DOIs added and a comment above entries that need attention. Nothing
 * already in the file is changed or removed.
 */
export function annotateBibtex(text: string, additions: { key: string; doi?: string; comment?: string }[]): string {
  const wanted = new Map(additions.map((addition) => [addition.key, addition]));
  const edits = parseReferences(text).flatMap((reference) => {
    const addition = wanted.get(reference.key);
    if (!addition || reference.start === undefined || reference.fieldsStart === undefined) return [];
    return [
      ...(addition.comment ? [{ at: reference.start, insert: `% Archyve: ${addition.comment.replace(/[\r\n@]+/g, ' ')}\n` }] : []),
      ...(addition.doi ? [{ at: reference.fieldsStart, insert: `\n  doi = {${addition.doi}},` }] : []),
    ];
  });
  let output = text;
  for (const { at, insert } of edits.sort((a, b) => b.at - a.at)) output = output.slice(0, at) + insert + output.slice(at);
  return output;
}
