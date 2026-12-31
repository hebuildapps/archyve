import { createHash } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { isWithinRateLimit } from '@/lib/cache/redis';
import { ENRICHMENT_CACHE } from '@/lib/enrichment/fetchCache';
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
    fetchStatuses([doi], ENRICHMENT_CACHE),
    arxivId ? fetchLatestArxivVersion(arxivId) : null,
  ]);
  return NextResponse.json({ status: statuses.get(doi), latestVersion });
}
