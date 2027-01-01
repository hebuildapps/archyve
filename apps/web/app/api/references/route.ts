import { createHash } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { isWithinRateLimit } from '@/lib/cache/redis';
import { parseReferences } from '@/lib/integrity/bibliography';
import { checkReferences } from '@/lib/integrity/checkReferences';

export const maxDuration = 180;

const CHECKS_PER_HOUR = 10;
const MAX_CHARACTERS = 400_000;
const MAX_REFERENCES = 300;
/** Leaves time to send what is known before the server stops the request at `maxDuration`. */
const ANSWER_WITHIN = 165;

const fail = (error: string, status: number) => NextResponse.json({ error }, { status });

/** Checks a reference list. The list is held in memory for the request only and is never stored or logged. */
export async function POST(req: NextRequest) {
  const ip = req.headers.get('x-forwarded-for')?.split(',')[0].trim() || 'unknown';
  const visitor = createHash('sha256').update(ip).digest('hex').slice(0, 32);
  if (!(await isWithinRateLimit(`references:${visitor}`, CHECKS_PER_HOUR, 3600))) {
    return fail('You have reached the limit of 10 checks an hour. Please try again later.', 429);
  }

  const body = await req.json().catch(() => null);
  if (typeof body?.text !== 'string' || !body.text.trim()) return fail('Paste a reference list or choose a file.', 400);
  if (body.text.length > MAX_CHARACTERS) return fail('This file is too large. The limit is 400,000 characters.', 413);
  const references = parseReferences(body.text);
  if (references.length === 0) return fail('No references were found in this text.', 422);
  if (references.length > MAX_REFERENCES) {
    return fail(`This list has ${references.length} references. The limit is ${MAX_REFERENCES} at a time.`, 413);
  }

  const encoder = new TextEncoder();
  let open = true;
  const stream = new ReadableStream({
    async start(controller) {
      const send = (event: object) => { if (open) controller.enqueue(encoder.encode(JSON.stringify(event) + '\n')); };
      try {
        send({ type: 'progress', done: 0, total: 0 });
        const started = Date.now();
        // Nobody is waiting once the reader has left, so the rest of the work is skipped.
        const secondsLeft = () => (open ? ANSWER_WITHIN - (Date.now() - started) / 1000 : 0);
        const checked = await checkReferences(references, (done, total) => send({ type: 'progress', done, total }), secondsLeft);
        send({ type: 'result', references: checked });
      } catch (error) {
        console.error('Reference check failed:', error instanceof Error ? error.name : 'unknown');
        send({ type: 'error', message: 'The check could not be completed. Please try again.' });
      }
      if (open) controller.close();
    },
    cancel() { open = false; },
  });
  return new Response(stream, { headers: { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store' } });
}
