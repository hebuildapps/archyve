import assert from 'node:assert/strict';
import test from 'node:test';
import { NextRequest } from 'next/server';
import { safeReturnPath } from '../lib/security/returnPath';

Object.assign(process.env, {
  NEXT_PUBLIC_SUPABASE_URL: 'http://db.test', NEXT_PUBLIC_SUPABASE_ANON_KEY: 'public', SUPABASE_SERVICE_ROLE_KEY: 'server-secret',
});

const paper = {
  title: 'A careful trial of drug X', authors: ['Ada Lovelace'], doi: '10.1234/x', publisher: 'IEEE', publicationYear: 2024,
  venue: 'Journal', url: 'https://arxiv.org/abs/1706.03762', abstract: 'Drug X lowered pain in 40 patients after two weeks.',
  publisherId: '1706.03762', confidenceScore: 0.95,
};
const answer = {
  summary: 'The abstract reports a trial of drug X.', keyContributions: ['Drug X lowered pain in patients.'], contributionEvidence: ['Drug X lowered pain in 40 patients after two weeks.'],
  readRecommendation: { score: 3, explanation: 'Relevant to pain research.', relevanceTopics: ['Pain'], difficulty: 'intermediate', estimatedReadingTime: '20 min' },
  researchContext: 'Pain research.', relatedConcepts: ['Pain'],
};

test('only a paper record this site signed is saved for other readers', async (t) => {
  for (const level of ['log', 'warn', 'error'] as const) t.mock.method(console, level, () => {});
  let saved: { abstract?: string }[] = [];
  let stored: object[] = [];
  t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes('/auth/v1/user')) return Response.json({ id: 'user', aud: 'authenticated' });
    if (url.startsWith('http://db.test')) {
      if (init?.method === 'POST' && /rest\/v1\/papers/.test(url)) saved.push(JSON.parse(String(init.body)));
      return Response.json(init?.method === 'POST' || init?.method === 'PATCH' ? { id: 'row' } : /rest\/v1\/papers/.test(url) && stored.length ? stored[0] : []);
    }
    if (url.includes('api.crossref.org/works/10.1234')) {
      return Response.json({ message: { DOI: paper.doi, title: [paper.title], author: [{ given: 'Ada', family: 'Lovelace' }], issued: { 'date-parts': [[2024]] } } });
    }
    if (url.includes('api.groq.com')) return Response.json({ choices: [{ message: { content: JSON.stringify(answer) } }] });
    return new Response(null, { status: 404 });
  });
  const { signPaper } = await import('../lib/security/paperSignature');
  const { POST } = await import('../app/api/research/generate/route');
  const generate = async (body: object) => {
    saved = [];
    const response = await POST(new NextRequest('https://archyve.test/api/research/generate', {
      method: 'POST', headers: { Authorization: 'Bearer token', 'x-ai-key': 'k', 'x-ai-provider': 'groq' }, body: JSON.stringify({ paper: body }),
    }));
    return JSON.parse((await response.text()).trim().split('\n').at(-1)!);
  };

  const signed = signPaper(paper);
  assert.equal((await generate(JSON.parse(JSON.stringify(signed)))).status, 'completed');
  assert.equal(saved.length, 1, 'the untouched record is saved');

  const forged = { ...signed, abstract: 'The authors admit that the drug X data in 40 patients were fabricated after two weeks.' };
  for (const attempt of [forged, { ...paper }, { ...paper, signature: 'AAAA' }, { ...signed, url: 'https://arxiv.org/abs/1810.04805' }]) {
    assert.equal((await generate(attempt)).status, 'completed', 'the reader still gets an answer');
    assert.equal(saved.length, 0, 'a changed or unsigned record is never saved');
  }

  stored = [{
    ...paper, publication_year: 2024, publisher_id: paper.publisherId, confidence_score: 0.95,
    research_results: {
      summary: answer.summary, key_contributions: answer.keyContributions, read_recommendation: answer.readRecommendation, open_access: { available: false },
      research_context: '', related_concepts: [], related_papers: [], implementations: [], sources: [],
    },
  }];
  assert.equal((await generate(JSON.parse(JSON.stringify(signed)))).data.persistenceStatus, 'success');
  assert.equal(saved.length, 0, 'an assessment that is already saved is not replaced');
  assert.doesNotThrow(() => signPaper({ ...paper, authors: [null] } as never), 'an odd field from a publisher does not end the lookup');
});

test('a signature ends after a day and its date cannot be changed', async (t) => {
  const { isSignedPaper, signPaper } = await import('../lib/security/paperSignature');
  const { signature } = signPaper(paper);
  assert.equal(isSignedPaper(paper, signature), true);
  const later = `${Number(signature!.slice(0, 13)) + 9e9}${signature!.slice(13)}`;
  assert.equal(isSignedPaper(paper, later), false);
  const now = Date.now();
  t.mock.method(Date, 'now', () => now + 25 * 3600_000);
  assert.equal(isSignedPaper(paper, signature), false);
});

test('an image is stored only for a signed-in reader', async () => {
  const { POST } = await import('../app/api/assistant/upload/route');
  const form = new FormData();
  form.append('file', new File(['x'], 'a.png', { type: 'image/png' }));
  assert.equal((await POST(new NextRequest('https://archyve.test/api/assistant/upload', { method: 'POST', body: form }))).status, 401);
});

test('return links stay on this site', () => {
  assert.equal(safeReturnPath('/https%3A%2F%2Farxiv.org%2Fabs%2F1706.03762'), '/https://arxiv.org/abs/1706.03762');
  assert.equal(safeReturnPath('/10.1000/a%b?trigger=x'), '/10.1000/a%b?trigger=x');
  for (const bad of ['https://example.com/', '//example.com', '/\\example.com', '%2F%2Fexample.com', 'javascript:alert(1)', '/\t/example.com', '', null]) {
    assert.equal(safeReturnPath(bad), null, String(bad));
  }
});
