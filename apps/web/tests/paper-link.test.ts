import assert from 'node:assert/strict';
import test from 'node:test';
import { PubMedAdapter } from '../lib/adapters/PubMedAdapter';
import { getAdapterForUrl } from '../lib/adapters';
import { doiPattern } from '../lib/db/supabase';
import { readPaperLink } from '../lib/utils/paperLink';

const same = (cases: [string, string][]) => { for (const [input, expected] of cases) assert.equal(readPaperLink(input), expected, input); };

test('a DOI or arXiv ID is enough', () => same([
  ['10.1038/s41598-018-27268-6', 'https://doi.org/10.1038/s41598-018-27268-6'],
  ['doi:10.1177/00220345790580050301', 'https://doi.org/10.1177/00220345790580050301'],
  ['doi.org/10.1093/nar/gkaa1100.', 'https://doi.org/10.1093/nar/gkaa1100'],
  ['https://www.doi.org/10.1126/sciimmunol.abj5761', 'https://doi.org/10.1126/sciimmunol.abj5761'],
  ['https://doi.org/10.1021/jp050459l?utm_source=researchgate.net', 'https://doi.org/10.1021/jp050459l'],
  ['arXiv:1706.03762', 'https://arxiv.org/abs/1706.03762'],
  ['https://arxiv.org/format/1706.03762', 'https://arxiv.org/abs/1706.03762'],
]));

test('the DOI is read from a publisher link, without what the site adds', () => same([
  ['https://www.science.org/doi/10.1126/sciimmunol.abj5761', 'https://doi.org/10.1126/sciimmunol.abj5761'],
  ['https://www.tandfonline.com/doi/full/10.1626/pps.12.453', 'https://doi.org/10.1626/pps.12.453'],
  ['https://dl.acm.org/doi/pdf/10.1145/800195.805911', 'https://doi.org/10.1145/800195.805911'],
  ['https://www.frontiersin.org/articles/10.3389/frai.2026.1899576/full', 'https://doi.org/10.3389/frai.2026.1899576'],
  ['https://journals.plos.org/plosone/article?id=10.1371/journal.pone.0115722', 'https://doi.org/10.1371/journal.pone.0115722'],
  ['https://www.biorxiv.org/content/10.1101/2024.10.18.619098v1.full.pdf', 'https://doi.org/10.1101/2024.10.18.619098'],
  ['https://www.nature.com/articles/s41598-018-27268-6.pdf', 'https://doi.org/10.1038/s41598-018-27268-6'],
  ['https://pubs.rsc.org/en/content/articlelanding/2020/qm/d0qm00824a', 'https://doi.org/10.1039/d0qm00824a'],
]));

test('library proxies lead to the publisher, and never to the library', () => same([
  ['https://www-sciencedirect-com.proxy.library.cornell.edu/science/article/pii/S0167844220301531', 'https://www.sciencedirect.com/science/article/pii/S0167844220301531'],
  ['https://proxy.library.cornell.edu/login?url=https://www.sciencedirect.com/science/article/pii/S0167844220301531', 'https://www.sciencedirect.com/science/article/pii/S0167844220301531'],
  ['https://doi-org.proxy.library.cornell.edu/10.1021/jp501636r', 'https://doi.org/10.1021/jp501636r'],
]));

test('links that already worked are left alone', () => {
  for (const url of ['https://arxiv.org/abs/1706.03762', 'https://ieeexplore.ieee.org/document/10167671', 'https://www.jstor.org/stable/41582243',
    'https://link.springer.com/article/10.1007/s11263-015-0816-y', 'https://pmc.ncbi.nlm.nih.gov/articles/PMC7095448/']) assert.equal(readPaperLink(url), url);
});

test('numbers of journals and searches are not read as papers', () => {
  const pubmed = new PubMedAdapter();
  for (const url of ['https://www.ncbi.nlm.nih.gov/pmc/journals/2/', 'https://pmc.ncbi.nlm.nih.gov/issues/346939/', 'https://pubmed.ncbi.nlm.nih.gov/?term=crispr+2020'])
    assert.equal(pubmed.parseUrl(readPaperLink(url)).publisherId, null, url);
  same([
    ['https://www.ncbi.nlm.nih.gov/pmc/articles/pmid/29404013/', 'https://pubmed.ncbi.nlm.nih.gov/29404013/'],
    ['https://pubmed.ncbi.nlm.nih.gov/?term=29404013', 'https://pubmed.ncbi.nlm.nih.gov/29404013/'],
  ]);
  assert.equal(pubmed.parseUrl('https://pubmed.ncbi.nlm.nih.gov/29404013/').publisherId, '29404013');
});

test('text and unsafe links do not become a lookup', () => {
  for (const text of ['attention is all you need', 'javascript:alert(1)//10.1000/a', 'https://example.com/paper', 'http://127.0.0.1/admin', 'https://arxiv.org/'])
    assert.ok(!getAdapterForUrl(readPaperLink(text)) || text === 'https://arxiv.org/', text);
  const started = performance.now();
  for (const text of [`https://x.test/${'10.1234/'.repeat(5000)}`, '.'.repeat(50_000), `https://${'a-'.repeat(20_000)}com.b.c/`]) readPaperLink(text);
  assert.ok(performance.now() - started < 500);
});

test('one paper has one address, whatever letter case its DOI was typed in', () => same([
  ['https://doi.org/10.48550/arXiv.1706.03762', 'https://arxiv.org/abs/1706.03762'],
  ['10.48550/ARXIV.1706.03762', 'https://arxiv.org/abs/1706.03762'],
  ['https://elifesciences.org/articles/12345', 'https://doi.org/10.7554/elife.12345'],
  ['10.7554/eLife.12345', 'https://doi.org/10.7554/elife.12345'],
]));

test('a saved DOI is matched in any letter case, and its signs are not wildcards', () => {
  assert.equal(doiPattern('10.1007/978-3_16%2'), '10.1007/978-3\\_16\\%2');
});

test('a paper saved under another link is updated, not added twice', async (t) => {
  Object.assign(process.env, { NEXT_PUBLIC_SUPABASE_URL: 'http://db.test', SUPABASE_SERVICE_ROLE_KEY: 'server-secret' });
  let saved: { url?: string } = {};
  t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = decodeURIComponent(String(input));
    if (url.includes('/papers') && init?.method === 'POST') saved = JSON.parse(String(init.body));
    if (url.includes('/papers') && init?.method !== 'POST') return Response.json(url.includes('doi=ilike.10.1016/s0140') ? { url: 'https://www.sciencedirect.com/old' } : []);
    return Response.json({ id: 'row' });
  });
  // The client is made when the module loads, so load a second copy that sees the settings above.
  const { storePaperResult } = await import('../lib/db/supabase?again' as string);
  const paper = { title: 'T', authors: [], doi: '10.1016/s0140-6736(97)11096-0', publisher: 'P', url: 'https://doi.org/10.1016/s0140-6736(97)11096-0', confidenceScore: 1 };
  await storePaperResult(paper, { readRecommendation: {} });
  assert.equal(saved.url, 'https://www.sciencedirect.com/old');
});
