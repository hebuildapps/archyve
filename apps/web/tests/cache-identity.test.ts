import assert from 'node:assert/strict';
import { getCacheKey } from '../lib/cache/redis';
import { getAdapterForUrl } from '../lib/adapters';

function key(url: string) {
  const adapter = getAdapterForUrl(url)!;
  return getCacheKey(adapter.parseUrl(url).publisherId!, adapter.name);
}
const ieee = key('https://ieeexplore.ieee.org/document/5764505');
assert.notEqual(ieee, key('https://pubmed.ncbi.nlm.nih.gov/5764505/'));
assert.equal(ieee, getCacheKey('5764505', 'ieee'));
const doi = '10.1109/TMTT.2011.2140123';
assert.equal(getCacheKey(doi, 'doi'), getCacheKey(doi.toLowerCase(), 'doi'));
assert.notEqual(getCacheKey(doi, 'doi'), getCacheKey(doi.replace('TMTT.', 'TMTT_'), 'doi'));

assert.equal(getCacheKey('doi:10.1016/J.CELL.2021', 'doi'), getCacheKey('10.1016/j.cell.2021', 'doi'));
