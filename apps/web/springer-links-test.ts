import assert from 'node:assert/strict';
import test from 'node:test';
import { SpringerAdapter } from './lib/adapters/SpringerAdapter';

test('Springer link variants resolve to a single HTML record', async (t) => {
  const adapter = new SpringerAdapter();
  const variant = 'https://link.springer.com/content/pdf/10.1007%2Fs10462-023-10444-6.pdf';
  const canonical = 'https://link.springer.com/article/10.1007/s10462-023-10444-6';
  assert.equal(adapter.supports(variant), true);
  assert.deepEqual(adapter.parseUrl(variant), { publisherId: '10.1007_s10462-023-10444-6', doi: '10.1007/s10462-023-10444-6' });
  assert.deepEqual(adapter.parseUrl(variant), adapter.parseUrl(canonical));
  assert.equal(adapter.supports(canonical.replace(new URL(canonical).host, '$&.invalid')), false);
  assert.equal(adapter.supports(canonical.replace('https:', 'ftp:')), false);
  assert.equal(adapter.supports(canonical + '/other'), false);
  assert.equal(adapter.parseUrl(canonical.replace('1007/', '1007%2F') + '/').doi, '10.1007/s10462-023-10444-6');
  assert.equal(adapter.supports(canonical + '%ZZ'), false);

  const requests: string[] = [];
  t.mock.method(globalThis, 'fetch', async (input: string) => {
    requests.push(input);
    return new Response('<meta name="citation_title" content="Fixture title">');
  });
  const paper = await adapter.fetchMetadata(variant);
  assert.equal(paper?.title, 'Fixture title');
  assert.equal(paper?.url, canonical);
  assert.deepEqual(requests, [canonical]);
});
