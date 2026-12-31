import assert from 'node:assert/strict';
import test from 'node:test';
import { IEEEAdapter } from '../lib/adapters/IEEEAdapter';

test('IEEE link variants resolve to a single HTML record', async (t) => {
  const adapter = new IEEEAdapter();
  const variant = 'https://ieeexplore.ieee.org/stamp/stamp.jsp?tp=&arnumber=5764505';
  const canonical = 'https://ieeexplore.ieee.org/document/5764505';
  assert.equal(adapter.supports(variant), true);
  assert.deepEqual(adapter.parseUrl(variant), { publisherId: '5764505', doi: null });
  assert.deepEqual(adapter.parseUrl(variant), adapter.parseUrl(canonical));
  assert.equal(adapter.supports(canonical.replace(new URL(canonical).host, '$&.invalid')), false);
  assert.equal(adapter.supports(canonical.replace('https:', 'ftp:')), false);
  for (const link of [
    canonical + '/authors#authors',
    canonical + '/references',
    'https://ieeexplore.ieee.org/abstract/document/5764505/figures',
    'https://ieeexplore.ieee.org/xpl/articleDetails.jsp?arnumber=5764505',
    canonical + ')', canonical + ',', canonical + '.', canonical + '%20', canonical + '%E2%80%8B', canonical + '&tag=1', variant + ')',
  ]) assert.deepEqual(adapter.parseUrl(link), adapter.parseUrl(canonical), link);
  assert.equal(adapter.supports(canonical + 'abc'), false);
  assert.equal(adapter.supports('https://ieeexplore.ieee.org/xpl/conhome.jsp?arnumber=5764505'), false);
  assert.equal(adapter.parseUrl('https://ieeexplore.ieee.org/abstract/document/5764505').publisherId, '5764505');
  assert.equal(adapter.supports(variant + '&arnumber=1'), false);

  const requests: string[] = [];
  t.mock.method(globalThis, 'fetch', async (input: string) => {
    requests.push(input);
    if (input.includes('/rest/document/') || input.includes('api.brightdata.com')) {
      return new Response('', { status: 503 });
    }
    return new Response('<meta name="citation_title" content="Fixture title">');
  });
  const paper = await adapter.fetchMetadata(variant);
  assert.equal(paper?.title, 'Fixture title');
  assert.equal(paper?.url, canonical);
  assert.equal(requests[0], 'https://ieeexplore.ieee.org/rest/document/5764505/abstract');
  assert.equal(requests.at(-1), canonical);
  assert.ok(requests.every(url => !url.includes('/stamp/')));
});
