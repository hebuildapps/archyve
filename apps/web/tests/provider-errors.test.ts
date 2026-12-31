import assert from 'node:assert/strict';
import test from 'node:test';
import { assertProviderOk, describeProviderError, ProviderError, toProviderError, parseModelJson } from '../lib/ai/providerError';

const classify = async (status: number, body = '', headers = {}) => {
  try {
    await assertProviderOk(new Response(body, { status, headers }));
  } catch (error) {
    return toProviderError(error);
  }
  throw new Error('expected a failure');
};

test('each provider failure gets its own reason', async () => {
  assert.equal((await classify(401)).reason, 'invalid_key');
  assert.equal((await classify(400, '{"error":{"details":[{"reason":"API_KEY_INVALID"}]}}')).reason, 'invalid_key');
  assert.equal((await classify(404)).reason, 'unsupported_model');
  assert.equal((await classify(400, '{"error":{"code":"model_decommissioned"}}')).reason, 'unsupported_model');
  assert.equal((await classify(503)).reason, 'provider_down');
  assert.equal((await classify(400, '{"error":{"code":"json_validate_failed"}}')).reason, 'invalid_output');
  assert.equal((await classify(413, '{"error":{"code":"rate_limit_exceeded"}}')).reason, 'quota');
  assert.equal(toProviderError(new TypeError('terminated')).reason, 'provider_down');
  assert.equal((await classify(429, '', { 'retry-after': '30' })).retryAfterSeconds, 30);
  assert.equal(toProviderError(new DOMException('', 'TimeoutError')).reason, 'timeout');
  assert.equal(toProviderError(new TypeError('fetch failed')).reason, 'provider_down');
  assert.equal(toProviderError(new SyntaxError('Unexpected end')).reason, 'invalid_output');
  assert.equal(toProviderError(new TypeError("Cannot read properties of undefined (reading 'trim')")).reason, 'invalid_output');
});

test('messages give the wait the provider asked for and never repeat its response', async () => {
  assert.match(describeProviderError(new ProviderError('quota', 30)), /30 seconds/);
  assert.match(describeProviderError(new ProviderError('quota', 600)), /10 minutes/);
  assert.match(describeProviderError(new ProviderError('quota')), /later/);
  const leaked = await classify(400, 'API key not valid: secret-value');
  assert.doesNotMatch(leaked.message + describeProviderError(leaked), /secret-value/);
});

test('an answer wrapped in a one-item list is still read', () => {
  assert.deepEqual(parseModelJson('[{"summary":"x"}]'), { summary: 'x' });
  assert.deepEqual(parseModelJson('{"summary":"x"}'), { summary: 'x' });
  assert.throws(() => parseModelJson('not json'));
});
