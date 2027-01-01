import { arxivIdFromDoi } from '../utils/doi';

interface OpenAccess { available: boolean; sourceName?: string | null; url?: string | null }

/** Every arXiv paper is free to read, also when Unpaywall has no record of it. */
export function openAccessOf<T extends OpenAccess>(paper: { doi?: string | null; url: string }, found: T): T | OpenAccess {
  if (found.available && found.url) return found;
  const id = arxivIdFromDoi(paper.doi) ?? paper.url.match(/^https?:\/\/(?:www\.)?arxiv\.org\/abs\/([\w.\/-]+?)\/?$/i)?.[1];
  return id ? { available: true, sourceName: 'arXiv', url: `https://arxiv.org/abs/${id}` } : found;
}
