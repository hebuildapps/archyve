import assert from 'node:assert/strict';
import test from 'node:test';
import { extractAcademicMetaTags } from '../lib/utils/metaExtractor';

test('text from a bot check is never used as an abstract', () => {
  for (const tag of ['name="description"', 'property="og:description"']) {
    const page = `<title>Client Challenge</title><meta property="og:title" content="Just a moment"><meta ${tag} content="Checking your browser before accessing this site">`;
    assert.equal(extractAcademicMetaTags(page).abstract, null);
  }
});

test('a paper page keeps its abstract', () => {
  const title = '<meta name="citation_title" content="Random Forests">';
  assert.equal(extractAcademicMetaTags(`${title}<meta name="description" content="We combine tree predictors.">`).abstract, 'We combine tree predictors.');
  assert.equal(extractAcademicMetaTags('<meta name="dc.title" content="Random Forests"><meta property="og:description" content="We combine tree predictors.">').abstract, 'We combine tree predictors.');
  assert.equal(extractAcademicMetaTags('<meta name="citation_abstract" content="We combine tree predictors.">').abstract, 'We combine tree predictors.');
});
