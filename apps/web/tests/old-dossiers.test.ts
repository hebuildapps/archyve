import assert from 'node:assert/strict';
import test from 'node:test';
import type { NormalizedPaper, ResearchResult } from '@archyve/shared';

process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://db.test';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test';
process.env.UPSTASH_REDIS_REST_URL = 'https://redis.test';
process.env.UPSTASH_REDIS_REST_TOKEN = 'test';

const abstract = 'We study sleep in 120 adults over four weeks. Short sleep was associated with worse recall in the morning. The effect was larger in older adults.';
const row = (result: Record<string, unknown> = {}, paper: Record<string, unknown> = {}) => ({
  title: 'Sleep and recall', authors: ['A. Author'], doi: '10.1000/sleep', publisher: 'P', publication_year: 2020, venue: 'V',
  url: 'https://doi.org/10.1000/sleep', abstract, publisher_id: null, confidence_score: 0.95, ...paper,
  research_results: {
    summary: 'The authors study sleep in 120 adults. Recall fell by 47%.', key_contributions: ['Links short sleep to worse recall.'],
    read_recommendation: { score: 3, explanation: 'Useful for sleep researchers.', relevanceTopics: [], difficulty: 'beginner', estimatedReadingTime: '10 min' },
    open_access: { available: false }, research_context: 'Sleep research.', related_concepts: [], related_papers: [], implementations: [], sources: [], ...result,
  },
});
const readyMade = {
  summary: abstract, research_context: 'Published in V (2020), this publication addresses key challenges in Sleep, advancing existing methodologies through targeted technical formulations.',
  read_recommendation: { score: 4.3, explanation: 'Recommended for researchers and practitioners investigating Sleep, Recall.', relevanceTopics: [], difficulty: 'intermediate', estimatedReadingTime: '12-15 min' },
};

async function lookUp(t: test.TestContext, stored: object, body: object = {}, cached: object | null = null) {
  const asked: string[] = [];
  t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    asked.push(`${init?.method ?? 'GET'} ${new URL(url).host}`);
    if (url.startsWith('https://redis.test')) {
      // The client sends its commands as a list and expects one answer for each.
      const commands = JSON.parse(String(init?.body)) as unknown[][];
      return Response.json(commands.map(([name]) => ({ result: cached && name === 'get' ? JSON.stringify(cached) : null })));
    }
    if (url.startsWith('https://db.test/rest/v1/papers')) return Response.json(stored);
    if (url.includes('api.crossref.org')) return Response.json({ message: { DOI: '10.1000/sleep', title: ['Sleep and recall'], author: [{ given: 'A.', family: 'Author' }], abstract } });
    return new Response('{}', { status: 404 });
  });
  const { POST } = await import('../app/api/research/route');
  const { NextRequest } = await import('next/server');
  const response = await POST(new NextRequest('https://archyve.test/api/research', {
    method: 'POST', body: JSON.stringify({ url: 'https://doi.org/10.1000/sleep', source: 'unknown', trigger: 'search_bar', timestamp: new Date().toISOString(), ...body }),
  }));
  const last = JSON.parse((await response.text()).trim().split('\n').at(-1)!) as
    { status: string; data: { paper: NormalizedPaper; result?: ResearchResult; reason?: string } };
  return { last, asked };
}

test('a saved assessment loses the figures its abstract does not contain', async (t) => {
  const { last } = await lookUp(t, row());
  assert.equal(last.status, 'completed');
  assert.equal(last.data.result?.summary, 'The authors study sleep in 120 adults.');
});

for (const [name, stored] of [
  ['demo text', row({ summary: '[DEMO SUMMARY] The paper titled "Sleep" presents research.' })],
  ['ready-made text', row(readyMade)],
  ['text about a paper without an abstract', row({}, { abstract: null })],
] as const) {
  test(`${name} is hidden, and the paper record is kept`, async (t) => {
    const { last, asked } = await lookUp(t, stored);
    assert.equal(last.status, 'metadata_only');
    assert.equal(last.data.reason, 'hidden_assessment');
    assert.equal(last.data.paper.title, 'Sleep and recall');
    assert.ok(!('result' in last.data));
    assert.deepEqual(asked.filter((request) => request.includes('db.test') && !request.startsWith('GET')), [], 'the saved row is not changed');
  });
}

test('a new assessment starts only when the reader asks, and never replaces a good one', async (t) => {
  assert.equal((await lookUp(t, row(readyMade), { replaceHidden: true })).last.status, 'checkpoint');
  t.mock.restoreAll();
  assert.equal((await lookUp(t, row(), { replaceHidden: true })).last.status, 'completed');
});

test('an entry kept in the cache passes the same checks', async (t) => {
  const paper = { title: 'Cached', authors: ['A. Author'], doi: '10.1000/sleep', publisher: 'P', url: 'https://doi.org/10.1000/sleep', abstract, confidenceScore: 1 };
  const result = (summary: string) => ({
    summary, keyContributions: ['Links short sleep to worse recall.'], openAccess: { available: false }, researchContext: '', relatedConcepts: [], relatedPapers: [], implementations: [], sources: [],
    readRecommendation: { score: 3, explanation: 'Useful for sleep researchers.', relevanceTopics: [], difficulty: 'beginner', estimatedReadingTime: '10 min' },
  });
  const good = await lookUp(t, row(), {}, { paper, result: result('A study of sleep. Recall fell by 47%.') });
  assert.deepEqual([good.last.data.paper.title, good.last.data.result?.summary], ['Cached', 'A study of sleep.']);
  t.mock.restoreAll();
  const bad = await lookUp(t, row(readyMade), {}, { paper, result: result('[DEMO SUMMARY] Sleep.') });
  assert.equal(bad.last.data.reason, 'hidden_assessment');
});
