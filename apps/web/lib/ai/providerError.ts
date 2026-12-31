export type ProviderFailure =
  | 'invalid_key' | 'quota' | 'unsupported_model' | 'timeout' | 'provider_down' | 'invalid_output';

export const PROVIDER_TIMEOUT_MS = 90_000;

export class ProviderError extends Error {
  constructor(readonly reason: ProviderFailure, readonly retryAfterSeconds: number | null = null) {
    super(`AI provider failure: ${reason}`);
  }
}

function retryAfter(response: Response): number | null {
  const value = response.headers.get('retry-after');
  if (!value) return null;
  const seconds = /^\d+(\.\d+)?$/.test(value) ? Number(value) : (Date.parse(value) - Date.now()) / 1000;
  return Number.isFinite(seconds) && seconds > 0 ? Math.ceil(seconds) : null;
}

/** Throws a ProviderError that says what went wrong. The response body is never kept or logged. */
export async function assertProviderOk(response: Response): Promise<void> {
  if (response.ok) return;
  const body = await response.text().catch(() => '');
  // Groq reports a request over the per-minute token allowance as 413 rather than 429.
  if (response.status === 429 || /rate_limit_exceeded/.test(body)) throw new ProviderError('quota', retryAfter(response));
  if (/json_validate_failed/.test(body)) throw new ProviderError('invalid_output');
  if ([401, 403].includes(response.status) || /API_KEY_INVALID|API key not valid|invalid_api_key/i.test(body)) {
    throw new ProviderError('invalid_key');
  }
  if (response.status === 404 || /model_not_found|model_decommissioned/i.test(body)) {
    throw new ProviderError('unsupported_model');
  }
  throw new ProviderError('provider_down', retryAfter(response));
}

export function toProviderError(error: unknown): ProviderError {
  if (error instanceof ProviderError) return error;
  const name = error instanceof Error ? error.name : '';
  if (name === 'TimeoutError' || name === 'AbortError') return new ProviderError('timeout');
  // fetch reports a failed connection as "fetch failed" and one cut off mid-answer as "terminated".
  if (error instanceof TypeError && /fetch failed|network|terminated/i.test(error.message)) return new ProviderError('provider_down');
  return new ProviderError('invalid_output');
}

export function describeProviderError({ reason, retryAfterSeconds }: ProviderError): string {
  const wait = retryAfterSeconds
    ? `Try again in ${retryAfterSeconds < 90 ? `${retryAfterSeconds} seconds` : `${Math.ceil(retryAfterSeconds / 60)} minutes`}.`
    : 'Try again later.';
  switch (reason) {
    case 'invalid_key': return 'Your AI provider rejected the API key. Check or replace it in Settings.';
    case 'quota': return `Your AI key has reached its provider's usage limit. ${wait}`;
    case 'unsupported_model': return 'Your AI provider does not offer the selected model. Choose another one in Settings.';
    case 'timeout': return 'Your AI provider took too long to answer. Retry, or choose a faster model in Settings.';
    case 'provider_down': return `Your AI provider is not available right now. ${wait}`;
    case 'invalid_output': return 'The AI model returned an incomplete assessment, so it was not used. Retry, or choose another model in Settings.';
  }
}

/** Parses a model's JSON answer. Models sometimes wrap a valid object in a one-item list. */
export function parseModelJson(text: string) {
  const value = JSON.parse(text);
  return Array.isArray(value) && value.length === 1 ? value[0] : value;
}
