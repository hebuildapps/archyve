import assert from 'node:assert/strict';
import test from 'node:test';
import { checkUnpaywallOpenAccess } from '../lib/enrichment/unpaywall';

test('Unpaywall outage, unmatched record, absent link and secondary landing page', async t => {
  const doi = '10.1109/TMTT.2011.2140123';
  const page = 'https://ieeexplore.ieee.org/document/5764505';
  const location = {url_for_landing_page:page};
  const responses = [new Response(null,{status:429}),
    Response.json({is_oa:true,doi:'10.1234/other',best_oa_location:location}),
    Response.json({is_oa:true,doi,best_oa_location:{}}),
    Response.json({is_oa:true,doi,best_oa_location:{url_for_pdf:'javascript:void(0)'},oa_locations:[location]})];
  t.mock.method(globalThis,'fetch',async () => responses.shift()!);
  for (const expected of [null,null,null,page]) {
    const result = await checkUnpaywallOpenAccess(doi);
    assert.equal(result.url, expected);
    assert.equal(result.available, !!expected);
  }
});
