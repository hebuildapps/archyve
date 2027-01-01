import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { describeNoNotices, describeNotice, formatDate } from '../lib/integrity/describe';
import { fetchLatestArxivVersion, fetchStatuses } from '../lib/integrity/status';

const date = 'Fri, 01 Jan 2027 10:00:00 GMT';
const json = (body: unknown) => Response.json(body, { headers: { date } });
const stap = '10.1038/nature12968';

type Record = { [field: string]: unknown };

/** Registries that hold these records and answer both a search and a request for one record. Null means down. */
function registries(t: TestContext, crossref: Record[] | null, openalex: Record[] | null) {
  const urls: string[] = [];
  const has = (record: Record, url: string) => Object.values({ ...record, ...(record.ids as object) })
    .some((value) => typeof value === 'string' && value.startsWith('http') && decodeURIComponent(url).endsWith(value.split('/').slice(-1)[0]));
  t.mock.method(globalThis, 'fetch', async (input: string) => {
    urls.push(input);
    const [records, one] = input.startsWith('https://api.crossref.org') ? [crossref, /\/works\/./.test(input)] : [openalex, input.includes('/works/https://')];
    if (!records) return new Response('', { status: 503 });
    if (!one) return input.startsWith('https://api.crossref.org') ? json({ message: { items: records } }) : json({ results: records });
    const record = records.find((item) => decodeURIComponent(input).toLowerCase().endsWith(String(item.DOI ?? item.doi).toLowerCase()) || has(item, input));
    if (!record) return new Response('', { status: 404 });
    return json(input.startsWith('https://api.crossref.org') ? { message: record } : record);
  });
  return urls;
}

test('a notice reported twice is shown once, with everyone who reported it', async (t) => {
  const update = { type: 'retraction', DOI: '10.1038/nature13598', updated: { 'date-parts': [[2014, 7, 2]] } };
  registries(t, [{ DOI: stap, title: ['STAP'], 'updated-by': [{ ...update, source: 'publisher' }, { ...update, source: 'retraction-watch' }] }],
    [{ doi: `https://doi.org/${stap}`, title: 'STAP', is_retracted: true }]);
  const status = (await fetchStatuses([stap.toUpperCase()])).get(stap)!;
  assert.equal(status.notices.length, 1);
  assert.equal(describeNotice(status.notices[0]), 'Retracted, 2 July 2014. Reported by the publisher and Retraction Watch.');
});

test('corrections and concerns are kept apart, and unknown updates are ignored', async (t) => {
  registries(t, [{ DOI: stap, 'updated-by': [{ type: 'erratum', DOI: '10.1/a1' }, { type: 'expression_of_concern', DOI: '10.1000/b' }, { type: 'new_version', DOI: '10.1000/c' }] }], []);
  assert.deepEqual((await fetchStatuses([stap])).get(stap)!.notices.map(({ kind }) => kind), ['concern', 'correction'], 'the more serious notice comes first');
});

test('a registry that fails is never reported as a clean result', async (t) => {
  registries(t, null, null);
  const status = (await fetchStatuses([stap])).get(stap)!;
  assert.deepEqual([status.crossref, status.openalex], ['unavailable', 'unavailable']);
  assert.equal(describeNoNotices(status), 'Retractions could not be checked right now.');
});

test('a partial check says what did not respond', async (t) => {
  registries(t, [{ DOI: stap, title: ['STAP'] }], null);
  assert.equal(describeNoNotices((await fetchStatuses([stap])).get(stap)!),
    'No retraction or correction notice found in Crossref on 1 January 2027. OpenAlex did not respond.');
});

test('an unlisted DOI in a list is confirmed with a second lookup', async (t) => {
  const urls = registries(t, [], []);
  const status = (await fetchStatuses([stap, '10.1000/y'])).get(stap)!;
  assert.deepEqual([status.crossref, status.openalex], ['not_listed', 'not_listed']);
  assert.ok(urls.some((url) => url.includes('/works/10.1038')));
  assert.match(describeNoNotices(status), /do not list this paper/);
});

test('a preprint points to its published version, and never the reverse', async (t) => {
  const locations = [
    { version: 'submittedVersion', source: { display_name: 'arXiv', type: 'repository' }, landing_page_url: 'http://arxiv.org/abs/1810.04805' },
    { version: 'publishedVersion', source: { display_name: 'PubMed', type: 'repository' }, landing_page_url: 'https://pubmed.ncbi.nlm.nih.gov/1' },
    { version: 'publishedVersion', source: { display_name: 'NAACL', type: 'conference' }, landing_page_url: 'https://doi.org/10.18653/v1/n19-1423' },
  ];
  const bert = { doi: 'https://doi.org/10.18653/v1/n19-1423', title: 'BERT', ids: { arxiv: 'https://arxiv.org/abs/1810.04805' }, is_retracted: true, locations };
  registries(t, [{ DOI: '10.18653/v1/n19-1423', title: ['BERT'] }], [bert]);
  const statuses = await fetchStatuses(['10.48550/arXiv.1810.04805', '10.18653/v1/N19-1423']);
  const preprint = statuses.get('10.48550/arxiv.1810.04805')!;
  assert.deepEqual(preprint.published, { venue: 'NAACL', url: 'https://doi.org/10.18653/v1/n19-1423', doi: '10.18653/v1/n19-1423', retracted: true });
  assert.deepEqual(preprint.notices, [], 'a retraction of the published version is reported as that, not as a notice on the preprint');
  assert.match(describeNoNotices(preprint), /weak check/);
  assert.equal(statuses.get('10.18653/v1/n19-1423')!.published, null);
});

test('one paper is asked for directly, never through a search', async (t) => {
  const urls = registries(t, [{ DOI: stap }], [{ doi: `https://doi.org/${stap}` }]);
  const status = (await fetchStatuses([stap])).get(stap)!;
  assert.deepEqual([status.crossref, status.openalex], ['checked', 'checked']);
  assert.deepEqual(urls, [`https://api.crossref.org/works/${encodeURIComponent(stap)}`, `https://api.openalex.org/works/https://doi.org/${encodeURIComponent(stap)}`]);
});

test('a retraction filed only under the journal DOI is not lost', async (t) => {
  registries(t, [], [{ doi: 'https://doi.org/10.1000/journal', ids: { arxiv: 'https://arxiv.org/abs/2001.00001' }, is_retracted: true, locations: [] }]);
  const preprint = '10.48550/arxiv.2001.00001';
  assert.deepEqual((await fetchStatuses([preprint])).get(preprint)!.notices.map(describeNotice), ['Retracted. Reported by OpenAlex.']);
});

test('many DOIs take few requests', async (t) => {
  const dois = Array.from({ length: 100 }, (_, i) => `10.1000/x${i}`);
  const urls = registries(t, dois.map((DOI) => ({ DOI })), []);
  const statuses = await fetchStatuses(dois);
  assert.equal(statuses.size, 100);
  assert.equal(urls.length, 4);
});

test('the latest arXiv version is only used for the same paper', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response('<feed><id>http://arxiv.org/api/x</id><entry><id>http://arxiv.org/abs/1706.03762v7</id></entry></feed>'));
  assert.equal(await fetchLatestArxivVersion('1706.03762'), 7);
  assert.equal(await fetchLatestArxivVersion('1706.03761'), null);
});

test('partial dates are not padded with an invented day', () => {
  assert.equal(formatDate('2014'), '2014');
  assert.equal(formatDate('2014-07'), 'July 2014');
});

test('a published preprint is found under its journal record, alone and in a list', async (t) => {
  const preprint = '10.1101/2020.03.22.002386';
  const work = {
    doi: 'https://doi.org/10.1038/s41586-020-2286-9', title: 'A map', is_retracted: false,
    locations: [
      { version: 'publishedVersion', landing_page_url: 'https://doi.org/10.1038/s41586-020-2286-9', source: { type: 'journal', display_name: 'Nature' } },
      { version: 'submittedVersion', landing_page_url: `https://doi.org/${preprint}`, source: { type: 'repository', display_name: 'bioRxiv' } },
    ],
  };
  t.mock.method(globalThis, 'fetch', async (input: string) => {
    if (input.startsWith('https://api.crossref.org')) {
      const record = { DOI: preprint, title: ['A map'], type: 'posted-content' };
      return json({ message: /\/works\/./.test(input) ? record : { items: [record] } });
    }
    return input.includes('/works/https://') ? json(work) : json({ results: [] });
  });
  for (const list of [[preprint], [preprint, stap]]) {
    const status = (await fetchStatuses(list)).get(preprint)!;
    assert.deepEqual([status.openalex, status.published?.venue], ['checked', 'Nature']);
  }
});

test('a retraction that a publisher linked to the wrong article is not shown beside the real one', async (t) => {
  const update = (DOI: string, source: string, day: number) => ({ type: 'retraction', DOI, source, updated: { 'date-parts': [[2020, 6, day]] } });
  registries(t, [{ DOI: stap, 'updated-by': [update('10.1000/comment', 'publisher', 1), update('10.1000/notice', 'retraction-watch', 5)] }], []);
  assert.deepEqual((await fetchStatuses([stap])).get(stap)!.notices.map(({ doi }) => doi), ['10.1000/notice']);
});

test('OpenAlex alone is not said to have checked corrections', async (t) => {
  registries(t, null, [{ doi: `https://doi.org/${stap}`, title: 'STAP', is_retracted: false }]);
  assert.match(describeNoNotices((await fetchStatuses([stap])).get(stap)!), /^No retraction found in OpenAlex/);
});
