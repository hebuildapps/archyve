import { NextRequest, NextResponse } from 'next/server';
import {
  BYOK_MODELS,
  DEFAULT_BYOK_MODEL,
  getModelById,
  buildAssistantSystemPrompt,
  formatOpenAIMessages,
  formatGeminiContents,
} from '@/lib/ai/assistant';
import { chatUnavailable } from '@/lib/ai/chatUnavailable';
import { assertProviderOk, PROVIDER_TIMEOUT_MS, ProviderError, toProviderError } from '@/lib/ai/providerError';
import { DossierContextData } from '@/lib/aws/bedrock';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { messages, dossier, model, provider, apiKey: clientApiKey } = body as {
      messages: Array<{
        role: 'user' | 'assistant';
        content: string;
        quotedContext?: string;
        image?: {
          url?: string;
          name?: string;
        };
      }>;
      dossier?: DossierContextData;
      model?: string;
      provider?: 'gemini' | 'groq';
      apiKey?: string;
    };

    if (!messages || !Array.isArray(messages) || messages.length === 0) {
      return NextResponse.json(
        { error: 'Invalid request: messages array is required' },
        { status: 400 }
      );
    }

    const selectedModelId = model || DEFAULT_BYOK_MODEL;
    const modelMeta = getModelById(selectedModelId);
    const targetProvider = provider || modelMeta.provider || (selectedModelId.startsWith('gemini') ? 'gemini' : 'groq');

    // Only the reader's own key is used. Chat needs no account, so a key of ours would be open to anyone.
    const headerKey =
      req.headers.get('x-ai-key') ||
      (targetProvider === 'gemini' ? req.headers.get('x-gemini-key') : req.headers.get('x-groq-key'));
    const effectiveApiKey = (clientApiKey || headerKey || '').trim();

    const systemPrompt = buildAssistantSystemPrompt(dossier);

    // 1. Live BYOK Streaming with Groq
    if (targetProvider === 'groq' && effectiveApiKey) {
      try {
        const groqMessages = formatOpenAIMessages(systemPrompt, messages);
        const groqRes = await fetch('https://api.groq.com/openai/v1/chat/completions', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${effectiveApiKey}`,
          },
          body: JSON.stringify({
            model: selectedModelId,
            messages: groqMessages,
            stream: true,
            temperature: 0.6,
            max_completion_tokens: 2048,
          }),
          signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
        });

        await assertProviderOk(groqRes);

        const groqBody = groqRes.body;
        if (!groqBody) throw new Error('No stream body from Groq API');

        const encoder = new TextEncoder();
        const decoder = new TextDecoder();

        const readable = new ReadableStream({
          async start(controller) {
            const reader = groqBody.getReader();
            let buffer = '';
            let answered = false;

            try {
              while (true) {
                const { value, done } = await reader.read();
                if (done) break;

                buffer += decoder.decode(value, { stream: true });
                const lines = buffer.split('\n');
                buffer = lines.pop() || '';

                for (const line of lines) {
                  const trimmed = line.trim();
                  if (!trimmed || !trimmed.startsWith('data:')) continue;
                  const dataStr = trimmed.slice(5).trim();
                  if (dataStr === '[DONE]') continue;

                  try {
                    const parsed = JSON.parse(dataStr);
                    const delta = parsed.choices?.[0]?.delta?.content;
                    if (delta) {
                      answered = true;
                      controller.enqueue(encoder.encode(delta));
                    }
                  } catch {
                    // Ignore non-json chunks
                  }
                }
              }
              // A blocked or failed answer arrives as a normal stream with no text in it.
              if (!answered) controller.enqueue(encoder.encode(chatUnavailable(new ProviderError('invalid_output'))));
              controller.close();
            } catch (streamErr) {
              console.error('Error reading Groq stream:', streamErr);
              controller.error(streamErr);
            }
          },
        });

        return new Response(readable, {
          headers: {
            'Content-Type': 'text/plain; charset=utf-8',
            'Cache-Control': 'no-cache, no-transform',
            'X-AI-Provider': 'groq',
            'X-AI-Model': selectedModelId,
          },
        });
      } catch (err) {
        const failure = toProviderError(err);
        console.error('Groq chat failed:', failure.reason);
        return createTextResponseStream(chatUnavailable(failure));
      }
    }

    // 2. Live BYOK Streaming with Google Gemini
    if (targetProvider === 'gemini' && effectiveApiKey) {
      try {
        const geminiContents = await formatGeminiContents(systemPrompt, messages);
        const geminiUrl = `https://generativelanguage.googleapis.com/v1beta/models/${selectedModelId}:streamGenerateContent?alt=sse&key=${effectiveApiKey}`;

        const geminiRes = await fetch(geminiUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            contents: geminiContents,
            generationConfig: {
              temperature: 0.6,
              maxOutputTokens: 2048,
            },
          }),
          signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
        });

        await assertProviderOk(geminiRes);

        const geminiBody = geminiRes.body;
        if (!geminiBody) throw new Error('No stream body from Gemini API');

        const encoder = new TextEncoder();
        const decoder = new TextDecoder();

        const readable = new ReadableStream({
          async start(controller) {
            const reader = geminiBody.getReader();
            let buffer = '';
            let answered = false;

            try {
              while (true) {
                const { value, done } = await reader.read();
                if (done) break;

                buffer += decoder.decode(value, { stream: true });
                const lines = buffer.split('\n');
                buffer = lines.pop() || '';

                for (const line of lines) {
                  const trimmed = line.trim();
                  if (!trimmed || !trimmed.startsWith('data:')) continue;
                  const dataStr = trimmed.slice(5).trim();

                  try {
                    const parsed = JSON.parse(dataStr);
                    const parts = parsed.candidates?.[0]?.content?.parts;
                    if (Array.isArray(parts)) {
                      for (const part of parts) {
                        if (part.text) {
                          answered = true;
                          controller.enqueue(encoder.encode(part.text));
                        }
                      }
                    }
                  } catch {
                    // Ignore transient SSE formatting
                  }
                }
              }
              // A blocked or failed answer arrives as a normal stream with no text in it.
              if (!answered) controller.enqueue(encoder.encode(chatUnavailable(new ProviderError('invalid_output'))));
              controller.close();
            } catch (streamErr) {
              console.error('Error reading Gemini stream:', streamErr);
              controller.error(streamErr);
            }
          },
        });

        return new Response(readable, {
          headers: {
            'Content-Type': 'text/plain; charset=utf-8',
            'Cache-Control': 'no-cache, no-transform',
            'X-AI-Provider': 'gemini',
            'X-AI-Model': selectedModelId,
          },
        });
      } catch (err) {
        const failure = toProviderError(err);
        console.error('Gemini chat failed:', failure.reason);
        return createTextResponseStream(chatUnavailable(failure));
      }
    }

    return createTextResponseStream(chatUnavailable(null));
  } catch (error: any) {
    console.error('Assistant chat route error:', error);
    return NextResponse.json(
      { error: error.message || 'Internal server error in Assistant chat' },
      { status: 500 }
    );
  }
}

/**
 * Sends a plain message in the form the chat expects
 */
function createTextResponseStream(text: string): Response {
  const encoder = new TextEncoder();
  const readable = new ReadableStream({
    async start(controller) {
      const chunkSize = 28;
      for (let i = 0; i < text.length; i += chunkSize) {
        const slice = text.slice(i, i + chunkSize);
        controller.enqueue(encoder.encode(slice));
        await new Promise((r) => setTimeout(r, 12));
      }
      controller.close();
    },
  });

  return new Response(readable, {
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'X-AI-Fallback': 'true',
    },
  });
}
