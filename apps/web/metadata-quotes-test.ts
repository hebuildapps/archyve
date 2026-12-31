import assert from 'node:assert/strict';
import { extractAcademicMetaTags } from './lib/utils/metaExtractor';

// Simulate quoted publisher metadata on a supported article.
const url = 'https://www.sciencedirect.com/science/article/pii/S000437022200055X';
const record = extractAcademicMetaTags(`<meta name="citation_title" content="Bayes' theorem">
  <meta content="O'Neil" name="citation_author">
  <meta name='citation_author' content='J. "Jay" Smith'>
  <meta property="og:url" content="${url}">`);
assert.equal(record.title, "Bayes' theorem", url);
assert.deepEqual(record.authors, ["O'Neil", 'J. "Jay" Smith']);
