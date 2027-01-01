import { createHmac, timingSafeEqual } from 'node:crypto';
import { NormalizedPaper, NormalizedPaperSchema } from '@archyve/shared';

/** Long enough for a tab left open overnight. */
const VALID_FOR = 24 * 3600_000;

/**
 * The lookup sends a checked paper to the browser, and the browser sends it back to start an assessment.
 * The signature shows that nothing was changed on the way, because the assessment is saved for every reader.
 * The key never leaves the server. Saving needs the same secret, so without it nothing can be saved anyway.
 */
function sign(paper: NormalizedPaper, expires: number): Buffer | null {
  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!secret) return null;
  // Parsing puts the fields in a fixed order and drops any others.
  const parsed = NormalizedPaperSchema.safeParse(paper);
  if (!parsed.success) return null;
  const text = JSON.stringify([expires, parsed.data]);
  return createHmac('sha256', createHmac('sha256', secret).update('archyve-checked-paper').digest()).update(text).digest();
}

export function signPaper(paper: NormalizedPaper): NormalizedPaper & { signature?: string } {
  // Sent as JSON, where undefined fields disappear, so sign what will arrive.
  const sent = JSON.parse(JSON.stringify(paper)) as NormalizedPaper;
  const expires = Date.now() + VALID_FOR;
  const signature = sign(sent, expires);
  return signature ? { ...sent, signature: `${expires}.${signature.toString('base64url')}` } : sent;
}

export function isSignedPaper(paper: NormalizedPaper, signature: unknown): boolean {
  const [, expires, code] = typeof signature === 'string' ? signature.match(/^(\d{13})\.([\w-]{43})$/) ?? [] : [];
  if (!expires || Number(expires) < Date.now()) return false;
  const expected = sign(paper, Number(expires));
  if (!expected) return false;
  const given = Buffer.from(code, 'base64url');
  return given.length === expected.length && timingSafeEqual(given, expected);
}
