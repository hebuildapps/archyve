import assert from 'node:assert/strict';
import test from 'node:test';
import { fetchOpenAlexMetadata } from '../lib/enrichment/openalex';
import { getAdapterForUrl, DoiAdapter } from '../lib/adapters';
import { getTitleSimilarity, validateAndMergeMetadata } from '../lib/enrichment/validation';
import { bareDoi } from '../lib/utils/doi';
import { readPaperLink } from '../lib/utils/paperLink';
import { SUPPORTED_ADAPTERS } from '../lib/adapters/config';

test('DOI links resolve only to the requested record', async () => {
  const doi = '10.1038/s41586-020-2649-2';
  const url = 'https://doi.org/' + doi;
  for (const sample of SUPPORTED_ADAPTERS) assert.ok(getAdapterForUrl(readPaperLink(sample.sampleUrl)), sample.sampleUrl);
  const adapter = getAdapterForUrl(url);
  assert.ok(adapter instanceof DoiAdapter);
  assert.equal(adapter.parseUrl('https://dx.doi.org/' + encodeURIComponent(doi) + '?utm=x').doi, doi);
  for (const bad of ['https://doi.org/10.1234/', 'https://doi.org/%ZZ', 'https://doi.org.example/' + doi])
    assert.equal(getAdapterForUrl(bad), null);
  const original = global.fetch;
  try {
    for (const source of ['crossref', 'openalex', 'wrong']) {
      let calls = 0;
      global.fetch = async input => {
        calls++;
        const cr = String(input).includes('api.crossref.org');
        const id = source === 'wrong' ? '10.1234/wrong' : doi;
        if (source !== 'wrong' && cr !== (source === 'crossref')) return new Response(null, {status: 503});
        return Response.json(cr ? {message:{DOI:id,title:['Registry fixture']}} :
          {doi:'https://doi.org/'+id,title:'Registry fixture'});
      };
      const resolved = await adapter.resolve(url);
      assert.equal(calls, 2);
      if (source === 'wrong') assert.equal(resolved, null);
      else {
        assert.ok(resolved);
        assert.ok(validateAndMergeMetadata(resolved.paper, resolved.crossref, resolved.openalex).confidenceScore >= .5);
      }
    }
  } finally { global.fetch = original; }
});

test('a preprint filed under its journal DOI needs the arXiv ID as proof', async (t) => {
  const requested = '10.48550/arXiv.1810.04805';
  const record = {
    doi: 'https://doi.org/10.18653/v1/n19-1423',
    title: 'BERT: Pre-training of Deep Bidirectional Transformers',
    authorships: [{ author: { display_name: 'Jacob Devlin' } }],
  };
  let ids: Record<string, string> = {};
  t.mock.method(globalThis, 'fetch', async () => Response.json({ ...record, ids }));
  assert.equal(await fetchOpenAlexMetadata(requested), null);
  ids = { arxiv: 'https://arxiv.org/abs/1706.03762' };
  assert.equal(await fetchOpenAlexMetadata(requested), null);
  ids = { arxiv: 'https://arxiv.org/abs/1810.04805' };
  assert.equal((await fetchOpenAlexMetadata(requested))?.title, record.title);
  // The exception is for arXiv only.
  assert.equal(await fetchOpenAlexMetadata('10.1109/TMTT.2011.2140123'), null);
});

test('a doi: prefix is the same DOI', () => {
  assert.equal(bareDoi('doi:10.1016/j.cell.2021.01.001'), '10.1016/j.cell.2021.01.001');
  assert.equal(bareDoi('DOI: 10.1016/J.CELL.2021.01.001'), '10.1016/j.cell.2021.01.001');
});

test('titles in any script can be compared', () => {
  for (const title of ['Исследование эксцентрикового вибратора', '基于深度学习的图像识别方法研究', '日本語の論文', 'การศึกษาผลของยา']) {
    assert.equal(getTitleSimilarity(title, title), 1, title);
  }
  assert.ok(getTitleSimilarity('基于深度学习的图像识别方法研究', '基于深度学习的图像识别方法') > 0.5);
  assert.ok(getTitleSimilarity('基于深度学习的图像识别方法研究', '中国农村经济发展的历史研究') < 0.35);
  assert.ok(getTitleSimilarity('Исследование эксцентрикового вибратора', 'Экономика сельского хозяйства') < 0.35);
  assert.equal(getTitleSimilarity('Schrödinger operators', 'Schrodinger operators'), 1);
  assert.equal(getTitleSimilarity('', ''), 0);
  assert.equal(getTitleSimilarity('?', '!'), 0);
});
