import assert from 'node:assert/strict';
import { getAdapterForUrl, DoiAdapter } from './lib/adapters';
import { validateAndMergeMetadata } from './lib/enrichment/validation';
import { SUPPORTED_ADAPTERS } from './lib/adapters/config';

async function test() {
  const doi = '10.1038/s41586-020-2649-2';
  const url = 'https://doi.org/' + doi;
  for (const sample of SUPPORTED_ADAPTERS) assert.ok(getAdapterForUrl(sample.sampleUrl), sample.sampleUrl);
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
}
void test();
