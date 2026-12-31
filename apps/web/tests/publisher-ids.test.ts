import assert from 'node:assert/strict';
import test from 'node:test';
import { findDoiByPublisherId } from '../lib/enrichment/publisherIds';

test('a publisher ID only yields a DOI when Crossref names that exact ID', async (t) => {
  let message: unknown = null;
  t.mock.method(globalThis, 'fetch', async () => message ? Response.json({ message }) : new Response(null, { status: 429 }));
  const pii = 'S0893608014002135';
  const work = { DOI: '10.1016/j.neunet.2014.09.003', 'alternative-id': [pii] };

  message = { items: [work] };
  assert.equal(await findDoiByPublisherId('elsevier', pii), work.DOI);
  message = { items: [{ ...work, 'alternative-id': ['S0893608014009999'] }] };
  assert.equal(await findDoiByPublisherId('elsevier', pii), null);
  message = { items: [work, { ...work, DOI: '10.1016/other' }] };
  assert.equal(await findDoiByPublisherId('elsevier', pii), null, 'ambiguous');

  const jstor = (url: string) => ({ DOI: '10.2307/1913832', resource: { primary: { URL: url } } });
  message = jstor('https://www.jstor.org/stable/1913832?origin=crossref');
  assert.equal(await findDoiByPublisherId('jstor', '1913832'), '10.2307/1913832');
  message = jstor('https://academic.oup.com/qje/article-lookup/doi/10.2307/1913832');
  assert.equal(await findDoiByPublisherId('jstor', '1913832'), null, 'another publisher');

  message = null;
  assert.equal(await findDoiByPublisherId('elsevier', pii), null, 'rate limited');
  assert.equal(await findDoiByPublisherId('ieee', '5764505'), null, 'unsupported');
});

test('a rate limit is retried once, and only when the wait is short', async (t) => {
  const pii = 'S0893608014002135';
  const items = [{ DOI: '10.1016/j.neunet.2014.09.003', 'alternative-id': [pii] }];
  let calls = 0;
  let limited = 1;
  let retryAfter = '0';
  t.mock.method(globalThis, 'fetch', async () => ++calls <= limited
    ? new Response(null, { status: 429, headers: { 'retry-after': retryAfter } })
    : Response.json({ message: { items } }));
  assert.equal(await findDoiByPublisherId('elsevier', pii), items[0].DOI);
  assert.equal(calls, 2);
  [calls, limited] = [0, 9];
  assert.equal(await findDoiByPublisherId('elsevier', pii), null);
  assert.equal(calls, 2, 'no retry storm');
  [calls, retryAfter] = [0, '60'];
  assert.equal(await findDoiByPublisherId('elsevier', pii), null);
  assert.equal(calls, 1, 'does not wait a minute');
});
