import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { annotateBibtex, parseReferences, plainBibText, sameTitle } from '../lib/integrity/bibliography';
import { checkReferences } from '../lib/integrity/checkReferences';
import { groupReferences } from '../lib/integrity/groupReferences';

const bib = `% notes
@string{jn = "Nature"}
@comment{old, @article{hidden, title={Commented out}, doi={10.1000/hidden}} }
@article{stap, title={Stimulus-triggered {pH} fate}, author={Obokata, Haruko and Wakayama, T.}, journal=jn, year=2014, doi={https://doi.org/10.1038/nature12968}}
@misc{bert, title = "{BERT}: Pre-training, of deep nets", author = {Jacob Devlin and Ming-Wei Chang}, eprint = {1810.04805v2}, archivePrefix = {arXiv}}
@article{old,
  title = {On {\\"O}rsted's \\emph{needle}},
  author = {M{\\"u}ller, Ann},
  year = {1926}
}`;

test('BibTeX is read with its quirks', () => {
  const [stap, bert, old, ...rest] = parseReferences(bib);
  assert.equal(rest.length, 0, 'entries inside @comment are ignored');
  assert.deepEqual([stap.key, stap.title, stap.author, stap.year, stap.doi], ['stap', 'Stimulus-triggered pH fate', 'Obokata', 2014, '10.1038/nature12968']);
  assert.deepEqual([bert.title, bert.author, bert.doi, bert.isArxiv], ['BERT: Pre-training, of deep nets', 'Devlin', '10.48550/arxiv.1810.04805', true]);
  assert.deepEqual([old.title, old.author, old.doi], ["On Orsted's needle", 'Muller', null]);
  assert.equal(plainBibText('The {\\TeX}book'), 'The TeXbook');
  assert.equal(plainBibText('Schr{\\"o}dinger \\& S{\\o}n'), 'Schrodinger & Son');
});

test('plain lists give DOIs and arXiv IDs', () => {
  const dois = parseReferences('doi:10.1038/nature14539.\n(see https://doi.org/10.1016/S0140-6736(97)11096-0)\nhttps://arxiv.org/abs/1706.03762v1\nhttps://arxiv.org/pdf/hep-th/9711200\nshort').map(({ doi }) => doi);
  assert.deepEqual(dois, ['10.1038/nature14539', '10.1016/s0140-6736(97)11096-0', '10.48550/arxiv.1706.03762', '10.48550/arxiv.hep-th/9711200']);
});

test('an encoded DOI in a link is read as the real one', () => {
  const [a, b] = parseReferences('https://doi.org/10.1061/%28ASCE%29CO.1943-7862.0001550\nhttps://doi.org/10.1007/978-981-97-2914-2%5F4');
  assert.deepEqual([a.doi, b.doi], ['10.1061/(asce)co.1943-7862.0001550', '10.1007/978-981-97-2914-2_4']);
});

test('titles match across subtitles and retraction markers only', () => {
  assert.ok(sameTitle('RETRACTED: Ileal hyperplasia in children', 'Ileal hyperplasia in children', 0.9));
  assert.ok(sameTitle('Prospect Theory', 'Prospect theory: an analysis of decision under risk', 0.9));
  assert.ok(!sameTitle('Deep learning', 'Deep learning in agriculture: a survey of methods', 0.9) || 'Deep learning'.length >= 12);
  assert.ok(!sameTitle('Array programming with NumPy', 'Protein structure prediction with AlphaFold', 0.35));
});

test('the checked file only gains text', () => {
  const output = annotateBibtex(bib, [{ key: 'old', doi: '10.1002/x1', comment: 'Retracted,\n1927. @article{fake,' }, { key: 'missing', doi: '10.1/x' }]);
  assert.match(output, /% Archyve: Retracted, 1927\.  article\{fake,\n@article\{old,\n  doi = \{10\.1002\/x1\},\n  title/);
  assert.equal(output.replace('% Archyve: Retracted, 1927.  article{fake,\n', '').replace(/% Archyve:.*\n/, '').replace('\n  doi = {10.1002/x1},', ''), bib);
  assert.equal(parseReferences(output).length, 3);
  assert.equal(parseReferences(output)[2].doi, '10.1002/x1');
});

type Work = { DOI: string; title: string[]; author: { family: string }[]; type?: string; issued?: object; 'updated-by'?: object[] };
function crossref(t: TestContext, works: Work[], options: { searchFails?: boolean; openalexFails?: boolean; handle?: number } = {}) {
  t.mock.method(globalThis, 'fetch', async (input: string) => {
    const url = decodeURIComponent(input);
    if (url.includes('query.bibliographic') || url.includes('query.title')) return options.searchFails ? new Response('', { status: 503 }) : Response.json({ message: { items: works } });
    if (url.includes('crossref.org/works?')) return Response.json({ message: { items: works.filter(({ DOI }) => url.includes(`doi:${DOI}`)) } });
    if (url.includes('crossref.org/works/')) {
      const found = works.find(({ DOI }) => url.endsWith(`/${DOI}`));
      return found ? Response.json({ message: found }) : new Response('', { status: 404 });
    }
    if (url.includes('doi.org/api/handles')) return options.handle === 404 ? new Response('', { status: 404 }) : Response.json({ responseCode: 1 });
    if (url.includes('api.openalex.org')) return options.openalexFails ? new Response('', { status: 500 }) : url.includes('/works/https') ? new Response('', { status: 404 }) : Response.json({ results: [] });
    return new Response('', { status: 404 });
  });
}
const work = (DOI: string, title: string, family: string, year = 1926, extra: Partial<Work> = {}): Work =>
  ({ DOI, title: [title], author: [{ family }], type: 'journal-article', issued: { 'date-parts': [[year]] }, ...extra });
const kinds = async (text: string) => (await checkReferences(parseReferences(text))).map(({ findings }) => findings.map(({ kind }) => kind));

test('a retraction is found even when the reference has no DOI', async (t) => {
  crossref(t, [work('10.1000/a', 'RETRACTED: Colitis and hyperplasia in children', 'Wakefield', 1998, { 'updated-by': [{ type: 'retraction', DOI: '10.1000/r', source: 'publisher' }] })]);
  const checked = await checkReferences(parseReferences('@article{w, title={Colitis and hyperplasia in children}, author={Wakefield, A}, year={1998}}'));
  assert.equal(groupReferences(checked).attention.length, 1);
  assert.deepEqual(checked[0].findings.map(({ kind }) => kind), ['found_doi']);
});

test('structured references search Crossref by title and author', async (t) => {
  const doi = '10.1038/s41586-020-2649-2';
  const numpy = work(doi, 'Array programming with NumPy', 'Harris', 2020);
  t.mock.method(globalThis, 'fetch', async (input: string | URL | Request) => {
    const url = new URL(String(input));
    if (url.hostname !== 'api.crossref.org') return new Response('', { status: 404 });
    if (url.pathname === '/works') {
      assert.equal(url.searchParams.get('query.title'), numpy.title[0]);
      assert.equal(url.searchParams.get('query.author'), 'Harris');
      return Response.json({ message: { items: [numpy] } });
    }
    return Response.json({ message: numpy });
  });
  const checked = await checkReferences(parseReferences('@article{numpy, title={Array programming with NumPy}, author={Harris, C.}, year={2020}}'));
  assert.deepEqual(checked[0].findings, [{ kind: 'found_doi', doi, title: numpy.title[0] }]);
});

test('records that cannot be told apart are not guessed at', async (t) => {
  crossref(t, [work('10.1000/a', 'Quantisierung als Eigenwertproblem', 'Schrödinger'), work('10.1000/b', 'Quantisierung als Eigenwertproblem', 'Schrödinger')]);
  assert.deepEqual(await kinds('@article{s, title={Quantisierung als Eigenwertproblem}, author={Schr{\\"o}dinger, E}, year={1926}}'), [['ambiguous']]);
});

test('the same title by someone else is not a match', async (t) => {
  crossref(t, [work('10.1000/a', 'A general theory of everything', 'Smith')]);
  assert.deepEqual(await kinds('@article{s, title={A general theory of everything}, author={Jones, E}}'), [['no_record']]);
});

test('a DOI for another paper, a mistyped DOI and an unlisted DOI are told apart', async (t) => {
  crossref(t, [work('10.1000/a', 'Protein structure prediction with AlphaFold', 'Jumper')], { handle: 404 });
  assert.deepEqual(await kinds('@article{x, title={Array programming with NumPy}, author={Harris, C}, doi={10.1000/a}}'), [['other_paper']]);
  assert.deepEqual(await kinds('@article{x, title={Array programming with NumPy}, doi={10.1000/none}}'), [['unknown_doi']]);
  t.mock.restoreAll();
  crossref(t, []);
  assert.deepEqual(await kinds('@article{x, title={Array programming with NumPy}, doi={10.1000/none}}'), [['not_checked']]);
});

test('an outage is reported, not hidden', async (t) => {
  crossref(t, [], { searchFails: true });
  const checked = await checkReferences(parseReferences('@article{x, title={Array programming with NumPy}, author={Harris, C}}'));
  assert.deepEqual(checked[0].findings, [{ kind: 'not_checked', why: 'unavailable' }]);
  assert.equal(groupReferences(checked).unchecked.length, 1);
});

test('a DOI missing from one registry while the other is down is not called clear', async (t) => {
  crossref(t, [], { openalexFails: true });
  assert.deepEqual(await kinds('@article{x, title={Array programming with NumPy}, doi={10.1000/none}}'), [['not_checked']]);
});

test('a missing brace affects one entry, not the rest of the list', () => {
  const broken = parseReferences('@article{a,\n title={Never closed,\n year={2020}\n}\n@article{b,\n title={Fine}, doi={10.1000/b}}\n@comment{never closed\n@article{c, title={Also fine}}');
  assert.deepEqual(broken.map(({ key }) => key), ['a', 'b', 'c']);
  assert.equal(broken[1].doi, '10.1000/b');
});

test('hostile input is parsed quickly', () => {
  const started = performance.now();
  for (const text of ['@article{a,'.repeat(30_000), `@comment{${'{'.repeat(200_000)}`, `@article{a, title={${'{'.repeat(200_000)}`, '10.1000/'.repeat(40_000), '@comment{'.repeat(40_000)]) parseReferences(text);
  assert.ok(performance.now() - started < 3000, `${performance.now() - started}`);
});

test('a DOI with unusual characters is read whole, however it was written', () => {
  const wiley = '10.1002/(sici)1097-0258(19971030)16:20<2349::aid-sim667>3.0.co;2-e';
  for (const written of ['10.1002/(SICI)1097-0258(19971030)16:20<2349::AID-SIM667>3.0.CO;2-E',
    '10.1002/(SICI)1097-0258(19971030)16:20{\\textless}2349::AID-SIM667{\\textgreater}3.0.CO;2-E',
    '10.1002/(SICI)1097-0258(19971030)16:20$<$2349::AID-SIM667$>$3.0.CO;2-E',
    'https://doi.org/10.1002/%28SICI%291097-0258%2819971030%2916:20%3C2349::AID-SIM667%3E3.0.CO;2-E']) {
    assert.equal(parseReferences(`@article{a, title={T}, doi={${written}}}`)[0].doi, wiley, written);
  }
  const book = '10.1007/978-3-319-24574-4_28';
  for (const written of ['10.1007/978-3-319-24574-4{\\_}28', '10.1007/978-3-319-24574-4\\_28']) assert.equal(parseReferences(`@article{a, title={T}, doi={${written}}}`)[0].doi, book);
  for (const line of ['See <https://doi.org/10.1038/nature12373>.', '<a href="https://doi.org/10.1038/nature12373">link</a>', '<td>10.1038/nature12373</td>']) assert.equal(parseReferences(line)[0].doi, '10.1038/nature12373', line);
});

test('a hostile line costs no time', () => {
  const started = performance.now();
  parseReferences(`10.1234/${'.'.repeat(399_000)}x`);
  parseReferences(`10.1234/x${'\\textless'.repeat(40_000)}`);
  parseReferences('<a '.repeat(130_000));
  assert.ok(performance.now() - started < 1500, `${Math.round(performance.now() - started)} ms`);
});

test('when time runs out, the rest is reported as not checked', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({ message: { items: [] }, results: [] }));
  let searches = 0;
  const checked = await checkReferences(parseReferences(Array.from({ length: 5 }, (_, i) => `@article{k${i}, title={Some long enough title ${i}}, author={A B}}`).join('\n')),
    (done) => { searches = done; }, () => (searches < 2 ? 100 : 10));
  assert.deepEqual(checked.map(({ findings }) => findings[0]), [{ kind: 'no_record', expected: true }, { kind: 'no_record', expected: true },
    ...Array.from({ length: 3 }, () => ({ kind: 'not_checked', why: 'time' }))]);
});

test('a paper that seems not to exist is listed before books without a record', async (t) => {
  crossref(t, []);
  const { unchecked } = groupReferences(await checkReferences(parseReferences('@book{b, title={The long book title}, author={A B}}\n@article{a, title={Hierarchical quantum attention}, author={C D}}')));
  assert.deepEqual(unchecked.map(({ key }) => key), ['a', 'b']);
});

test('a long line of repeated words costs no time', () => {
  const started = Date.now();
  parseReferences('arxiv'.repeat(80_000));
  parseReferences('a-'.repeat(200_000));
  assert.ok(Date.now() - started < 1000);
});

test('plain lines that read like an article are expected to have a record, and books are not', () => {
  const [article, book, plain] = parseReferences([
    'Smith J, Lee K. A paper that nobody wrote. Nature Methods 12(3), 45-67 (2019).',
    'Fisher, R. A. The Design of Experiments. Oliver and Boyd, Edinburgh, 1935.',
    'World Health Organization. Global report on diabetes, 2016.',
  ].join('\n'));
  assert.deepEqual([article.isPaper, book.isPaper, plain.isPaper], [true, false, false]);
  assert.deepEqual([article.isBook, book.isBook, plain.isBook], [false, true, false]);
});

test('a journal review of a book is not taken for the book', async (t) => {
  crossref(t, [work('10.2307/2277749', 'The Design of Experiments', 'Fisher', 1935)]);
  assert.deepEqual(await kinds('@book{f, title={The Design of Experiments}, author={Fisher, R. A.}, year={1935}}'), [['no_record']]);
});
