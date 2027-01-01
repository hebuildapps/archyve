import { describeProviderError, ProviderError } from './providerError';

/**
 * What the chat says when no model answered. It never says anything about the paper: an answer that no
 * model wrote would look like a finding.
 */
export function chatUnavailable(failure: ProviderError | null): string {
  if (!failure) return 'Add an AI key in [Settings](/settings) to ask questions about this paper.';
  if (failure.reason === 'invalid_output') return 'Your AI provider did not answer this question. Please try again.';
  return describeProviderError(failure).replace('in Settings', 'in [Settings](/settings)');
}
