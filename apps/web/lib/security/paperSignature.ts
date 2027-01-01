import { createHmac, timingSafeEqual } from 'node:crypto';
import { NormalizedPaper, NormalizedPaperSchema } from '@archyve/shared';

/**
 * The lookup sends a checked paper to the browser, and the browser sends it back to start an assessment.
 * The signature shows that nothing was changed on the way, because the assessment is saved for every reader.
 * The key never leaves the server. Saving needs the same secret, so without it nothing can be saved anyway.
 */
function sign(paper: NormalizedPaper): Buffer | null {
  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!secret) return null;
  // Parsing puts the fields in a fixed order and drops any others.
  const parsed = NormalizedPaperSchema.safeParse(paper);
  if (!parsed.success) return null;
  const text = JSON.stringify(parsed.data);
  return createHmac('sha256', createHmac('sha256', secret).update('archyve-checked-paper').digest()).update(text).digest();
}

export function signPaper(paper: NormalizedPaper): NormalizedPaper & { signature?: string } {
  // Sent as JSON, where undefined fields disappear, so sign what will arrive.
  const sent = JSON.parse(JSON.stringify(paper)) as NormalizedPaper;
  const signature = sign(sent);
  return signature ? { ...sent, signature: signature.toString('base64url') } : sent;
}

export function isSignedPaper(paper: NormalizedPaper, signature: unknown): boolean {
  const expected = sign(paper);
  if (!expected || typeof signature !== 'string') return false;
  const given = Buffer.from(signature, 'base64url');
  return given.length === expected.length && timingSafeEqual(given, expected);
}
