import { splitSentences } from '../ai/grounding';
import { decodeHtmlEntities } from '../utils/metaExtractor';

export interface Passage {
  /** Heading of the section the text is in, such as "4 Experiments". */
  section: string;
  /** Element ID on the arXiv page, so a reader can open the exact place. */
  anchor: string | null;
  text: string;
  /** Web addresses the text links to. */
  links: string[];
  /** The sentence each of those links is in. */
  linkSentences?: Record<string, string>;
}

export interface PaperText {
  url: string;
  title: string | null;
  passages: Passage[];
  /** Tables as text, one row after another. Kept apart because their cells are not sentences. */
  tables: Passage[];
  /** Web addresses printed with the title and authors. */
  titleLinks: string[];
}

const MAX_HTML = 8_000_000;
const MAX_TABLE = 2_000;

/** Replaces each element that `open` starts and `close` ends, in one pass however malformed the page is. */
function replaceBlocks(html: string, open: RegExp, close: string, replacement: (tag: string) => string): string {
  let output = '';
  let from = 0;
  for (const match of html.matchAll(open)) {
    if (match.index < from) continue;
    const end = html.indexOf(close, match.index + match[0].length);
    if (end === -1) break;
    output += html.slice(from, match.index) + replacement(match[0]);
    from = end + close.length;
  }
  return output + html.slice(from);
}

/** Readable text of an HTML fragment. Formulas are kept as the TeX that arXiv stores beside them. */
function readable(html: string): string {
  const withTex = replaceBlocks(html, /<math\b[^<>]*>/g, '</math>', (tag) => ` ${tag.match(/\balttext="([^"]*)"/)?.[1] ?? ''} `);
  const withoutMarks = replaceBlocks(replaceBlocks(withTex, /<sup\b[^<>]*\bltx_note_mark\b[^<>]*>/g, '</sup>', () => ' '),
    /<span\b[^<>]*\bltx_tag_note\b[^<>]*>/g, '</span>', () => ' ');
  return decodeHtmlEntities(withoutMarks
    .replace(/<[^<>]*>/g, (tag) => (/^<\/?(?:a|span|em|i|b|strong|cite|sup|sub|code)\b/.test(tag) ? '' : ' ')))
    .replace(/&nbsp;|\u00a0/g, ' ').replace(/\s+/g, ' ').replace(/ ([.,;:)])/g, '$1').trim();
}

const linksIn = (html: string) => [...new Set([...html.matchAll(/\bhref="(https?:\/\/[^"<>]{1,2000})"/g)].map((link) => decodeHtmlEntities(link[1])))];

/** Each table or figure caption with the cells that follow it. */
function readTables(body: string): Passage[] {
  const tables: Passage[] = [];
  let from = 0;
  for (const { 0: tag, index } of body.matchAll(/<figure\b[^<>]*\bltx_table\b[^<>]*>/g)) {
    if (index < from) continue;
    const end = body.indexOf('</figure>', index);
    if (end === -1) break;
    from = end;
    const text = readable(body.slice(index, end).replace(/<\/t[dh]>/g, ' | ').replace(/<\/tr>/g, ' ; ')).slice(0, MAX_TABLE);
    if (text.length >= 20) tables.push({ section: 'Table', anchor: tag.match(/\bid="([^"]+)"/)?.[1] ?? null, text, links: [] });
  }
  return tables;
}

/** The sentence that holds each link. A mark after the linked words shows where the link was, and is then removed. */
function sentencesOfLinks(html: string, links: string[]): Record<string, string> {
  let current = -1;
  const marked = html.replace(/[\uE000\uE001]/g, '').replace(/<a\b[^<>]*>|<\/a>/g, (tag) => {
    if (tag !== '</a>') {
      current = links.indexOf(linksIn(tag)[0]);
      return '';
    }
    const mark = current === -1 ? '' : `\uE000${current}\uE001`;
    current = -1;
    return mark;
  });
  const sentences: Record<string, string> = {};
  for (const sentence of splitSentences(readable(marked))) {
    for (const [, index] of sentence.matchAll(/\uE000(\d+)\uE001/g)) {
      sentences[links[Number(index)]] ??= sentence.replace(/\uE000\d+\uE001/g, '').replace(/ ([.,;:)])/g, '$1').trim();
    }
  }
  return sentences;
}

/** Splits an arXiv HTML page into paragraphs with their section and position. Reference lists are left out. */
export function parseArxivHtml(html: string, url: string): PaperText {
  const passages: Passage[] = [];
  let section = '';
  let anchor: string | null = null;
  let from = 0;
  let open = true;
  let notesClose = true;
  const body = replaceBlocks(html.slice(0, MAX_HTML), /<section\b[^<>]*\bltx_bibliography\b[^<>]*>/g, '</section>', () => '');
  const authors = body.indexOf('<div class="ltx_authors"');
  const ends = ['<div class="ltx_abstract"', '<section'].map((tag) => body.indexOf(tag, authors)).filter((at) => at > 0);
  const title = authors === -1 || ends.length === 0 ? '' : body.slice(authors, Math.min(...ends));

  for (const { 0: tag, 1: name, index } of body.matchAll(/<([a-z]+\d?)\b[^<>]*>/g)) {
    const id = tag.match(/\bid="([^"]+)"/)?.[1];
    if (index < from || !open) continue;
    if (id && name !== 'span' && name !== 'a') anchor = id;
    const heading = /^h[1-6]$/.test(name) && /\bltx_title\b(?!_document)/.test(tag) && !tag.includes('ltx_title_document');
    const paragraph = name === 'p' && /\bltx_p\b/.test(tag);
    // A footnote inside a paragraph is read with it. This one belongs to the title or the authors.
    const note = name === 'span' && notesClose && /\bltx_note_content\b/.test(tag);
    if (!heading && !paragraph && !note) continue;
    const start = index + tag.length;
    const end = body.indexOf(note ? '</span></span>' : `</${name}>`, start);
    // Without a closing tag the rest of the page cannot be read reliably.
    if (end === -1) {
      if (!note) open = false;
      else notesClose = false;
      continue;
    }
    from = end;
    const inner = body.slice(start, end);
    const text = readable(inner);
    if (heading) section = text.slice(0, 160);
    else if (text.length >= 20) {
      const links = linksIn(inner);
      passages.push({ section, anchor, text, links, ...(links.length > 0 ? { linkSentences: sentencesOfLinks(inner, links) } : {}) });
    }
  }
  const heading = body.match(/<h1\b[^<>]*\bltx_title_document\b[^<>]*>([\s\S]{1,4000}?)<\/h1>/)?.[1];
  return { url, title: heading ? readable(heading) : null, passages, tables: readTables(body), titleLinks: linksIn(title) };
}

/** Full text of an arXiv paper, or null when arXiv has no HTML version or does not answer. */
export async function fetchArxivText(arxivId: string): Promise<PaperText | null> {
  const url = `https://arxiv.org/html/${arxivId}`;
  try {
    const response = await fetch(url, {
      next: { revalidate: 60 * 60 * 24 * 7 },
      headers: { 'User-Agent': 'ArchyveResearchAgent/2.0 (mailto:archyveai@gmail.com)' },
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) return null;
    const text = parseArxivHtml(await response.text(), url);
    return text.passages.length > 0 ? text : null;
  } catch {
    return null;
  }
}
