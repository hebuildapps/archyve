import { S3Client, PutObjectCommand } from '@aws-sdk/client-s3';

export const MAX_FILE_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB
export const ALLOWED_MIME_TYPES = ['image/png', 'image/jpeg', 'image/jpg'];

export function isS3Configured(): boolean {
  const hasKeys = Boolean(
    (process.env.AWS_ACCESS_KEY_ID || process.env.S3_ACCESS_KEY_ID) &&
    (process.env.AWS_SECRET_ACCESS_KEY || process.env.S3_SECRET_ACCESS_KEY)
  );
  const hasBucket = Boolean(
    process.env.AWS_S3_BUCKET_NAME ||
    process.env.S3_BUCKET_NAME ||
    process.env.R2_BUCKET_NAME
  );
  return hasKeys && hasBucket;
}

export function getS3Client(): S3Client {
  const region = process.env.AWS_REGION || process.env.S3_REGION || 'auto';
  const endpoint =
    process.env.S3_ENDPOINT ||
    process.env.AWS_S3_ENDPOINT ||
    process.env.R2_ENDPOINT;

  const credentials: {
    accessKeyId: string;
    secretAccessKey: string;
    sessionToken?: string;
  } = {
    accessKeyId:
      process.env.AWS_ACCESS_KEY_ID || process.env.S3_ACCESS_KEY_ID || '',
    secretAccessKey:
      process.env.AWS_SECRET_ACCESS_KEY ||
      process.env.S3_SECRET_ACCESS_KEY ||
      '',
  };

  if (process.env.AWS_SESSION_TOKEN) {
    credentials.sessionToken = process.env.AWS_SESSION_TOKEN;
  }

  return new S3Client({
    region,
    endpoint: endpoint || undefined,
    credentials,
    // Required for Cloudflare R2 and non-AWS S3 endpoints
    forcePathStyle: Boolean(endpoint),
  });
}

export interface S3UploadResult {
  s3Url: string;
  s3Key: string;
  bucket: string;
  filename: string;
  size: number;
  mimeType: string;
  isMockFallback?: boolean;
}

function bucketName(): string {
  return process.env.AWS_S3_BUCKET_NAME || process.env.S3_BUCKET_NAME || process.env.R2_BUCKET_NAME || 'archyve-assistant-uploads';
}

/** Public address that uploaded images are read from. */
function uploadBaseUrl(bucket: string): string {
  const domain = process.env.S3_PUBLIC_URL || process.env.R2_PUBLIC_URL || process.env.NEXT_PUBLIC_S3_URL;
  if (domain) return domain.replace(/\/$/, '');
  const endpoint = process.env.S3_ENDPOINT || process.env.AWS_S3_ENDPOINT || process.env.R2_ENDPOINT;
  if (endpoint) return `${endpoint.replace(/\/$/, '')}/${bucket}`;
  return `https://${bucket}.s3.${process.env.AWS_REGION || process.env.S3_REGION || 'auto'}.amazonaws.com`;
}

/** Whether an address is an image uploaded through this site, so the server never fetches one a caller made up. */
export function isUploadedImage(url: string): boolean {
  if (!isS3Configured()) return false;
  try {
    const wanted = new URL(url);
    const base = new URL(`${uploadBaseUrl(bucketName())}/archyve-assistant/`);
    return wanted.origin === base.origin && wanted.pathname.startsWith(base.pathname);
  } catch {
    return false;
  }
}

/**
 * Uploads an image to AWS S3 bucket.
 * If AWS S3 credentials are not yet configured in the environment,
 * returns a safe fallback object so local demo flows remain functional.
 */
export async function uploadImageToS3(
  buffer: Buffer,
  originalFilename: string,
  mimeType: string
): Promise<S3UploadResult> {
  const size = buffer.length;

  if (size > MAX_FILE_SIZE_BYTES) {
    throw new Error(`File size (${(size / (1024 * 1024)).toFixed(2)}MB) exceeds maximum allowed limit of 5MB.`);
  }

  const normalizedMime = mimeType.toLowerCase();
  if (!ALLOWED_MIME_TYPES.includes(normalizedMime)) {
    throw new Error(`Invalid file type "${mimeType}". Only PNG and JPEG/JPG images are allowed.`);
  }

  const cleanFilename = originalFilename.replace(/[^a-zA-Z0-9.-]/g, '_');
  const s3Key = `archyve-assistant/${crypto.randomUUID()}-${cleanFilename}`;
  const bucket = bucketName();
  if (!isS3Configured()) {
    console.warn(
      '[S3 / R2] S3 credentials or bucket name not detected in environment. Using base64 fallback mode.'
    );
    const base64Data = buffer.toString('base64');
    return {
      s3Url: `data:${normalizedMime};base64,${base64Data}`,
      s3Key,
      bucket,
      filename: originalFilename,
      size,
      mimeType: normalizedMime,
      isMockFallback: true,
    };
  }

  const client = getS3Client();
  const command = new PutObjectCommand({
    Bucket: bucket,
    Key: s3Key,
    Body: buffer,
    ContentType: normalizedMime,
    Metadata: {
      'uploaded-by': 'archyve-assistant',
      'original-name': cleanFilename,
    },
  });

  await client.send(command);

  const s3Url = `${uploadBaseUrl(bucket)}/${s3Key}`;

  return {
    s3Url,
    s3Key,
    bucket,
    filename: originalFilename,
    size,
    mimeType: normalizedMime,
    isMockFallback: false,
  };
}
