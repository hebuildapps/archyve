import assert from 'node:assert/strict';
import test from 'node:test';
import { arxivIdOf, findImplementations } from '../lib/enrichment/github';
import { parseArxivHtml } from '../lib/fulltext/arxivHtml';
import { findStatedCode } from '../lib/fulltext/statedCode';

const page = (body: string, authors = '') => parseArxivHtml(`<h1 class="ltx_title ltx_title_document">T</h1><div class="ltx_authors">${authors}</div><section id="S1"><h2 class="ltx_title ltx_title_section">1 Method</h2>${body}</section>`, 'https://arxiv.org/html/1');
const p = (text: string, id = 'S1.p1.1') => `<p id="${id}" class="ltx_p">${text}</p>`;
const link = (url: string) => `<a href="${url}" class="ltx_ref">${url}</a>`;
const names = (body: string, authors = '') => findStatedCode(page(body, authors)).map(({ name }) => name);

test('paragraphs keep their section, position and formulas', () => {
  const [passage] = page(p('We set <math alttext="\\alpha=0.1" class="ltx_Math"><mi>α</mi><annotation>\\alpha</annotation></math> for all &amp; every run.')).passages;
  assert.deepEqual(passage, { section: '1 Method', anchor: 'S1.p1.1', text: 'We set \\alpha=0.1 for all & every run.', links: [] });
});

test('code the authors offer is found, with their sentence', () => {
  const [found] = findStatedCode(page(p(`Results improve. The code we used to train our models is available at ${link('https://github.com/ann/bee')}. We thank everyone who helped us with this work.`)));
  assert.deepEqual(found, { name: 'ann/bee', url: 'https://github.com/ann/bee', type: 'github', sentence: 'The code we used to train our models is available at https://github.com/ann/bee.' });
  assert.deepEqual(names(p(`Data are deposited in Zenodo at ${link('https://doi.org/10.5281/zenodo.123')}.`)), ['10.5281/zenodo.123']);
  assert.deepEqual(names('', link('https://github.com/ann/bee')), ['ann/bee']);
});

test('a footnote is read with its paragraph, without its number', () => {
  const note = `<span class="ltx_note ltx_role_footnote"><sup class="ltx_note_mark">1</sup><span class="ltx_note_outer"><span class="ltx_note_content"><sup class="ltx_note_mark">1</sup><span class="ltx_tag ltx_tag_note">1</span>Code: ${link('https://github.com/a/b')}</span></span></span>`;
  assert.equal(findStatedCode(page(p(`We propose EnergyMem${note}, which works.`)))[0].sentence, 'We propose EnergyMem Code: https://github.com/a/b, which works.');
  assert.deepEqual(names('', note), ['a/b']);
});

test('tools and data of others are left out', () => {
  for (const text of [
    `We use the tokenizer available at ${link('https://github.com/x/tok')}.`,
    `We ran their public implementation, available at ${link('https://github.com/x/base')}.`,
    `The encoder is that of Vaswani et al. (2017), released in the library at ${link('https://github.com/x/t2t')}.`,
    `Baselines follow ${link('https://github.com/x/base')} with default settings.`,
    `See ${link('https://github.com/x')} for the organisation page.`,
  ]) assert.deepEqual(names(p(text)), [], text);
});

test('the reference list is not searched', () => {
  assert.deepEqual(names(`<section id="bib" class="ltx_bibliography">${p(`Code is available at ${link('https://github.com/x/cited')}.`)}</section>`), []);
});

test('arXiv papers are recognised from the DOI or the link', () => {
  assert.equal(arxivIdOf({ doi: '10.48550/arXiv.1706.03762', url: 'x' }), '1706.03762');
  assert.equal(arxivIdOf({ doi: null, url: 'https://arxiv.org/pdf/hep-th/9711200v3.pdf' }), 'hep-th/9711200');
  assert.equal(arxivIdOf({ doi: '10.1038/nature14539', url: 'https://www.nature.com/articles/nature14539' }), null);
});

test('a repository needs the identifier and a distinctive name', async (t) => {
  const items = ['fchollet/deep-learning', 'mdozmorov/MachineLearning_notes', 'google-deepmind/alphafold', 'x/alphafold-ui', 'y/alphafold-3rd'].map((full_name) => ({ full_name, html_url: `https://github.com/${full_name}`, stargazers_count: 1 }));
  const urls: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string) => { urls.push(decodeURIComponent(url)); return Response.json({ items }); });
  const url = 'https://www.nature.com/articles/x';
  assert.deepEqual(await findImplementations({ title: 'Deep learning', doi: '10.1038/nature14539', url }), []);
  assert.equal(urls.length, 0);
  const found = await findImplementations({ title: 'Highly accurate protein structure prediction with AlphaFold', doi: '10.1038/s41586-021-03819-2', url });
  assert.deepEqual(found.map(({ name }) => name), ['google-deepmind/alphafold', 'x/alphafold-ui']);
  assert.match(urls[0], /"10\.1038\/s41586-021-03819-2" in:readme/);
  assert.match(found[0].evidence!, /may not be by the authors/);
});

test('hostile pages are read quickly', () => {
  const started = performance.now();
  for (const html of ['<p class="ltx_p">'.repeat(50_000), '<section class="ltx_bibliography'.repeat(20_000), '<math '.repeat(50_000), '<div class="ltx_authors"'.repeat(30_000), '<span class="ltx_note_content">'.repeat(30_000), '<h2 class="ltx_title">'.repeat(30_000), p(`${'a '.repeat(200_000)}${link('https://github.com/a/b')}`)]) {
    const at = performance.now();
    findStatedCode(parseArxivHtml(html, 'x'));
    if (performance.now() - at > 500) console.log('SLOW', html.slice(0, 30), Math.round(performance.now() - at));
  }
  assert.ok(performance.now() - started < 3000);
});

test('the quote is the sentence that holds the link, not another one in the paragraph', () => {
  const html = p(`As discussed, our data is available from Common Crawl. Examples can be found in the <a href="https://github.com/openai/gpt-3">release repository</a>. We thank everyone.`);
  assert.deepEqual(findStatedCode(parseArxivHtml(html, 'x')).map(({ sentence }) => sentence), ['Examples can be found in the release repository.']);
  const named = p(`Our data is available from Common Crawl. We compared with <a href="https://github.com/other/tool">a tool</a>.`);
  assert.deepEqual(findStatedCode(parseArxivHtml(named, 'x')), [], 'an offer elsewhere in the paragraph does not count');
});

test('code that the authors built on is not called theirs', () => {
  const html = p('Our implementation is based on the open-sourced PyTorch implementation in <a href="https://github.com/csrhddlam/axial-deeplab">https://github.com/csrhddlam/axial-deeplab</a>.');
  assert.deepEqual(findStatedCode(parseArxivHtml(html, 'x')), []);
});

test('a code search that fails is not saved as "no code", and the next visit searches again', async (t) => {
  for (const level of ['log', 'warn', 'error'] as const) t.mock.method(console, level, () => {});
  Object.assign(process.env, { NEXT_PUBLIC_SUPABASE_URL: 'http://db.test', SUPABASE_SERVICE_ROLE_KEY: 'server-secret', GITHUB_TOKEN: 'token' });
  const found = { full_name: 'deepmind/alphafold', html_url: 'https://github.com/deepmind/alphafold', stargazers_count: 9 };
  const row = {
    title: 'Highly accurate protein structure prediction with AlphaFold', authors: ['A'], doi: '10.1038/s41586-021-03819-2', publisher: 'Nature',
    url: 'https://www.nature.com/articles/s41586-021-03819-2', abstract: 'We give a method.', confidence_score: 0.95,
    research_results: {
      id: 'r', summary: 'The paper gives a method.', key_contributions: ['A method.'], open_access: { available: false }, research_context: '', related_concepts: [], related_papers: [], sources: [],
      read_recommendation: { score: 3, explanation: '', relevanceTopics: [], difficulty: 'intermediate', estimatedReadingTime: '20 min' }, implementations: [{ unchecked: true }] as object[],
    },
  };
  let limited = true;
  const sent: string[] = [];
  t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes('api.github.com')) {
      sent.push(new Headers(init?.headers).get('authorization') ?? '');
      return limited ? new Response(null, { status: 403 }) : Response.json({ items: [found] });
    }
    if (init?.method === 'PATCH') { row.research_results.implementations = JSON.parse(String(init.body)).implementations; return Response.json([]); }
    return Response.json(row);
  });
  await assert.rejects(findImplementations(row));
  const { getStoredPaper } = await import('../lib/db/supabase');
  assert.deepEqual((await getStoredPaper(row.url))!.result!.implementations, []);
  assert.deepEqual(row.research_results.implementations, [{ unchecked: true }], 'the mark stays while GitHub does not answer');
  limited = false;
  assert.equal((await getStoredPaper(row.url))!.result!.implementations[0].name, 'deepmind/alphafold');
  assert.equal((await getStoredPaper(row.url))!.result!.implementations.length, 1);
  assert.equal(sent.length, 3, 'a saved link is not searched for again');
  assert.ok(sent.every((value) => value === 'Bearer token'));
});
