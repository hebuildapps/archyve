import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { isWithinRateLimit } from '@/lib/cache/redis';
import { uploadImageToS3, MAX_FILE_SIZE_BYTES, ALLOWED_MIME_TYPES } from '@/lib/aws/s3';

export const dynamic = 'force-dynamic';

const UPLOADS_PER_HOUR = 30;

async function userIdOf(token: string): Promise<string | null> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return null;
  const client = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data } = await client.auth.getUser(token);
  return data.user?.id ?? null;
}

export async function POST(req: NextRequest) {
  try {
    const token = req.headers.get('authorization')?.match(/^Bearer (\S+)$/)?.[1];
    const userId = token ? await userIdOf(token) : null;
    if (!userId) return NextResponse.json({ error: 'Sign in to attach an image.' }, { status: 401 });
    if (!(await isWithinRateLimit(`upload:${userId}`, UPLOADS_PER_HOUR, 3600))) {
      return NextResponse.json({ error: 'You have reached the limit of 30 images an hour.' }, { status: 429 });
    }

    const formData = await req.formData();
    const file = formData.get('file') as File | null;

    if (!file) {
      return NextResponse.json(
        { error: 'No file provided in form data' },
        { status: 400 }
      );
    }

    if (file.size > MAX_FILE_SIZE_BYTES) {
      return NextResponse.json(
        {
          error: `File size exceeds the 5MB limit (${(file.size / (1024 * 1024)).toFixed(2)}MB). Please upload a smaller image.`,
        },
        { status: 400 }
      );
    }

    const mime = file.type.toLowerCase();
    if (!ALLOWED_MIME_TYPES.includes(mime)) {
      return NextResponse.json(
        {
          error: `Unsupported file format "${file.type}". Only PNG, JPG, and JPEG images are supported.`,
        },
        { status: 400 }
      );
    }

    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    const isPng = buffer.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    const isJpeg = buffer.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]));
    if (!isPng && !isJpeg) {
      return NextResponse.json({ error: 'This file is not a PNG or JPEG image.' }, { status: 400 });
    }

    const uploadResult = await uploadImageToS3(buffer, file.name, mime);

    return NextResponse.json({
      success: true,
      ...uploadResult,
    });
  } catch (error: any) {
    console.error('Error handling assistant file upload to AWS S3:', error);
    return NextResponse.json(
      { error: error.message || 'Failed to upload image to AWS S3' },
      { status: 500 }
    );
  }
}
