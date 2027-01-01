import { arxivIdFromDoi, bareDoi } from '../utils/doi';
import { fetchArxivText, PaperText } from './arxivHtml';
import { fetchEuropePmcText } from './europePmc';

export type PaperRead = PaperText & { read: 'full_text' | 'abstract'; /** For the retraction check. */ doi: string | null };

const SEARCH = 'https://www.ebi.ac.uk/europepmc/webservices/rest/search?format=json&resultType=core&pageSize=1&query=';
const HEADERS = { 'User-Agent': 'ArchyveResearchAgent/2.0 (mailto:archyveai@gmail.com)' };

/** The identifier in what a reader typed: a DOI, an arXiv ID or a PubMed Central ID, alone or inside a link. */
export function readIdentifier(input: string): { arxiv?: string; pmcid?: string; doi?: string } | null {
  const text = input.trim().slice(0, 2000);
  const arxiv = text.match(/arxiv\.org\/(?:abs|pdf|html)\/((?:\d{4}\.\d{4,5})|(?:[a-z-]+(?:\.[a-z]{2})?\/\d{7}))/i)?.[1]
    ?? text.match(/^(?:arxiv:\s*)?(\d{4}\.\d{4,5})(?:v\d+)?$/i)?.[1];
  if (arxiv) return { arxiv: arxiv.toLowerCase() };
  const pmcid = text.match(/\bPMC\d{4,9}\b/i)?.[0].toUpperCase();
  if (pmcid) return { pmcid };
  let plain = text;
  try { plain = decodeURIComponent(text); } catch { /* A DOI can hold a bare percent sign. */ }
  const doi = bareDoi(plain.match(/\b10\.\d{4,9}\/[^\s"?#]+/)?.[0].replace(/(?:\/(?:full|pdf|epdf|abstract|fulltext|html))+$/i, '').replace(/[.,;:]+$/, ''));
  if (!doi) return null;
  const fromDoi = arxivIdFromDoi(doi);
  return fromDoi ? { arxiv: fromDoi.replace(/v\d+$/, '') } : { doi };
}

interface EuropePmcRecord {
  doi?: string; pmcid?: string; title?: string; abstractText?: string; isOpenAccess?: string;
}

/**
 * The text of a paper from arXiv or the open access part of Europe PMC, or its abstract when the full text
 * is not openly available. Nothing behind a paywall is requested.
 */
export async function findPaperText(input: string): Promise<PaperRead | 'not_a_paper' | 'not_available'> {
  const id = readIdentifier(input);
  if (!id) return 'not_a_paper';
  if (id.arxiv) {
    const text = await fetchArxivText(id.arxiv);
    return text ? { ...text, read: 'full_text', doi: `10.48550/arxiv.${id.arxiv}` } : 'not_available';
  }
  try {
    const query = id.pmcid ? `PMCID:${id.pmcid}` : `DOI:"${id.doi!.replace(/["\\]/g, '')}"`;
    const response = await fetch(SEARCH + encodeURIComponent(query), {
      next: { revalidate: 60 * 60 * 24 }, headers: HEADERS, signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) return 'not_available';
    const record: EuropePmcRecord | undefined = (await response.json()).resultList?.result?.[0];
    if (!record || (id.doi && bareDoi(record.doi) !== id.doi) || (id.pmcid && record.pmcid !== id.pmcid)) return 'not_available';
    if (record.pmcid && record.isOpenAccess === 'Y') {
      const text = await fetchEuropePmcText(record.pmcid);
      if (text) return { ...text, read: 'full_text', doi: bareDoi(record.doi) };
    }
    const abstract = record.abstractText?.replace(/<[^<>]*>/g, ' ').replace(/\s+/g, ' ').trim();
    if (!abstract || abstract.length < 100) return 'not_available';
    return {
      url: record.doi ? `https://doi.org/${record.doi}` : `https://europepmc.org/article/PMC/${record.pmcid}`,
      title: record.title?.replace(/<[^<>]*>/g, '') ?? null,
      passages: [{ section: 'Abstract', anchor: null, text: abstract, links: [] }], tables: [], titleLinks: [], read: 'abstract', doi: bareDoi(record.doi),
    };
  } catch {
    return 'not_available';
  }
}
