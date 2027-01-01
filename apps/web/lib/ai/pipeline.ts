import { plainText } from './grounding';
import { NormalizedPaper, ResearchResult } from '@archyve/shared';
import { OpenAccessResult } from '../enrichment/unpaywall';
import { GeminiProvider } from './providers/GeminiProvider';
import { GroqProvider } from './providers/GroqProvider';

import { fetchRelatedPapers } from '../enrichment/related';
import { findImplementations } from '../enrichment/github';
import { groundResult } from './grounding';
import { describeProviderError, ProviderError, ProviderFailure, toProviderError } from './providerError';

const geminiProvider = new GeminiProvider();
const groqProvider = new GroqProvider();

type DossierOutcome =
  | { status: 'generated'; result: ResearchResult }
  | { status: 'metadata_only'; reason: 'missing_key' | 'missing_abstract' | ProviderFailure; message: string };

/**
 * Orchestrates AI Analysis by routing requests to the configured provider using the user's API Key.
 */
export async function generateResearchDossier(
  paper: NormalizedPaper,
  openAccess: OpenAccessResult,
  apiKey?: string | null,
  provider?: string | null,
  model?: string | null
): Promise<DossierOutcome> {
  // A paper record is useful on its own. Never manufacture the fields of a reading assessment.
  const abstract = plainText(paper.abstract);
  if (!abstract || /^(n\/a|no abstract( available)?|abstract unavailable|not available)\.?$/i.test(abstract)) {
    return {
      status: 'metadata_only',
      reason: 'missing_abstract',
      message: 'No abstract was available for analysis. Open the publisher record to read the paper.',
    };
  }
  if (!apiKey?.trim()) {
    return {
      status: 'metadata_only',
      reason: 'missing_key',
      message: 'Add an AI key in Settings to generate a reading assessment.',
    };
  }

  // 1. Research retrieval (scholarly papers & code implementations)
  console.log('>> [Pipeline] Running external retrieval for related literature and code...');
  let codeUnchecked = false;
  const [relatedPapers, implementations] = await Promise.all([
    fetchRelatedPapers(paper.title, paper.doi, paper.authors).catch((err) => {
      console.error('Related papers retrieval failed:', err);
      return [];
    }),
    findImplementations(paper).catch((err) => {
      console.error('GitHub implementations retrieval failed:', err);
      codeUnchecked = true;
      return [];
    }),
  ]);
  console.log(`>> [Pipeline] Retrieved relatedPapers: ${relatedPapers.length}, implementations: ${implementations.length}`);

  try {
    const activeProvider = provider === 'groq' ? groqProvider : geminiProvider;
    const result = await activeProvider.generateResearchResult(
      paper,
      openAccess,
      apiKey,
      model || undefined,
      relatedPapers,
      implementations
    );
    // The links were found and checked before the model ran, so it does not choose among them.
    const grounded = groundResult({ ...result, implementations }, paper);
    if (!grounded) throw new ProviderError('invalid_output');
    return { status: 'generated', result: codeUnchecked ? { ...grounded, codeUnchecked } : grounded };
  } catch (error) {
    const failure = toProviderError(error);
    return { status: 'metadata_only', reason: failure.reason, message: describeProviderError(failure) };
  }
}
