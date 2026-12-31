import assert from 'node:assert/strict';
import { restoreAbstract } from '../lib/enrichment/openalex';
import { validateAndMergeMetadata } from '../lib/enrichment/validation';

const paper = {url:'https://arxiv.org/abs/1706.03762', title:'Attention Is All You Need',
  doi:'10.48550/arXiv.1706.03762', authors:['Ashish Vaswani'], publisher:'arXiv', confidenceScore:.9};
const abstract = restoreAbstract({attention:[1,3], using:[0], with:[2]});
assert.equal(abstract, 'using attention with attention');
for (const bad of [{a:[1]}, {a:[0],b:[0]}, {a:[-1]}, {a:[0,99999999]}, null])
  assert.equal(restoreAbstract(bad), undefined);
assert.equal(validateAndMergeMetadata(paper, paper, {...paper,abstract}).abstract, abstract);
assert.ok(!validateAndMergeMetadata(paper, paper, {...paper,abstract,title:'Completely different work'}).abstract);
