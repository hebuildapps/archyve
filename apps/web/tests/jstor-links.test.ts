import assert from 'node:assert/strict';
import test from 'node:test';
import { JSTORAdapter } from '../lib/adapters/JSTORAdapter';

test('JSTOR link variants resolve to a single HTML record', async (t) => {
  const adapter = new JSTORAdapter();
  const variant = 'https://www.jstor.org/stable/pdf/2570088.pdf';
  const canonical = 'https://www.jstor.org/stable/2570088';
  assert.equal(adapter.supports(variant), true);
  assert.deepEqual(adapter.parseUrl(variant), { publisherId: '2570088', doi: null });
  assert.deepEqual(adapter.parseUrl(variant), adapter.parseUrl(canonical));
  // Library proxy links give the same record, and other look-alike addresses do not.
  const proxied = canonical.replace(new URL(canonical).host, '$&.proxy.example.edu:2048');
  assert.deepEqual(adapter.parseUrl(proxied), adapter.parseUrl(canonical));
  assert.equal(adapter.supports(canonical.replace(new URL(canonical).host, '$&x.example')), false);
  assert.equal(adapter.supports(canonical.replace(new URL(canonical).host, 'example.edu.$&')), false);
  assert.equal(adapter.supports(canonical.replace('https:', 'ftp:')), false);
  for (const stray of [')', ',', '.', '/', '%20', '%E2%80%8B', '&seq=1']) {
    assert.deepEqual(adapter.parseUrl(canonical + stray), adapter.parseUrl(canonical), stray);
  }
  assert.equal(adapter.supports(canonical + '/other'), false);
  assert.equal(adapter.supports('https://www.jstor.org/stable/10.1086/(SICI)1'), false);
  assert.equal(adapter.parseUrl('https://www.jstor.org/stable/pdf/10.2307/j.ctt1bmzmm9.pdf').doi, '10.2307/j.ctt1bmzmm9');

  const requests: string[] = [];
  t.mock.method(globalThis, 'fetch', async (input: string) => {
    requests.push(input);
    return new Response('<meta name="citation_title" content="Fixture title">');
  });
  const paper = await adapter.fetchMetadata(variant);
  assert.equal(paper?.title, 'Fixture title');
  assert.equal(paper?.url, canonical);
  assert.deepEqual(requests, [canonical]);

  requests.length = 0;
  assert.equal((await adapter.fetchMetadata(proxied))?.url, canonical);
  assert.ok(requests.every((url) => !url.includes('example.edu')), 'the proxy itself is never contacted');
});
