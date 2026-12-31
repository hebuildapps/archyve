import assert from 'node:assert/strict';
import test from 'node:test';
import { NextRequest } from 'next/server';
import { trackOutcome } from '../lib/observability/outcomes';

const attempt = '3f0a1b2c-1111-4222-8333-444455556666';

test('each stage records one outcome, without the link', async (t) => {
  const lines: string[] = [];
  t.mock.method(console, 'log', (...parts: string[]) => { lines.push(parts.join(' ')); });
  const request = new Request('https://archyve.xyz/api/research?secret=1', { headers: { 'x-attempt-id': attempt } });

  const lookup = trackOutcome(request, 'lookup', 'arxiv');
  lookup.update('cache');
  lookup.update('metadata_only', { reason: 'not_listed_yet' });
  lookup.update('error');
  lookup.abandoned();
  const generate = trackOutcome(request, 'generate', 'arxiv');
  generate.abandoned();
  const cached = trackOutcome(new Request('https://archyve.xyz', { headers: { 'x-attempt-id': 'not-a-uuid' } }), 'lookup', 'ieee');
  cached.update('completed');
  await new Promise((resolve) => setTimeout(resolve, 10));

  const rows = lines.map((line) => JSON.parse(line.replace('[OUTCOME] ', '')));
  assert.deepEqual(rows.map((row) => [row.stage, row.outcome, row.reason]), [
    ['lookup', 'metadata_only', 'not_listed_yet'], ['generate', 'abandoned', null], ['lookup', 'cache_hit', null],
  ]);
  assert.equal(rows[0].attempt_id, attempt);
  assert.match(rows[2].attempt_id, /^[0-9a-f-]{36}$/);
  assert.doesNotMatch(lines.join(), /secret|archyve\.xyz/);
});

test('requests refused before the stream starts are counted too', async (t) => {
  const lines: string[] = [];
  t.mock.method(console, 'log', (...parts: string[]) => { lines.push(parts.join(' ')); });
  const { POST } = await import('../app/api/research/route');
  const post = (body: object) => POST(new NextRequest('https://archyve.xyz/api/research', { method: 'POST', body: JSON.stringify(body) }));
  assert.equal((await post({ url: 'https://example.com/paper', source: 'unknown', trigger: 'search_bar', timestamp: new Date().toISOString() })).status, 404);
  assert.equal((await post({})).status, 400);
  await new Promise((resolve) => setTimeout(resolve, 10));
  const reasons = lines.filter((line) => line.startsWith('[OUTCOME]')).map((line) => JSON.parse(line.slice(10)).reason);
  assert.deepEqual(reasons, ['unsupported_link', 'invalid_request']);
});
