import assert from 'node:assert/strict';
import { researchLines } from '../lib/utils/researchStream';
import test from 'node:test';

const url = 'https://arxiv.org/abs/1706.03762';
async function read(text: string) {
  const bytes = new TextEncoder().encode(text);
  const stream = new ReadableStream<Uint8Array>({start(c) {
    for (const byte of bytes) c.enqueue(Uint8Array.of(byte));
    c.close();
  }});
  for await (const line of researchLines(stream.getReader())) {
    const event = JSON.parse(line);
    if (event.status === 'checkpoint') return event.data.paper.url;
  }
}
test('split UTF-8, final unterminated event and missing terminal event', async () => {
  const prefix = '{"status":"scraping","message":"μ"}\n';
  assert.equal(await read(prefix + JSON.stringify({status:'checkpoint',data:{paper:{url}}})),url);
  await assert.rejects(read(prefix), /retry/);
  await assert.rejects(read(prefix + '{"status":'), /incomplete/);
});
