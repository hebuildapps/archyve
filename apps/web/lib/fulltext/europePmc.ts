import { decodeHtmlEntities } from '../utils/metaExtractor';
import type { Passage, PaperText } from './arxivHtml';

const MAX_XML = 8_000_000;
const MAX_TABLE = 2_000;

const readable = (xml: string) => decodeHtmlEntities(xml
  .replace(/<(?:tex-math|object-id|label)\b[^<>]*>[^<]*<\/(?:tex-math|object-id|label)>/g, ' ')
  .replace(/<[^<>]*>/g, (tag) => (/^<\/?(?:italic|bold|sup|sub|xref|sc|ext-link|underline|styled-content|named-content)\b/.test(tag) ? '' : ' ')))
  .replace(/\s+/g, ' ').replace(/ ([.,;:)])/g, '$1').trim();

/** Splits a journal article in JATS XML into paragraphs and tables. Reference lists and notes are left out. */
export function parseJats(xml: string, url: string): PaperText {
  const text = xml.slice(0, MAX_XML);
  const passages: Passage[] = [];
  const tables: Passage[] = [];
  const title = readable(text.match(/<article-title\b[^<>]*>([\s\S]{1,2000}?)<\/article-title>/)?.[1] ?? '') || null;
  const abstractAt = text.search(/<abstract\b/);
  const bodyAt = text.indexOf('<body');
  const backAt = text.indexOf('<back', bodyAt === -1 ? 0 : bodyAt);
  const regions = [
    abstractAt === -1 ? '' : text.slice(abstractAt, text.indexOf('</abstract>', abstractAt) + 1 || undefined),
    bodyAt === -1 ? '' : text.slice(bodyAt, backAt === -1 ? undefined : backAt),
  ];
  regions.forEach((region, part) => {
    let section = part === 0 ? 'Abstract' : '';
    let anchor: string | null = null;
    let from = 0;
    for (const { 0: tag, 1: name, index } of region.matchAll(/<(sec|title|p|table-wrap)\b[^<>]*>/g)) {
      if (index < from || tag.endsWith('/>')) continue;
      if (name === 'sec') {
        anchor = tag.match(/\bid="([^"]+)"/)?.[1] ?? anchor;
        continue;
      }
      const end = region.indexOf(`</${name}>`, index);
      // Without a closing tag the rest of the file cannot be read reliably.
      if (end === -1) break;
      from = end;
      const inner = region.slice(index + tag.length, end);
      if (name === 'title') section = part === 0 ? 'Abstract' : readable(inner).slice(0, 160);
      else if (name === 'p') {
        const words = readable(inner);
        if (words.length >= 20) passages.push({ section, anchor, text: words, links: [] });
      } else {
        const rows = readable(inner.replace(/<\/t[dh]>/g, ' | ').replace(/<\/tr>/g, ' ; ')).slice(0, MAX_TABLE);
        if (rows.length >= 20) tables.push({ section, anchor: tag.match(/\bid="([^"]+)"/)?.[1] ?? anchor, text: `Table: ${rows}`, links: [] });
      }
    }
  });
  return { url, title, passages, tables, titleLinks: [] };
}

/** Full text of an article in the Europe PMC open access collection, or null when it has none. */
export async function fetchEuropePmcText(pmcid: string): Promise<PaperText | null> {
  try {
    const response = await fetch(`https://www.ebi.ac.uk/europepmc/webservices/rest/${pmcid}/fullTextXML`, {
      next: { revalidate: 60 * 60 * 24 * 7 },
      headers: { 'User-Agent': 'ArchyveResearchAgent/2.0 (mailto:archyveai@gmail.com)' },
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) return null;
    const text = parseJats(await response.text(), `https://pmc.ncbi.nlm.nih.gov/articles/${pmcid}/`);
    return text.passages.length > 0 ? text : null;
  } catch {
    return null;
  }
}
