import { createHash } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { isWithinRateLimit } from '@/lib/cache/redis';
import { fetchLatestArxivVersion, fetchStatuses } from '@/lib/integrity/status';
import { arxivIdFromDoi, bareDoi } from '@/lib/utils/doi';

const CHECKS_PER_HOUR = 120;

/** Retraction, correction and version facts for one paper. */
export async function GET(req: NextRequest) {
  const doi = bareDoi(req.nextUrl.searchParams.get('doi'));
  if (!doi || doi.length > 300) return NextResponse.json({ error: 'A DOI is required' }, { status: 400 });

  const ip = req.headers.get('x-forwarded-for')?.split(',')[0].trim() || 'unknown';
  const visitor = createHash('sha256').update(ip).digest('hex').slice(0, 32);
  if (!(await isWithinRateLimit(`status:${visitor}`, CHECKS_PER_HOUR, 3600))) {
    return NextResponse.json({ error: 'Too many checks. Please try again later.' }, { status: 429 });
  }

  const arxivId = arxivIdFromDoi(doi);
  const [statuses, latestVersion] = await Promise.all([
    // A kept answer would be served once more after it expires, which can hide a new retraction.
    fetchStatuses([doi], { cache: 'no-store' }),
    arxivId ? fetchLatestArxivVersion(arxivId) : null,
  ]);
  const status = statuses.get(doi)!;
  // A complete answer can be reused for an hour by every reader. One with a gap should be asked for again.
  const complete = status.crossref !== 'unavailable' && status.openalex !== 'unavailable';
  return NextResponse.json({ status, latestVersion }, { headers: { 'Cache-Control': complete ? 'public, s-maxage=3600' : 'no-store' } });
}
