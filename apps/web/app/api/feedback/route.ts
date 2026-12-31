import { createHash } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { isWithinRateLimit } from '@/lib/cache/redis';
import { storeFeedback } from '@/lib/db/supabase';

const MAX_SCREENSHOT_BYTES = 3 * 1024 * 1024;
const MAX_PAPER_URL_LENGTH = 2048;
const REPORTS_PER_HOUR = 5;

const fail = (error: string, status: number) => NextResponse.json({ error }, { status });

export async function POST(req: NextRequest) {
  const ip = req.headers.get('x-forwarded-for')?.split(',')[0].trim() || 'unknown';
  const visitor = createHash('sha256').update(ip).digest('hex').slice(0, 32);
  if (!(await isWithinRateLimit(`feedback:${visitor}`, REPORTS_PER_HOUR, 3600))) {
    return fail('Too many reports. Please try again later.', 429);
  }

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return fail('Invalid request format', 400);
  }

  const paperUrl = form.get('paperUrl');
  if (typeof paperUrl !== 'string' || !paperUrl.trim() || paperUrl.length > MAX_PAPER_URL_LENGTH) {
    return fail('A paper link is required', 400);
  }

  let screenshot: Uint8Array | null = null;
  const file = form.get('screenshot');
  if (file instanceof File) {
    if (file.size > MAX_SCREENSHOT_BYTES) return fail('Screenshot is too large', 413);
    screenshot = new Uint8Array(await file.arrayBuffer());
    const isJpeg = screenshot[0] === 0xff && screenshot[1] === 0xd8 && screenshot[2] === 0xff;
    if (!isJpeg) return fail('Screenshot must be a JPEG image', 400);
  }

  const saved = await storeFeedback(
    {
      paperUrl: paperUrl.trim(),
      errorMessage: String(form.get('errorMessage') ?? '').slice(0, 1000),
      userAgent: (req.headers.get('user-agent') ?? '').slice(0, 500),
    },
    screenshot
  );
  return saved ? NextResponse.json({ success: true }) : fail('Could not send feedback', 503);
}
