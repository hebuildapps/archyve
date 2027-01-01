import assert from 'node:assert/strict';
import test from 'node:test';
import { getAdapterForUrl } from '../lib/adapters';
import { fetchRelatedPapers } from '../lib/enrichment/related';
import { checkUnpaywallOpenAccess } from '../lib/enrichment/unpaywall';

test('every outside request has a time limit, so one stuck service cannot hold a lookup', async (t) => {
  const without: string[] = [];
  let count = 0;
  t.mock.method(globalThis, 'fetch', async (url: string | URL, init?: RequestInit) => {
    count += 1;
    if (!init?.signal) without.push(String(url));
    throw new DOMException('stuck', 'TimeoutError');
  });
  t.mock.method(console, 'error', () => {});
  t.mock.method(console, 'warn', () => {});
  for (const url of ['https://link.springer.com/article/10.1007/s11263-015-0816-y', 'https://www.jstor.org/stable/1914185',
    'https://ieeexplore.ieee.org/document/7780459', 'https://www.sciencedirect.com/science/article/pii/S0140673620301835', 'https://arxiv.org/abs/1810.04805'])
    await getAdapterForUrl(url)!.fetchMetadata(url).catch(() => null);
  await fetchRelatedPapers('A title', '10.1000/a', []).catch(() => null);
  await checkUnpaywallOpenAccess('10.1000/a');
  assert.ok(count >= 7);
  assert.deepEqual(without, []);
});
