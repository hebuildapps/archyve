import { assertProviderOk, parseModelJson, PROVIDER_TIMEOUT_MS } from './providerError';

/** One question to the reader's own AI provider, answered as JSON. Throws a ProviderError-compatible failure. */
export async function askJson(provider: 'gemini' | 'groq', apiKey: string, model: string, prompt: string, maxTokens: number): Promise<unknown> {
  const signal = AbortSignal.timeout(PROVIDER_TIMEOUT_MS);
  if (provider === 'gemini') {
    const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST', signal, headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { responseMimeType: 'application/json', temperature: 0 } }),
    });
    await assertProviderOk(response);
    const parts: { text?: string }[] = (await response.json()).candidates?.[0]?.content?.parts ?? [];
    return parseModelJson(parts.map(({ text }) => text ?? '').join(''));
  }
  const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST', signal, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({
      model, temperature: 0, reasoning_effort: model.includes('gpt-oss') ? 'low' : 'none', response_format: { type: 'json_object' },
      max_completion_tokens: maxTokens, messages: [{ role: 'user', content: prompt }],
    }),
  });
  await assertProviderOk(response);
  return parseModelJson((await response.json()).choices[0].message.content);
}
