import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { NormalizedPaper, ResearchResult } from '@archyve/shared';
import { SourceAbstract } from '../components/research/SourceAbstract';
import { findPassage, groundResult, plainText, splitSentences, unsupportedNames, unsupportedNumbers, verifyQuote } from '../lib/ai/grounding';

const abstract = 'We introduce a balun in 0.13-μm CMOS technology. Measured conversion loss is 6.5 dB from 15 to 60 GHz. ' +
  'The chip occupies 1,200 μm² and needs no external matching.';
const paper: NormalizedPaper = {
  url: 'https://ieeexplore.ieee.org/document/5764505', title: 'Offset Stack Balun', authors: ['A. Author'],
  publisher: 'IEEE', publicationYear: 2011, abstract, confidenceScore: 0.95,
};
const result: ResearchResult = {
  summary: 'The authors describe a balun in 0.13 μm CMOS. It outperforms rivals by 40%.',
  keyContributions: ['Conversion loss of 6.5 dB measured up to 60 GHz.', 'Noise figure of 3.2 dB.'],
  readRecommendation: { score: 3, explanation: 'Useful for mixer designers.', relevanceTopics: [], difficulty: 'advanced', estimatedReadingTime: '20 min' },
  openAccess: { available: false }, researchContext: 'Cited 900 times.', relatedConcepts: [], relatedPapers: [], implementations: [], sources: [],
};

test('statements with figures the record does not contain are removed', () => {
  const grounded = groundResult(result, paper)!;
  assert.equal(grounded.summary, 'The authors describe a balun in 0.13 μm CMOS.');
  assert.deepEqual(grounded.keyContributions, ['Conversion loss of 6.5 dB measured up to 60 GHz.']);
  assert.equal(grounded.researchContext, '');
  assert.equal(groundResult({ ...result, keyContributions: ['Noise figure of 3.2 dB.'] }, paper), null);
  assert.equal(groundResult({ ...result, summary: ' ' }, paper), null);
});

test('a dossier survives list markers, and other papers cannot carry invented figures', () => {
  const grounded = groundResult({
    ...result,
    keyContributions: ['1. A stack balun for mixers.', '2) Low conversion loss.'],
    relatedPapers: [
      { title: 'A', authors: [], relationship: 'Improves loss by 87%' },
      { title: 'B', authors: [], relationship: 'Earlier balun design' },
    ],
  }, paper)!;
  assert.deepEqual(grounded.keyContributions, ['A stack balun for mixers.', 'Low conversion loss.']);
  assert.deepEqual(grounded.relatedPapers.map((related) => related.relationship), [undefined, 'Earlier balun design']);
});

test('the same value in another notation is supported', () => {
  for (const [source, claim] of [
    ['recall (r = .45, p < .05) in forty-two adults', 'r = 0.45 in 42 adults'],
    ['batches of 64,128,256', 'batches of 64, 128 and 256'],
    ['1,200,000 images', '1.2 million images'], ['50,000 users', '50K users'], ['10 000 cells', '10,000 cells'],
    ['accuracy of 0.94', '94% accuracy'], ['accuracy of 94%', 'accuracy of 0.94'], ['twelve sites', '12 sites'],
    ['a rate of 10⁻⁶', 'a rate of 10^-6'], ['1.5M parameters', '1.5 million parameters'],
  ]) assert.deepEqual(unsupportedNumbers(claim, source), [], `${source} -> ${claim}`);
});

test('digits that are not measurements are ignored', () => {
  for (const claim of ['Compares with GPT-4 and COVID-19 data', 'Uses 3D scans and the F1 score', 'Extends Vaswani et al. (2017)',
    'Makes two contributions: (1) a loss and (2) a dataset', 'Uses WSJ0-2mix', 'Tests 3 models']) {
    assert.deepEqual(unsupportedNumbers(claim, 'nothing'), [], claim);
  }
});

test('invented measurements are caught', () => {
  assert.deepEqual(unsupportedNumbers('loss of 65 dB', abstract), [65]);
  assert.deepEqual(unsupportedNumbers('cuts loss by 60%', abstract), [60], '60 GHz is not 60%');
  assert.deepEqual(unsupportedNumbers('is 12x faster', abstract), [12]);
  assert.deepEqual(unsupportedNumbers('trained on 300 million images', abstract), [3e8]);
  assert.deepEqual(unsupportedNumbers('gain of .75', abstract), [0.75]);
});

test('sentences are kept or dropped whole', () => {
  const text = 'It extends Bahdanau et al. (2015) to images. It improves BLEU by approx. 40% overall. See Fig. 7 for details.';
  assert.deepEqual(splitSentences(text), ['It extends Bahdanau et al. (2015) to images.', 'It improves BLEU by approx. 40% overall.', 'See Fig. 7 for details.']);
  assert.equal(groundResult({ ...result, summary: text }, paper)!.summary, 'It extends Bahdanau et al. (2015) to images. See Fig. 7 for details.');
});

test('a claim is linked to an exact abstract sentence or to nothing', () => {
  const passage = findPassage('Conversion loss is measured at 6.5 dB.', abstract);
  assert.equal(passage, 'Measured conversion loss is 6.5 dB from 15 to 60 GHz.');
  assert.ok(abstract.includes(passage!));
  assert.equal(findPassage('Demonstrates broad applicability to medical imaging.', abstract), null);
  assert.equal(findPassage('Shows that the drug reduces mortality in patients with diabetes.',
    'Whether the drug reduces mortality in patients with diabetes remains unknown.'), null);
  assert.equal(findPassage('The proposed method outperforms existing methods on large datasets.', 'Existing methods fail on large datasets.'), null);
  assert.equal(findPassage('Introduces a bidirectional Transformer pre-training objective (masked language modeling and next-sentence prediction).',
    'We introduce a new language representation model called BERT, which stands for Bidirectional Encoder Representations from Transformers.'), null);
  assert.equal(findPassage('Measured conversion loss is 4.1 dB across the band.', abstract), null);
  assert.equal(findPassage('Anything', null), null);
});

test("only the abstract's own sentences are shown as evidence", () => {
  const sentence = 'Measured conversion loss is 6.5 dB from 15 to 60 GHz.';
  assert.equal(verifyQuote('measured conversion loss is 6.5 dB from 15 to 60 GHz', 'Low conversion loss', abstract), sentence);
  assert.equal(verifyQuote('Measured conversion loss is 2.1 dB from 15 to 90 GHz.', 'Low conversion loss', abstract), null, 'altered');
  assert.equal(verifyQuote(sentence, 'Useful for robotics planning', abstract), null, 'unrelated claim');
  assert.equal(verifyQuote('', 'Low conversion loss', abstract), null);

  const claims = ['Noise figure of 3.2 dB.', 'A stack balun for mixers.', 'Keeps loss low.'];
  const grounded = groundResult({ ...result, keyContributions: claims, contributionEvidence: ['', 'Invented sentence about the balun.', sentence] }, paper)!;
  assert.deepEqual(grounded.keyContributions, claims.slice(1));
  assert.equal(grounded.contributionEvidence![1], sentence, 'quotes stay with their own claim when another is removed');
  assert.ok(!grounded.contributionEvidence![0].includes('Invented'));
  const uneven = groundResult({ ...result, keyContributions: claims.slice(1), contributionEvidence: [sentence] }, paper)!;
  assert.equal(uneven.contributionEvidence!.length, 2);
});

test('names that only the model knows are removed', () => {
  const source = 'We study the human KIAA0100 gene in U937 cells with CRISPR/Cas9 and natural language processing of BERT notes.';
  assert.deepEqual(unsupportedNames('It characterises KIAA (Known as IARC) genes.', source), ['IARC']);
  assert.deepEqual(unsupportedNames('It moves beyond GPT and ELMo, and underpins most LLMs.', source), ['GPT', 'ELMo', 'LLM']);
  assert.deepEqual(unsupportedNames('A CRISPR/Cas9 study in U937, useful for NLP and AI work on DNA.', source), []);
  const grounded = groundResult({
    ...result,
    researchContext: 'The balun uses CMOS. It follows the work of the IARC.',
    readRecommendation: { ...result.readRecommendation, explanation: 'It underpins most LLMs.' },
  }, paper)!;
  assert.equal(grounded.researchContext, 'The balun uses CMOS.');
  assert.equal(grounded.readRecommendation.explanation, '');
});

test('HTML codes in an abstract become plain characters', () => {
  assert.equal(plainText('The prediction showed&#xa0;that A&amp;B &#8804; 5 &lt; 6 &unknown; <i>x</i>'), 'The prediction showed that A&B ≤ 5 < 6 &unknown; x');
  assert.equal(plainText('&amp;lt; &#9999999;'), '&lt; &#9999999;');
});

test('an abstract full of broken tags costs no time', () => {
  const started = Date.now();
  plainText('<a'.repeat(200_000));
  assert.ok(Date.now() - started < 500);
});

test('the abstract on the page shows plain characters and keeps text after a less-than sign', () => {
  const html = renderToStaticMarkup(createElement(SourceAbstract, { abstract: '<jats:p>Data from &gt;500,000 trees, p < 0.05 in all.</jats:p>' }));
  // React writes > and < as codes once, which the browser shows as characters.
  assert.ok(html.includes('Data from &gt;500,000 trees, p &lt; 0.05 in all.'));
});
