import assert from 'node:assert/strict';
import test from 'node:test';
import { NextRequest } from 'next/server';

// Real paper from ieee-regression-test.js. Simulate the registry and model responses offline.
const paper = {
  url: 'https://ieeexplore.ieee.org/document/5764505',
  publisher: 'IEEE',
  publisherId: '5764505',
  title: 'Symmetric Offset Stack Balun in Standard 0.13-μm CMOS Technology for Three Broadband and Low-Loss Balanced Passive Mixer Designs',
  doi: '10.1109/TMTT.2011.2140123',
  authors: ['Hwann-Kaeo Chiou', 'Jui-Yi Lin'],
  confidenceScore: 0.95,
};

test('generation preserves the verified record without caching or crediting an absent analysis', async (t) => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://db.example.test';
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'test-only';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-only';
  process.env.UPSTASH_REDIS_REST_URL = 'https://cache.example.test';
  process.env.UPSTASH_REDIS_REST_TOKEN = 'test-only';
  let modelCalls = 0;
  let writes = 0;
  let output = '';
  t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    // The hourly limit keeps its own counter, which is not a saved paper.
    if (String(init?.body).includes('ratelimit:')) return Response.json(String(init?.body).startsWith('[[') ? [{ result: 1 }, { result: 1 }] : { result: 1 });
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.pathname === '/auth/v1/user') return Response.json({ id: 'test-user' });
    // Recording that nothing was generated is expected. Saving a dossier is not.
    if (url.hostname.endsWith('.example.test') && !url.pathname.endsWith('/analyze_outcomes')) writes++;
    if (url.hostname === 'api.crossref.org') {
      return Response.json({ message: { DOI: paper.doi, title: [paper.title], publisher: paper.publisher } });
    }
    if (url.hostname === 'generativelanguage.googleapis.com') {
      modelCalls++;
      if (!output) return new Response(null, { status: 503 });
      return Response.json({ candidates: [{ content: { parts: [{ text: output }] } }] });
    }
    return Response.json({ results: [], items: [] });
  });
  const { POST } = await import('../app/api/research/generate/route');
  for (const [reason, abstract, key, modelOutput] of [
    ['missing_abstract', '<p> </p>', 'test-key', ''],
    ['missing_key', 'Recorded abstract fixture.', '', ''],
    ['provider_down', 'Recorded abstract fixture.', 'test-key', ''],
    ['invalid_output', 'Recorded abstract fixture.', 'test-key', '{'],
    ['invalid_output', 'Recorded abstract fixture.', 'test-key', '{}'],
  ] as const) {
    output = modelOutput;
    const response = await POST(new NextRequest('https://example.test/api/research/generate', {
      method: 'POST',
      headers: { Authorization: 'Bearer test', 'x-ai-key': key },
      body: JSON.stringify({ paper: { ...paper, abstract } }),
    }));
    const stream = await response.text();
    const terminal = JSON.parse(stream.trim().split('\n').at(-1)!);
    assert.equal(terminal.status, 'metadata_only', stream);
    assert.equal(terminal.data.reason, reason);
    assert.equal(terminal.data.paper.url, paper.url);
    assert.equal(terminal.data.paper.abstract, abstract);
    assert.ok(terminal.message);
    assert.doesNotMatch(stream, /ai_analysis|readRecommendation|"result"|"completed"|"saving"/);
    assert.equal(writes, 0);
  }
  assert.equal(modelCalls, 3);

  // Positive control against the same provider, then schema-valid but unusable output.
  const { generateResearchDossier } = await import('../lib/ai/pipeline');
  const assessment = {
    summary: 'Fixture summary',
    keyContributions: ['Fixture contribution'],
    readRecommendation: {
      score: 3, explanation: 'Fixture assessment', relevanceTopics: ['CMOS'],
      difficulty: 'advanced', estimatedReadingTime: '20 min',
    },
    researchContext: 'Fixture context',
    relatedConcepts: ['CMOS'],
  };
  const generate = () => generateResearchDossier(
    { ...paper, abstract: 'Recorded abstract fixture.' },
    { available: false, sourceName: null, url: null },
    'test-key',
  );
  output = JSON.stringify(assessment);
  assert.equal((await generate()).status, 'generated');
  output = JSON.stringify({ ...assessment, summary: '   ' });
  assert.equal((await generate()).status, 'metadata_only');
});
