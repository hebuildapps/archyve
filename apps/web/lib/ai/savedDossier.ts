import type { NormalizedPaper, ResearchResult } from '@archyve/shared';
import { groundResult, plainText } from './grounding';

export const HIDDEN_ASSESSMENT = 'The AI text saved for this paper does not pass our current checks, so we no longer show it.';

/**
 * Until 2026-12-31 a failed AI request saved ready-made sentences as if they were an assessment.
 * These phrases appear in all of those and came from our own code, not from a model.
 */
function isReadyMade(result: ResearchResult): boolean {
  return result.summary.startsWith('[DEMO SUMMARY]')
    || (result.readRecommendation.explanation.startsWith('Recommended for researchers and practitioners investigating ')
      && result.researchContext.endsWith('advancing existing methodologies through targeted technical formulations.'));
}

/**
 * Applies today's checks to an assessment saved earlier. Returns null when it should not be shown:
 * ready-made text, text about a paper without an abstract to compare it with, or nothing left after
 * removing figures that the abstract does not contain. The saved row itself is not changed.
 */
export function checkSavedDossier(result: ResearchResult, paper: NormalizedPaper): ResearchResult | null {
  if (!plainText(paper.abstract) || isReadyMade(result)) return null;
  return groundResult(result, paper);
}
