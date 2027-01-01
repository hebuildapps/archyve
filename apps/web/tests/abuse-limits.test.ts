import assert from 'node:assert/strict';
import test from 'node:test';
import { NextRequest } from 'next/server';
import nextConfig from '../next.config';
import { openAlexUrl } from '../lib/enrichment/openAlexUrl';

for (const name of ['UPSTASH_REDIS_REST_URL', 'UPSTASH_REDIS_REST_TOKEN']) delete process.env[name];

test('limits still count when Redis is missing', async () => {
  const { isWithinRateLimit } = await import('../lib/cache/redis');
  const answers = [];
  for (let i = 0; i < 4; i++) answers.push(await isWithinRateLimit('a', 3, 3600));
  assert.deepEqual(answers, [true, true, true, false]);
  assert.equal(await isWithinRateLimit('b', 3, 3600), true, 'another visitor is not affected');
});

test('one address cannot start endless lookups of new papers', async (t) => {
  for (const level of ['log', 'warn', 'error'] as const) t.mock.method(console, level, () => {});
  let outside = 0;
  t.mock.method(globalThis, 'fetch', async () => { outside += 1; return new Response(null, { status: 404 }); });
  const { POST } = await import('../app/api/research/route');
  const open = async (address: string) => {
    const before = outside;
    const response = await POST(new NextRequest('https://archyve.test/api/research', {
      method: 'POST', headers: { 'x-forwarded-for': address },
      body: JSON.stringify({ url: 'https://doi.org/10.1234/x', source: 'unknown', trigger: 'search_bar', timestamp: new Date().toISOString() }),
    }));
    return { text: await response.text(), asked: outside > before };
  };
  for (let i = 0; i < 120; i++) await open('192.0.2.1');
  const refused = await open('192.0.2.1');
  assert.match(refused.text, /Too many new papers/);
  assert.equal(refused.asked, false, 'a refused lookup asks no outside service');
  assert.equal((await open('192.0.2.2')).asked, true);
});

test('paid lookups stop at the daily cap', async (t) => {
  Object.assign(process.env, { BRIGHT_DATA_API_TOKEN: 'x', BRIGHT_DATA_COLLECTOR_ID: 'y' });
  let paid = 0;
  t.mock.method(globalThis, 'fetch', async () => { paid += 1; return Response.json([]); });
  const { scrapeWithBrightData } = await import('../lib/adapters/brightdata');
  for (let i = 0; i < 205; i++) await scrapeWithBrightData('https://ieeexplore.ieee.org/document/1').catch(() => null);
  assert.equal(paid, 200);
});

test('the OpenAlex key is added only when it is set', () => {
  delete process.env.OPENALEX_API_KEY;
  assert.equal(openAlexUrl('https://api.openalex.org/works?a=1'), 'https://api.openalex.org/works?a=1');
  process.env.OPENALEX_API_KEY = 'k 1';
  assert.equal(openAlexUrl('https://api.openalex.org/works?a=1'), 'https://api.openalex.org/works?a=1&api_key=k%201');
  assert.equal(openAlexUrl('https://api.openalex.org/works/W1'), 'https://api.openalex.org/works/W1?api_key=k%201');
  delete process.env.OPENALEX_API_KEY;
});

test('every page is sent with the browser protections', async () => {
  const [{ source, headers }] = await nextConfig.headers!();
  assert.equal(source, '/:path*');
  assert.ok(headers.some(({ key, value }) => key === 'Content-Security-Policy' && value.includes("frame-ancestors 'none'")));
});
