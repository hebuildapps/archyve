import { createHash } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { askJson } from '@/lib/ai/askJson';
import { describeProviderError, toProviderError } from '@/lib/ai/providerError';
import { isWithinRateLimit } from '@/lib/cache/redis';
import { findPaperText } from '@/lib/fulltext/findText';
import { buildClaimPrompt, findPassages, readClaimAnswer } from '@/lib/integrity/claimPrompt';

export const maxDuration = 120;

const CHECKS_PER_HOUR = 60;
const MAX_CLAIMS = 6;
const MAX_CLAIM = 600;

const fail = (error: string, status: number) => NextResponse.json({ error }, { status });

/** Compares up to six claims with the text of the paper they cite, using the reader's own AI key. Nothing is stored. */
export async function POST(req: NextRequest) {
  const apiKey = req.headers.get('x-ai-key')?.trim();
  if (!apiKey) return fail('Add an AI key in Settings to check claims.', 401);
  const provider = req.headers.get('x-ai-provider') === 'groq' ? 'groq' : 'gemini';
  const model = req.headers.get('x-ai-model') || (provider === 'groq' ? 'openai/gpt-oss-120b' : 'gemini-3.5-flash');

  const ip = req.headers.get('x-forwarded-for')?.split(',')[0].trim() || 'unknown';
  const visitor = createHash('sha256').update(ip).digest('hex').slice(0, 32);
  if (!(await isWithinRateLimit(`claims:${visitor}`, CHECKS_PER_HOUR, 3600))) return fail('You have reached the limit of 60 checks an hour. Please try again later.', 429);

  const body = await req.json().catch(() => null);
  const claims: string[] = Array.isArray(body?.claims)
    ? body.claims.filter((claim: unknown): claim is string => typeof claim === 'string').map((claim: string) => claim.replace(/\s+/g, ' ').trim()).filter(Boolean) : [];
  if (typeof body?.paper !== 'string' || !body.paper.trim()) return fail('Enter the link or DOI of the cited paper.', 400);
  if (claims.length === 0) return fail('Enter at least one sentence to check.', 400);
  if (claims.length > MAX_CLAIMS) return fail(`Check at most ${MAX_CLAIMS} sentences at a time.`, 400);
  if (claims.some((claim) => claim.length > MAX_CLAIM)) return fail(`Keep each sentence under ${MAX_CLAIM} characters.`, 400);

  const paper = await findPaperText(body.paper);
  if (paper === 'not_a_paper') return fail('No DOI, arXiv ID or PubMed Central ID was found in this link. Paste the DOI of the paper.', 422);
  if (paper === 'not_available') return fail('The text of this paper is not openly available from arXiv or Europe PMC, so the claim cannot be checked here.', 422);

  const passages = findPassages(paper, claims);
  try {
    const answer = await askJson(provider, apiKey, model, buildClaimPrompt(claims, passages, paper.title), 600 + 370 * claims.length);
    return NextResponse.json({
      paper: { title: paper.title, url: paper.url, doi: paper.doi, read: paper.read, readAll: paper.read === 'full_text' && passages.length >= paper.passages.length + paper.tables.length },
      results: readClaimAnswer(answer, claims, passages, paper.url),
    }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    const failure = toProviderError(error);
    console.error('Claim check failed:', failure.reason);
    return fail(failure.reason === 'invalid_output' ? 'The AI model gave no usable answer. Please try again.' : describeProviderError(failure), 502);
  }
}
