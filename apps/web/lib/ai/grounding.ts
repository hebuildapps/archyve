import type { NormalizedPaper, ResearchResult } from '@archyve/shared';
import { decodeHtmlEntities } from '../utils/metaExtractor';

const STOP_WORDS = new Set(('about abstract across also among approach authors based been between both from have into more ' +
  'most novel paper present presents propose proposed proposes provide provides research result results show shows study ' +
  'such than that their them these they this those through using were when where which while with work').split(' '));

const NUMBER_WORDS = ('zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen ' +
  'sixteen seventeen eighteen nineteen').split(' ');
const TENS = ['twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
const SCALES: Record<string, number> = { k: 1e3, thousand: 1e3, m: 1e6, million: 1e6, b: 1e9, billion: 1e9 };

// A full stop after one of these does not end a sentence.
const ABBREVIATION = /(?:\b(?:et al|e\.g|i\.e|approx|figs?|eqs?|sec|refs?|nos?|vs|cf|ca|resp|dr|prof|st)|\b[A-Z])\.$/i;
const LIST_MARKER = /^\s*(?:\(?\d{1,2}[.)]|[-•*])\s+/;

export function plainText(value?: string | null): string {
  return decodeHtmlEntities(value?.replace(/<\/?[a-z][^<>]*>/gi, ' ') ?? '').replace(/\s+/g, ' ').trim();
}

export function splitSentences(text: string): string[] {
  const sentences: string[] = [];
  for (const part of plainText(text).split(/(?<=[.!?])\s+(?=[A-Z0-9"'(])/).filter(Boolean)) {
    const previous = sentences.at(-1);
    if (previous && ABBREVIATION.test(previous)) sentences[sentences.length - 1] = `${previous} ${part}`;
    else sentences.push(part);
  }
  return sentences;
}

function contentWords(text: string): Set<string> {
  const words = text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  return new Set(words.filter((word) => word.length > 3 && !STOP_WORDS.has(word))
    .map((word) => word.replace(/(?:ing|ed|es|s)$/, '')));
}

const same = (a: number, b: number) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));
const digits = (text: string) => text.normalize('NFKC');

/** Every value a source could be stating, in any common notation. */
function sourceNumbers(source: string) {
  const text = digits(source).toLowerCase();
  const values: number[] = [];
  const percents: number[] = [];
  for (const match of text.matchAll(/(\d[\d,\s]*\d|\d)?(\.\d+)?(?:[\s-]*(k|m|b|thousand|million|billion)\b)?\s*(%|percent|per cent)?/g)) {
    const [, whole = '', fraction = '', scale, percent] = match;
    if (!whole && !fraction) continue;
    // "10 000" is one number but "64,128,256" may be three, so keep both readings.
    const parts = whole.split(/[,\s]+/);
    const readings = [parts.join('') + fraction, ...parts.slice(0, -1), parts.at(-1) + fraction].map(Number);
    for (const value of readings) {
      values.push(value);
      if (scale) values.push(value * SCALES[scale]);
      if (percent) percents.push(value);
      if (value > 0 && value < 1) percents.push(value * 100);
    }
  }
  const words = text.match(/[a-z]+/g) ?? [];
  words.forEach((word, i) => {
    const ten = TENS.indexOf(word);
    const unit = NUMBER_WORDS.indexOf(words[i + 1] ?? '');
    if (ten >= 0) values.push((ten + 2) * 10 + (unit > 0 && unit < 10 ? unit : 0), (ten + 2) * 10);
    else if (NUMBER_WORDS.includes(word)) values.push(NUMBER_WORDS.indexOf(word));
  });
  return { values, percents };
}

/**
 * Measurements stated in the text that the source does not contain. List markers, small counts,
 * citation years and digits inside names (GPT-4, 3D) are not measurements.
 */
export function unsupportedNumbers(text: string, source: string): number[] {
  const { values, percents } = sourceNumbers(source);
  const claim = digits(text).replace(LIST_MARKER, '').replace(/\(\d{1,2}\)/g, ' ');
  const missing: number[] = [];
  const pattern = /(?<![\p{L}\d.^_-])(\d{1,3}(?:[,\s]\d{3})+|\d+)?(\.\d+)?(?:\s?(k|m|b|thousand|million|billion)\b)?\s*(%|percent\b|per cent\b|[×x]\b)?(?![\p{L}\d]*\d)/giu;
  for (const [match, whole = '', fraction = '', scale, suffix] of claim.matchAll(pattern)) {
    if (!whole && !fraction) continue;
    const value = Number(whole.replace(/[,\s]/g, '') + fraction) * (scale ? SCALES[scale.toLowerCase()] : 1);
    const isPercent = Boolean(suffix && !/[×x]/i.test(suffix));
    const isYear = !fraction && !scale && !suffix && /^(?:19|20)\d\d$/.test(match.trim());
    if (isYear || (!fraction && !scale && !suffix && value < 10)) continue;
    const found = isPercent
      ? percents.some((known) => same(known, value))
      : values.some((known) => same(known, value)) || (value < 1 && percents.some((known) => same(known, value * 100)));
    if (!found) missing.push(value);
  }
  return missing;
}

// Short forms that need no source: they name a field, a file type or a place, not a finding.
const COMMON_NAMES = new Set(['AI', 'ML', 'DNA', 'RNA', 'US', 'USA', 'UK', 'EU', 'UN', 'PDF', 'API', 'PHD', 'DOI']);

/**
 * Names such as ELMo, GPT-4 or IARC that the source does not contain. They come from the model's memory,
 * so nothing here can say whether they are right. A short form is fine when its words are in the source.
 */
export function unsupportedNames(text: string, source: string): string[] {
  const known = digits(source).toLowerCase();
  const initials = (known.match(/[\p{L}]+/gu) ?? []).map((word) => word[0]).join('');
  return (digits(text).match(/(?<![\p{L}\d])[\p{L}\d]*\p{Lu}[\p{L}\d]*\p{Lu}[\p{L}\d]*/gu) ?? [])
    .map((name) => name.replace(/(?<=\p{Lu})s$/u, ''))
    .filter((name) => !/^[IVX]+$/.test(name) && !COMMON_NAMES.has(name.toUpperCase()) && !known.includes(name.toLowerCase())
      && !(name.length > 2 && initials.includes(name.toLowerCase())));
}

const DOUBT = /\b(?:not|no|nor|never|unknown|unclear|whether|fails?|failed|cannot|lacks?|without|however|although)\b/i;

/**
 * The abstract sentence closest to a claim, or null when none is close enough. This compares wording,
 * not meaning, so sentences that lack the claim's figures, or hedge when the claim does not, are skipped.
 */
export function findPassage(claim: string, abstract?: string | null): string | null {
  const wanted = contentWords(claim);
  let best: { sentence: string; shared: number } | null = null;
  for (const sentence of splitSentences(abstract ?? '')) {
    if (DOUBT.test(sentence) && !DOUBT.test(claim)) continue;
    if (unsupportedNumbers(claim, sentence).length > 0) continue;
    const words = contentWords(sentence);
    const shared = [...wanted].filter((word) => words.has(word)).length;
    if (shared > (best?.shared ?? 0)) best = { sentence, shared };
  }
  return best && best.shared >= 3 && best.shared / wanted.size >= 0.5 ? best.sentence : null;
}

const comparable = (text: string) => plainText(text).normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/**
 * Checks a quote the model gave for a claim. Returns the abstract's own sentence, never the model's
 * text, or null when the quote is not in the abstract or shares nothing with the claim.
 */
export function verifyQuote(quote: string | undefined, claim: string, abstract?: string | null): string | null {
  const wanted = comparable(quote ?? '');
  if (wanted.length < 20) return null;
  const claimWords = contentWords(claim);
  return splitSentences(abstract ?? '').find((sentence) => {
    const text = comparable(sentence);
    return (text.includes(wanted) || (text.length >= 20 && wanted.includes(text))) &&
      [...contentWords(sentence)].some((word) => claimWords.has(word));
  }) ?? null;
}

/**
 * Removes statements with measurements or names that are not in the paper's own record. Returns null when nothing
 * usable is left, so the caller can report that instead of showing an unsupported assessment.
 */
export function groundResult(result: ResearchResult, paper: NormalizedPaper): ResearchResult | null {
  const source = [paper.title, plainText(paper.abstract), paper.venue].join('. ');
  const names = [source, paper.publisher, ...paper.authors, ...result.relatedPapers.map(({ title }) => title)].join('. ');
  const supported = (text: string) => unsupportedNumbers(text, source).length === 0 && unsupportedNames(text, names).length === 0;
  const keep = (text: string) => splitSentences(text).filter(supported).join(' ');

  const summary = keep(result.summary);
  const explanation = keep(result.readRecommendation.explanation);
  // Quotes can only be matched to claims when the model gave exactly one for each.
  const quotes = result.contributionEvidence?.length === result.keyContributions.length ? result.contributionEvidence : [];
  const contributions = result.keyContributions
    .map((text, i) => ({ claim: text.replace(LIST_MARKER, '').trim(), quote: quotes[i] }))
    .filter(({ claim }) => claim && supported(claim));
  const keyContributions = contributions.map(({ claim }) => claim);
  const contributionEvidence = contributions.map(({ claim, quote }) =>
    verifyQuote(quote, claim, paper.abstract) ?? findPassage(claim, paper.abstract) ?? '');
  if (!summary || keyContributions.length === 0) return null;
  return {
    ...result,
    summary,
    keyContributions,
    contributionEvidence,
    researchContext: keep(result.researchContext),
    readRecommendation: { ...result.readRecommendation, explanation },
    relatedPapers: result.relatedPapers.map((related) => related.relationship && !supported(related.relationship)
      ? { ...related, relationship: undefined }
      : related),
  };
}
