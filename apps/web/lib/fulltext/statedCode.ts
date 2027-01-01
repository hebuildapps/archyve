import { splitSentences } from '../ai/grounding';
import type { PaperText } from './arxivHtml';

export interface StatedLink {
  name: string;
  url: string;
  type: 'github' | 'dataset' | 'other';
  /** The paper's own sentence that gives the link. */
  sentence: string;
}

const HOSTS: Record<string, StatedLink['type']> = {
  'github.com': 'github', 'gitlab.com': 'other', 'bitbucket.org': 'other', 'codeberg.org': 'other', 'huggingface.co': 'other',
  'zenodo.org': 'dataset', 'osf.io': 'dataset', 'figshare.com': 'dataset', 'datadryad.org': 'dataset', 'kaggle.com': 'dataset',
};
// The authors offering something, as opposed to naming a tool they used.
const OFFERED = /\b(?:available|released|accessible|open-?sourced|hosted|deposited|archived)\b[^.]{0,80}\b(?:at|from|in|on|under|via|through)\b|\b(?:is|are|can be|may be) (?:also )?(?:found|downloaded|accessed) (?:at|from|in|on|here|via)\b|\bwe\s+(?:\w+\s+){0,3}(?:release|open-?source|publish|share|make)\b|\bour\s+(?:\w+\s+){0,3}(?:code(?:base)?|implementation|repository|repo|package|dataset|data|models?|benchmark|toolkit|library|website)\b|\b(?:code|data|dataset|model|project)s?(?:\s+(?:page|repo(?:sitory)?|link|website))?(?:\s+(?:and|&)\s+\w+)?\s*(?:availability|:|at\b)/i;
const AVAILABILITY = /\b(?:code|data|software|materials?|artifacts?)\b.*\bavailab|\bopen science\b|\breproducibility\b/i;
const BORROWED = /(?<!\b(?:code|data|scripts?|software|models?|prompts?)(?: that)? )\bwe (?:use|used|adopt|adopted|follow|followed|employ|employed|build on|adapt|adapted)\b|\b(?:provided by|official (?:implementation|code|repository) (?:of|from|provided|released)|their (?:\w+ )?(?:code|implementation|official|repository|public)|(?:based|built) (?:on|upon) the (?:[\w-]+ ){0,4}(?:code|implementation|repository))\b/i;

const ON_TITLE_PAGE = 'Given on the title page of the paper.';

function tidy(link: string): { url: string; name: string; type: StatedLink['type'] } | null {
  try {
    const url = new URL(link.replace(/[).,;]+$/, ''));
    let host = url.hostname.replace(/^www\./, '');
    if (host === 'doi.org' && /^\/10\.(?:5281|17605|6084|5061)\//.test(url.pathname)) {
      return { url: url.href, name: url.pathname.slice(1), type: 'dataset' };
    }
    if (host.endsWith('.figshare.com')) host = 'figshare.com';
    const type = HOSTS[host];
    const path = url.pathname.replace(/\.git$/, '').split('/').filter(Boolean);
    if (!type || path.length < (host === 'github.com' ? 2 : 1)) return null;
    // A link into a repository still means that repository.
    const name = host === 'github.com' ? path.slice(0, 2).join('/') : `${host}/${path.join('/')}`;
    return { url: host === 'github.com' ? `https://github.com/${name}` : url.href, name, type: host === 'huggingface.co' && path[0] === 'datasets' ? 'dataset' : type };
  } catch {
    return null;
  }
}

// Credit to other authors, unless the sentence is also about the writers' own work.
const CREDITED = /\bet al\b|\boriginal implementation\b/i;
const OWN = /\bour\b.*\bavailable\b|\bwe (?:release|open-?source|publish|share|make|provide)\b/i;

/** Code and data the authors say they provide. A link to someone else's tool is not included. */
export function findStatedCode(paper: PaperText): StatedLink[] {
  const found = new Map<string, StatedLink>();
  for (const link of paper.titleLinks) {
    const target = tidy(link);
    if (target) found.set(target.url.toLowerCase(), { ...target, sentence: ON_TITLE_PAGE });
  }
  for (const [index, { section, text, links, linkSentences }] of paper.passages.entries()) {
    const written = [...text.matchAll(/(?:https?:\/\/)?(?:www\.)?(?:github|gitlab|huggingface|zenodo|osf|figshare|bitbucket|codeberg|datadryad|kaggle|doi)\.(?:com|co|org|io)\/[^\s,;)\]}]+/gi)]
      .map(([link]) => (link.startsWith('http') ? link : `https://${link}`));
    for (const link of [...links, ...written]) {
      const target = tidy(link);
      const known = target && found.get(target.url.toLowerCase());
      if (!target || (known && known.sentence !== ON_TITLE_PAGE)) continue;
      const sentences = splitSentences(text);
      const at = sentences.findIndex((sentence) => sentence.toLowerCase().includes(target.name.toLowerCase()));
      // A footnote often holds only the address, so the sentence before it gives the meaning.
      const own = sentences[at] ?? linkSentences?.[link] ?? (sentences.length === 1 ? text : null);
      // Without the sentence that holds the link, nothing shown would be what the paper says about it.
      if (!own) continue;
      const bare = own.replace(/https?:\/\/\S+/g, '').replace(/[^\p{L}]+/gu, ' ').trim().length < 12;
      const sentence = bare ? [splitSentences(paper.passages[index - 1]?.text ?? '').at(-1), own].filter(Boolean).join(' ') : own;
      if (BORROWED.test(sentence) || (CREDITED.test(sentence) && !OWN.test(sentence)) || !(OFFERED.test(sentence) || AVAILABILITY.test(section))) continue;
      found.set(target.url.toLowerCase(), { ...target, sentence: sentence.slice(0, 400) });
    }
  }
  return [...found.values()].slice(0, 6);
}
