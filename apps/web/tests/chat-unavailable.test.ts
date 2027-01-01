import assert from 'node:assert/strict';
import test from 'node:test';
import { buildAssistantSystemPrompt } from '../lib/ai/assistant';
import { chatUnavailable } from '../lib/ai/chatUnavailable';
import { ProviderError, toProviderError } from '../lib/ai/providerError';
import { POST } from '../app/api/assistant/chat/route';

const dossier = {
  paper: { title: 'Graph Attention Networks', authors: ['Petar Veličković'] },
  result: { summary: 'S', implementations: [{ name: 'PetarV-/GAT', url: 'https://github.com/PetarV-/GAT' }] },
};
const ask = async (body: object) => (await POST(new Request('http://x/api/assistant/chat', { method: 'POST', body: JSON.stringify({ dossier, provider: 'groq', ...body }) }) as never)).text();
const questions = [
  [{ role: 'user', content: 'What are the key contributions?' }],
  [{ role: 'user', content: 'Explain', quotedContext: 'We use masked attention.' }],
  [{ role: 'user', content: 'What does it show?', image: { url: 'data:image/png;base64,AA' } }],
  [{ role: 'user', content: 'a' }, { role: 'assistant', content: 'b' }, { role: 'user', content: 'And then?' }],
];

test('without a key the chat only asks for one', async () => {
  delete process.env.GROQ_API_KEY;
  for (const messages of questions) assert.equal(await ask({ messages }), 'Add an AI key in [Settings](/settings) to ask questions about this paper.');
});

test('a failed call gives the reason and nothing about the paper', async (t) => {
  t.mock.method(console, 'error', () => {});
  t.mock.method(globalThis, 'fetch', async () => new Response('{"error":{"code":"invalid_api_key","message":"secret detail"}}', { status: 401 }));
  for (const messages of questions) {
    assert.equal(await ask({ messages, apiKey: 'k' }), 'Your AI provider rejected the API key. Check or replace it in [Settings](/settings).');
  }
});

test('an answer from the model is passed on unchanged', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response('data: {"choices":[{"delta":{"content":"Masked attention"}}]}\n\ndata: [DONE]\n\n'));
  assert.equal(await ask({ messages: questions[0], apiKey: 'k' }), 'Masked attention');
});

test('unknown failures are not described as an assessment', () => {
  assert.equal(chatUnavailable(toProviderError(new Error('x'))), 'Your AI provider did not answer this question. Please try again.');
  assert.match(chatUnavailable(new ProviderError('quota', 30)), /usage limit\. Try again in 30 seconds/);
});

test('the model is told about code links that exist, and about the limits of what it has', () => {
  const prompt = buildAssistantSystemPrompt(dossier as never);
  assert.match(prompt, /\[PetarV-\/GAT\]\(https:\/\/github\.com\/PetarV-\/GAT\)/);
  assert.ok(!prompt.includes('undefined'));
  assert.match(prompt, /not the full paper/);
});

test('an empty answer is reported, not shown as a blank message', async (t) => {
  const reply = 'Your AI provider did not answer this question. Please try again.';
  t.mock.method(globalThis, 'fetch', async () => new Response('data: {"candidates":[{"finishReason":"SAFETY"}]}\n\n'));
  assert.equal(await ask({ messages: questions[0], apiKey: 'k', provider: 'gemini' }), reply);
  t.mock.method(globalThis, 'fetch', async () => new Response('data: {"error":{"message":"x"}}\n\ndata: [DONE]\n\n'));
  assert.equal(await ask({ messages: questions[0], apiKey: 'k' }), reply);
});

test('a key of the site is never used for a visitor', async (t) => {
  process.env.GROQ_API_KEY = 'site-key';
  const call = t.mock.method(globalThis, 'fetch', async () => new Response(''));
  assert.match(await ask({ messages: questions[0] }), /Add an AI key/);
  assert.equal(call.mock.callCount(), 0);
  delete process.env.GROQ_API_KEY;
});

test('the server fetches only images uploaded through the site', async (t) => {
  Object.assign(process.env, { S3_ACCESS_KEY_ID: 'a', S3_SECRET_ACCESS_KEY: 'b', S3_BUCKET_NAME: 'c', S3_PUBLIC_URL: 'https://img.example.org' });
  const fetched: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    fetched.push(String(url));
    return String(url).includes('googleapis') ? new Response('data: {"candidates":[{"content":{"parts":[{"text":"ok"}]}}]}\n\n') : new Response('x');
  });
  for (const url of ['http://169.254.169.254/latest/meta-data', 'https://img.example.org.evil.test/archyve-assistant/1.png',
    'https://img.example.org/archyve-assistant/../private/1.png', 'https://img.example.org/archyve-assistant/1.png']) {
    await ask({ messages: [{ role: 'user', content: 'a', image: { url, name: 'a.png' } }], apiKey: 'k', provider: 'gemini' });
  }
  assert.deepEqual(fetched.filter((url) => !url.includes('googleapis')), ['https://img.example.org/archyve-assistant/1.png']);
  for (const name of ['S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY', 'S3_BUCKET_NAME', 'S3_PUBLIC_URL']) delete process.env[name];
});
