import assert from 'node:assert/strict';
import test from 'node:test';
import { SpringerAdapter } from '../lib/adapters/SpringerAdapter';

test('Springer link variants resolve to a single HTML record', async (t) => {
  const adapter = new SpringerAdapter();
  const variant = 'https://link.springer.com/content/pdf/10.1007%2Fs10462-023-10444-6.pdf';
  const canonical = 'https://link.springer.com/article/10.1007/s10462-023-10444-6';
  assert.equal(adapter.supports(variant), true);
  assert.deepEqual(adapter.parseUrl(variant), { publisherId: '10.1007_s10462-023-10444-6', doi: '10.1007/s10462-023-10444-6' });
  assert.deepEqual(adapter.parseUrl(variant), adapter.parseUrl(canonical));
  // Library proxy links give the same record, and other look-alike addresses do not.
  const proxied = canonical.replace(new URL(canonical).host, '$&.proxy.example.edu:2048');
  assert.deepEqual(adapter.parseUrl(proxied), adapter.parseUrl(canonical));
  assert.equal(adapter.supports(canonical.replace(new URL(canonical).host, '$&x.example')), false);
  assert.equal(adapter.supports(canonical.replace(new URL(canonical).host, 'example.edu.$&')), false);
  assert.equal(adapter.supports(canonical.replace('https:', 'ftp:')), false);
  for (const view of ['/figures/1', '/tables/2', '/metrics', '/fulltext.html']) {
    assert.deepEqual(adapter.parseUrl(canonical + view), adapter.parseUrl(canonical), view);
  }
  // Some journals use a second slash inside the DOI.
  const epjc = { publisherId: '10.1140_epjc_s10052-021-09223-y', doi: '10.1140/epjc/s10052-021-09223-y' };
  assert.deepEqual(adapter.parseUrl('https://link.springer.com/article/10.1140/epjc/s10052-021-09223-y'), epjc);
  assert.deepEqual(adapter.parseUrl('https://link.springer.com/content/pdf/10.1140/epjc/s10052-021-09223-y.pdf'), epjc);
  assert.equal(adapter.supports('https://link.springer.com/article/10.1007//x'), false);
  assert.equal(adapter.supports('https://link.springer.com/journal/10462'), false);
  assert.equal(adapter.parseUrl(canonical.replace('1007/', '1007%2F') + '/').doi, '10.1007/s10462-023-10444-6');
  assert.equal(adapter.supports(canonical + '%ZZ'), false);

  const started = performance.now();
  assert.equal(adapter.supports('https://link.springer.com/article/' + '/figures'.repeat(64_000) + '%0A'), false);
  assert.ok(performance.now() - started < 1000, 'a very long link must not block the server');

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
