import assert from 'node:assert/strict';
import { extractAcademicMetaTags } from '../lib/utils/metaExtractor';

// Simulate quoted publisher metadata on a supported article.
const url = 'https://www.sciencedirect.com/science/article/pii/S000437022200055X';
const record = extractAcademicMetaTags(`<meta name="citation_title" content="Bayes' theorem">
  <meta content="O'Neil" name="citation_author">
  <meta name='citation_author' content='J. "Jay" Smith'>
  <meta property="og:url" content="${url}">`);
assert.equal(record.title, "Bayes' theorem", url);
assert.deepEqual(record.authors, ["O'Neil", 'J. "Jay" Smith']);

// A tag can carry both attributes, and text inside a value must not be read as another tag.
const both = extractAcademicMetaTags(`<meta name="title" property="og:title" content="Shared &amp; tagged">
  <meta name="description" content="see <meta name='citation_title' content='Injected'>">`);
assert.equal(both.title, 'Shared & tagged');

// A stray quote in one tag must not hide the tags after it.
const stray = extractAcademicMetaTags(`<meta name="description" content="A 5" disk study">
  <meta name="citation_title" content="Disk study" /><meta name=citation_author content=Lee>
  <meta name="citation_abstract" content="We found p > 0.05">`);
assert.equal(stray.title, 'Disk study');
assert.deepEqual(stray.authors, ['Lee']);
assert.equal(stray.abstract, 'We found p > 0.05');
const started = performance.now();
for (const hostile of ['<meta "', '<meta a="', '<meta a ', "<meta a='\""]) extractAcademicMetaTags(hostile.repeat(20_000));
extractAcademicMetaTags('<meta a' + ' '.repeat(100_000));
assert.ok(performance.now() - started < 2000, 'hostile pages must not block the server');
