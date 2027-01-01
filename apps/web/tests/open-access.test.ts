import assert from 'node:assert/strict';
import test from 'node:test';
import { openAccessOf } from '../lib/enrichment/openAccess';

const none = { available: false, sourceName: null, url: null };

test('an arXiv paper is never shown as paywalled', () => {
  assert.equal(openAccessOf({ doi: '10.48550/arXiv.1810.04805', url: 'https://doi.org/x' }, none).url, 'https://arxiv.org/abs/1810.04805');
  assert.equal(openAccessOf({ doi: null, url: 'https://arxiv.org/abs/hep-th/9901001' }, none).url, 'https://arxiv.org/abs/hep-th/9901001');
});

test('other papers keep what was found', () => {
  assert.equal(openAccessOf({ doi: '10.1000/a', url: 'https://example.com/arxiv.org/abs/1' }, none), none);
  const found = { available: true, sourceName: 'A repository', url: 'https://repo.test/a.pdf' };
  assert.equal(openAccessOf({ doi: '10.48550/arXiv.1810.04805', url: 'x' }, found), found);
});
