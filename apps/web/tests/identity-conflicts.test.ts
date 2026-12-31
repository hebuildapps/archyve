import assert from 'node:assert/strict';
import test from 'node:test';
import type { NormalizedPaper } from '@archyve/shared';
import { DoiAdapter } from '../lib/adapters/DoiAdapter';
import { validateAndMergeMetadata } from '../lib/enrichment/validation';

const doi = '10.1016/j.artint.2021.103649';
const paper: NormalizedPaper = {
  url: 'https://www.sciencedirect.com/science/article/pii/S000437022200055X',
  title: 'Reward is enough', authors: ['David Silver'], publisher: 'Elsevier', doi, confidenceScore: 0.9,
};
const other = 'Thermal conductivity of layered boron nitride';

test('a matching DOI does not outweigh a different title', () => {
  const score = (authors: string[], registry: Partial<NormalizedPaper>) =>
    validateAndMergeMetadata({ ...paper, authors }, { doi, ...registry }, null).confidenceScore;
  assert.ok(score(['David Silver'], { title: other }) < 0.5, 'registry has no authors');
  assert.ok(score(['Unknown Author'], { title: other, authors: ['Mei Chen'] }) < 0.5, 'page has no authors');
  assert.ok(score(['David Silver'], { title: other, authors: ['Mei Chen'] }) < 0.5, 'authors differ');
  // Controls: a translated title with a shared author, and a matching title without authors.
  assert.equal(score(['David Silver'], { title: 'La recompensa basta', authors: ['David Silver'] }), 0.95);
  assert.equal(score(['Unknown Author'], { title: 'Reward is enough' }), 0.95);
  // A blocked page has no title to contradict the DOI in its own link.
  const blocked = { ...paper, title: 'Springer Document 10.1007_x', authors: ['Unknown Author'] };
  const recovered = validateAndMergeMetadata(blocked, { doi, title: 'Reward is enough', authors: ['David Silver'] }, null);
  assert.equal(recovered.confidenceScore, 0.95);
  assert.equal(recovered.title, 'Reward is enough');
});

test('a DOI link stops when the registries describe different papers', async (t) => {
  let openAlexTitle = other;
  t.mock.method(globalThis, 'fetch', async (input: string) => Response.json(String(input).includes('crossref')
    ? { message: { DOI: doi, title: ['Reward is enough'] } }
    : { doi: `https://doi.org/${doi}`, title: openAlexTitle }));
  const adapter = new DoiAdapter();
  assert.equal(await adapter.resolve(`https://doi.org/${doi}`), null);
  openAlexTitle = 'Reward is enough: a much longer subtitle that only one of the two registries lists';
  assert.ok(await adapter.resolve(`https://doi.org/${doi}`));
  openAlexTitle = 'Reward is Enough';
  assert.equal((await adapter.resolve(`https://doi.org/${doi}`))?.paper.title, 'Reward is enough');
});
