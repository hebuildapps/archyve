import { arxivIdFromDoi, bareDoi } from './doi';

const ARXIV_ID = /^(?:\d{4}\.\d{4,5}|[a-z-]+(?:\.[a-z]{2})?\/\d{7})(?:v\d+)?$/i;
// These have their own adapters, which read more from the link than a DOI.
const OWN_ADAPTER = /(?:^|\.)(?:ieeexplore\.ieee\.org|link\.springer\.com|sciencedirect\.com|jstor\.org|arxiv\.org|ncbi\.nlm\.nih\.gov)$/i;
/** Parts that publishers put after the DOI in a link. */
const AFTER_DOI = /(?:\/(?:full|fulltext|pdf|epdf|abstract|html|meta|references|figures))+\/?$/i;

const arxiv = (id: string) => `https://arxiv.org/abs/${id}`;
/** One address per DOI, however it was typed. An arXiv DOI becomes the arXiv page, which papers are saved under. */
const doiLink = (doi: string) => {
  const arxivId = arxivIdFromDoi(doi);
  return arxivId && ARXIV_ID.test(arxivId) ? arxiv(arxivId) : `https://doi.org/${doi.toLowerCase().split('/').map(encodeURIComponent).join('/')}`;
};

/** The DOI written somewhere in a link, without what the publisher's site adds around it. */
export function doiInLink(link: URL): string | null {
  let text = `${link.pathname} ${[...link.searchParams.values()].join(' ')}`;
  try { text = `${decodeURIComponent(link.pathname)} ${[...link.searchParams.values()].join(' ')}`; } catch { /* keep the encoded form */ }
  let doi = text.match(/(?:^|[/\s=:])(10\.\d{4,9}\/[^\s?#&]{1,300})/)?.[1].replace(AFTER_DOI, '').replace(/[/.,;:]+$/, '');
  // bioRxiv and medRxiv add the version and the file type to the DOI.
  if (doi && /(?:^|\.)(?:biorxiv|medrxiv)\.org$/i.test(link.hostname)) doi = doi.replace(/v\d+(?:\.(?:full|abstract|supplementary-material))?(?:\.pdf)?$/i, '');
  return bareDoi(doi?.replace(/\.pdf$/i, ''));
}

/** Sites whose own article numbers are the last part of the DOI, or that show papers from arXiv or PubMed. */
function knownSite(link: URL): string | null {
  const host = link.hostname.toLowerCase().replace(/^(?:www|m)\./, '');
  const path = link.pathname;
  const part = (pattern: RegExp) => path.match(pattern)?.[1];
  if (host === 'nature.com') {
    const id = part(/^\/articles\/([\w.-]+?)(?:\.pdf|_reference\.pdf)?\/?$/);
    return id ? doiLink(`10.1038/${id}`) : null;
  }
  if (host === 'elifesciences.org') {
    const id = part(/^\/articles\/(\d{4,6})/);
    return id ? doiLink(`10.7554/eLife.${id}`) : null;
  }
  if (host === 'aclanthology.org') {
    const id = part(/^\/([A-Z]\d{2}-\d{4}|\d{4}\.[\w-]+\.\d+)(?:\.pdf)?\/?$/);
    return id ? doiLink(`10.18653/v1/${id}`) : null;
  }
  if (host === 'zenodo.org') {
    const id = part(/^\/records?\/(\d+)/);
    return id ? doiLink(`10.5281/zenodo.${id}`) : null;
  }
  if (host === 'pubs.rsc.org') {
    const id = part(/\/article(?:landing|html|pdf)\/\d{4}\/\w+\/([a-z]\d\w{7,8})/i);
    return id ? doiLink(`10.1039/${id.toUpperCase()}`) : null;
  }
  if (host === 'cell.com') {
    const pii = part(/\/(?:fulltext|abstract|pdf)\/(S[\dX()-]{16,24})/i)?.replace(/[()-]/g, '');
    return pii && /^S[\dX]{16}$/i.test(pii) ? `https://www.sciencedirect.com/science/article/pii/${pii}` : null;
  }
  if (['alphaxiv.org', 'ar5iv.org', 'ar5iv.labs.arxiv.org', 'huggingface.co'].includes(host)) {
    const id = part(/^\/(?:abs|pdf|html|overview|papers)\/(\d{4}\.\d{4,5}(?:v\d+)?)/);
    return id ? arxiv(id) : null;
  }
  if (host === 'europepmc.org') {
    const pmid = part(/^\/(?:article|abstract)\/med\/(\d+)/i);
    const pmcid = part(/^\/articles?\/(?:pmc\/)?(PMC\d+)/i);
    return pmid ? `https://pubmed.ncbi.nlm.nih.gov/${pmid}/` : pmcid ? `https://pmc.ncbi.nlm.nih.gov/articles/${pmcid}/` : null;
  }
  return null;
}

/** The publisher's own link behind a university library's login or proxy address. */
function withoutProxy(link: URL): URL {
  const target = /(?:^|\.)(?:login|idm|proxy|ezproxy|libproxy)\b/i.test(link.hostname) || /\/login$/i.test(link.pathname)
    ? link.searchParams.get('url') ?? link.searchParams.get('qurl') : null;
  if (target && URL.canParse(target)) return new URL(target);
  // EZproxy writes www.sciencedirect.com as www-sciencedirect-com, and a real hyphen as two.
  const [first, ...rest] = link.hostname.split('.');
  if (rest.length < 2 || !/-(?:com|org|gov|net|edu)$/i.test(first)) return link;
  const host = first.replace(/--/g, '\u0000').replace(/-/g, '.').replace(/\u0000/g, '-');
  if (!URL.canParse(`https://${host}${link.pathname}${link.search}`)) return link;
  return new URL(`https://${host}${link.pathname}${link.search}`);
}

/**
 * Turns what people paste into a link that Archyve can look up: a bare DOI or arXiv ID, a library proxy
 * address, or any publisher's page with a DOI in its address. Nothing is fetched here, and a paper is
 * still only accepted when a registry confirms it. Text that fits none of this is returned unchanged.
 */
export function readPaperLink(input: string): string {
  const text = input.trim().replace(/^<|>$/g, '').replace(/[.,;]+$/, '');
  const id = text.replace(/^arxiv:\s*/i, '');
  if (ARXIV_ID.test(id)) return arxiv(id);
  const afterHost = text.match(/^(?:https?:\/\/)?(?:www\.|dx\.)?doi\.org\/([^?#]+)/i)?.[1];
  let typed = afterHost ?? text.replace(/^doi:?\s*/i, '');
  if (afterHost) try { typed = decodeURIComponent(afterHost); } catch { /* A DOI can hold a bare percent sign. */ }
  const bare = bareDoi(typed);
  if (bare && !/^https?:/i.test(bare)) return doiLink(/\)$/.test(bare) && !bare.includes('(') ? bare.slice(0, -1) : bare);
  const withScheme = /^[\w-]+(?:\.[\w-]+)+\/\S/.test(text) ? `https://${text}` : text;
  if (!/^https?:\/\//i.test(withScheme) || !URL.canParse(withScheme)) return text;

  const link = withoutProxy(new URL(withScheme));
  const host = link.hostname.toLowerCase();
  if (host === 'm.pubmed.ncbi.nlm.nih.gov') link.hostname = 'pubmed.ncbi.nlm.nih.gov';
  const pmid = (host.endsWith('ncbi.nlm.nih.gov') && link.pathname.match(/^\/pmc\/articles\/pmid\/(\d{1,9})\/?$/i)?.[1])
    || (host === 'pubmed.ncbi.nlm.nih.gov' && link.pathname === '/' && link.searchParams.get('term')?.match(/^\s*(\d{4,9})\s*$/)?.[1]);
  if (pmid) return `https://pubmed.ncbi.nlm.nih.gov/${pmid}/`;
  if (/^(?:www\.)?arxiv\.org$/.test(host)) {
    const format = link.pathname.match(/^\/(?:format|html|ps|src|e-print)\/(.+?)\/?$/)?.[1];
    if (format && ARXIV_ID.test(format)) return arxiv(format);
  }
  const springerDoi = host === 'link.springer.com' && /^\/10\.\d{4}/.test(link.pathname);
  if (/^(?:www\.|dx\.)?doi\.org$/.test(host) || springerDoi) {
    const doi = doiInLink(link);
    return doi ? doiLink(doi) : link.href;
  }
  if (OWN_ADAPTER.test(link.hostname)) return link.href === `${withScheme}/` ? withScheme : link.href;
  const known = knownSite(link);
  if (known) return known;
  const doi = doiInLink(link);
  return doi ? doiLink(doi) : link.href;
}
