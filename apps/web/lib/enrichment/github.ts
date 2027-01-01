import type { ResearchResult } from '@archyve/shared';
import { fetchArxivText } from '../fulltext/arxivHtml';
import { findStatedCode } from '../fulltext/statedCode';
import { ENRICHMENT_CACHE } from './fetchCache';

export type Implementation = ResearchResult['implementations'][number];

const ARXIV_DOI = /^10\.48550\/arxiv\.(.+)$/i;
const ARXIV_URL = /arxiv\.org\/(?:abs|pdf|html)\/([^?#]+?)(?:v\d+)?(?:\.pdf)?$/i;

export function arxivIdOf(paper: { doi?: string | null; url: string }): string | null {
  return paper.doi?.match(ARXIV_DOI)?.[1].replace(/v\d+$/, '') ?? paper.url.match(ARXIV_URL)?.[1] ?? null;
}

// Words that say what a paper is about too loosely to tie a repository name to it.
const GENERIC = new Set(['deep', 'learning', 'machine', 'neural', 'network', 'networks', 'model', 'models', 'language', 'large', 'data', 'analysis',
  'using', 'with', 'from', 'based', 'method', 'methods', 'system', 'systems', 'theory', 'study', 'research', 'paper', 'science', 'nature', 'towards',
  'image', 'images', 'recognition', 'training', 'prediction', 'review', 'survey', 'approach', 'framework', 'code', 'python', 'open']);

/**
 * Repositories whose README gives this paper's identifier and whose name shares a distinctive word
 * with the title. A title search alone returned unrelated projects for short titles.
 */
async function searchByIdentifier(identifier: string, title: string): Promise<Implementation[]> {
  const words = title.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu)?.filter((word) => !GENERIC.has(word)) ?? [];
  if (words.length === 0) return [];
  const query = encodeURIComponent(`"${identifier.replace(/["\\]/g, '')}" in:readme`);
  const response = await fetch(`https://api.github.com/search/repositories?q=${query}&sort=stars&per_page=10`, {
    ...ENRICHMENT_CACHE,
    signal: AbortSignal.timeout(8_000),
    headers: {
      'User-Agent': 'ArchyveResearchAgent/2.0 (mailto:archyveai@gmail.com)',
      // Without a token GitHub allows 10 searches a minute for the whole site. With one, 30.
      ...(process.env.GITHUB_TOKEN ? { Authorization: `Bearer ${process.env.GITHUB_TOKEN.trim()}` } : {}),
    },
  });
  if (!response.ok) throw new Error(`GitHub search answered ${response.status}`);
  const items: { full_name?: string; html_url?: string; stargazers_count?: number }[] = (await response.json()).items ?? [];
  return items.flatMap(({ full_name: name, html_url: url, stargazers_count: stars }) => {
    const repository = name?.split('/')[1]?.toLowerCase();
    if (!name || !repository || !url?.startsWith('https://github.com/') || !words.some((word) => repository.includes(word))) return [];
    return [{ name, url, type: 'github' as const, stars: stars ?? null, evidence: `Its README gives this paper's identifier, ${identifier}. It may not be by the authors.` }];
  }).slice(0, 2);
}

/**
 * Code and data for a paper, each with the reason it is shown. Links the paper itself gives come first and are enough.
 * Throws when the search did not answer, which is not the same as finding nothing.
 */
export async function findImplementations(paper: { title: string; doi?: string | null; url: string }): Promise<Implementation[]> {
  const arxivId = arxivIdOf(paper);
  const text = arxivId ? await fetchArxivText(arxivId) : null;
  const stated = text ? findStatedCode(text).map(({ name, url, type, sentence }) => ({ name, url, type, evidence: sentence })) : [];
  if (stated.length > 0) return stated;
  const identifier = arxivId ?? paper.doi;
  return identifier ? searchByIdentifier(identifier, paper.title) : [];
}
