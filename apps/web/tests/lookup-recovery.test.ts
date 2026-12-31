import assert from 'node:assert/strict';
import test from 'node:test';
import { NextRequest } from 'next/server';

test('keep the publisher record during registry outages without unlocking synthesis', async t => {
  delete process.env.NEXT_PUBLIC_SUPABASE_URL;
  delete process.env.UPSTASH_REDIS_REST_URL;
  const { POST } = await import('../app/api/research/route');
  const url = 'https://arxiv.org/abs/1706.03762';
  let unavailable = false;
  let registryStatus = 503;
  t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL) => {
    if (!unavailable && String(input).includes('export.arxiv.org')) {
      return new Response(`<feed><entry><id>${url}v7</id><title>Attention Is All You Need</title>
        <author><name>Ashish Vaswani</name></author></entry></feed>`);
    }
    return new Response(null, {status: String(input).includes('arxiv.org/abs') ? 503 : registryStatus});
  });
  for ([unavailable, registryStatus] of [[false, 503], [false, 404], [true, 503]] as [boolean, number][]) {
    const response = await POST(new NextRequest('https://archyve.xyz/api/research', {
      method:'POST', body:JSON.stringify({url,source:'arxiv',timestamp:new Date().toISOString()})
    }));
    const last = JSON.parse((await response.text()).trim().split('\n').at(-1)!);
    assert.equal(last.status, unavailable ? 'error' : 'metadata_only');
    if (!unavailable) {
      assert.equal(last.data.paper.title, 'Attention Is All You Need');
      assert.equal(last.data.result, undefined);
      assert.equal(last.data.reason, registryStatus === 404 ? 'not_listed_yet' : 'registries_unavailable');
    }
  }
});
