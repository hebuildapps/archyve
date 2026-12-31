import assert from 'node:assert/strict';
import test from 'node:test';
import { ElsevierAdapter } from '../lib/adapters/ElsevierAdapter';

test('Elsevier link variants resolve to a single HTML record', async (t) => {
  const adapter = new ElsevierAdapter();
  const variant = 'https://www.sciencedirect.com/science/article/abs/pii/S000437022200055X?via=ihub';
  const canonical = 'https://www.sciencedirect.com/science/article/pii/S000437022200055X';
  assert.equal(adapter.supports(variant), true);
  assert.deepEqual(adapter.parseUrl(variant), { publisherId: 'S000437022200055X', doi: null });
  assert.deepEqual(adapter.parseUrl(variant), adapter.parseUrl(canonical));
  // Library proxy links give the same record, and other look-alike addresses do not.
  const proxied = canonical.replace(new URL(canonical).host, '$&.proxy.example.edu:2048');
  assert.deepEqual(adapter.parseUrl(proxied), adapter.parseUrl(canonical));
  assert.equal(adapter.supports(canonical.replace(new URL(canonical).host, '$&x.example')), false);
  assert.equal(adapter.supports(canonical.replace(new URL(canonical).host, 'example.edu.$&')), false);
  assert.equal(adapter.supports(canonical.replace('https:', 'ftp:')), false);
  for (const link of [
    canonical + '/pdfft?md5=abc&pid=1-s2.0-S000437022200055X-main.pdf',
    canonical.replace('/pii/', '/am/pii/'),
    'https://linkinghub.elsevier.com/retrieve/pii/S000437022200055X',
    canonical + ')', canonical + ',', canonical + '.', canonical + '&via=ihub',
  ]) assert.deepEqual(adapter.parseUrl(link), adapter.parseUrl(canonical), link);
  assert.equal(adapter.supports('https://www.sciencedirect.com/science/article/pii/short'), false);
  assert.equal(adapter.supports('https://www.sciencedirect.com/journal/artificial-intelligence'), false);
  assert.equal(adapter.parseUrl(variant.replace('/abs/', '/pdf/')).publisherId, 'S000437022200055X');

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
