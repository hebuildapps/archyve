import { createHash } from 'node:crypto';

/** A code for one network address, to count its requests without keeping the address. Vercel sets this header itself. */
export function visitorOf(request: Request): string {
  const address = request.headers.get('x-forwarded-for')?.split(',')[0].trim() || 'unknown';
  return createHash('sha256').update(address).digest('hex').slice(0, 32);
}
