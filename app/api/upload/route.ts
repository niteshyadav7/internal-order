import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { requireStaff } from '../../lib/apiAuth';
import { getAdminStorage } from '../../lib/firebaseAdmin';

export const dynamic = 'force-dynamic';

const ALLOWED_MIME_REGEX = /^image\/(png|jpeg|jpg|webp|gif)$/i;

function sanitizeFilename(filename?: string): string {
  return (filename || 'product')
    .replace(/\.[^.]+$/, '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 60) || 'img';
}

async function uploadToFirebaseStorage(
  buffer: Buffer,
  contentType: string,
  safeName: string
): Promise<{ url: string; storagePath: string } | null> {
  const bucketName =
    process.env.FIREBASE_STORAGE_BUCKET ||
    process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET;
  if (!bucketName) return null;

  const storage = getAdminStorage();
  const bucket = storage.bucket(bucketName);
  const ext = contentType.includes('webp')
    ? 'webp'
    : contentType.includes('png')
      ? 'png'
      : contentType.includes('gif')
        ? 'gif'
        : 'jpg';
  const folder = process.env.CLOUDINARY_FOLDER || 'balaji-products';
  const storagePath = `${folder}/${Date.now()}_${crypto.randomBytes(4).toString('hex')}_${safeName}.${ext}`;
  const downloadToken = crypto.randomUUID();

  const file = bucket.file(storagePath);
  await file.save(buffer, {
    resumable: false,
    contentType,
    metadata: {
      cacheControl: 'public, max-age=31536000',
      metadata: {
        firebaseStorageDownloadTokens: downloadToken,
      },
    },
  });

  const encodedPath = encodeURIComponent(storagePath);
  const url = `https://firebasestorage.googleapis.com/v0/b/${bucketName}/o/${encodedPath}?alt=media&token=${downloadToken}`;
  return { url, storagePath };
}

/**
 * Uploads an image (multipart binary File OR base64Data JSON):
 *  1) Primary: Cloudinary (signed REST API with f_auto,q_auto:good)
 *  2) Automatic Failover: Firebase Storage (Blaze backup) if Cloudinary is unavailable/quota-exceeded
 *     or when preferBackup=firebase is explicitly requested after a failed direct browser upload.
 *  3) Final fallback: inline base64 only if both Cloudinary and Firebase Storage are unconfigured.
 */
export async function POST(request: NextRequest) {
  const { error: authError } = await requireStaff(request);
  if (authError) return authError;

  try {
    const contentTypeHeader = request.headers.get('content-type') || '';
    let base64Data = '';
    let filename = 'product';
    let buffer: Buffer | null = null;
    let mimeType = 'image/webp';
    let preferBackup = false;

    if (contentTypeHeader.includes('multipart/form-data')) {
      const form = await request.formData();
      const file = form.get('file');
      const nameField = form.get('filename');
      const preferField = form.get('preferBackup');
      if (typeof nameField === 'string' && nameField.trim()) filename = nameField;
      preferBackup = preferField === 'firebase' || preferField === 'true';

      if (!(file instanceof Blob)) {
        return NextResponse.json(
          { success: false, error: 'file is required' },
          { status: 400 }
        );
      }

      mimeType = file.type || 'image/webp';
      if (!ALLOWED_MIME_REGEX.test(mimeType)) {
        return NextResponse.json(
          {
            success: false,
            error: 'Invalid file type: Only PNG, JPEG, WebP, or GIF images are allowed.',
          },
          { status: 400 }
        );
      }

      const arrayBuf = await file.arrayBuffer();
      if (arrayBuf.byteLength > 4_200_000) {
        return NextResponse.json(
          { success: false, error: 'Image is too large after compression (max 4 MB).' },
          { status: 413 }
        );
      }
      buffer = Buffer.from(arrayBuf);
      base64Data = `data:${mimeType};base64,${buffer.toString('base64')}`;
    } else {
      const json = await request.json();
      base64Data = json?.base64Data;
      filename = json?.filename || 'product';
      preferBackup = json?.preferBackup === 'firebase' || json?.preferBackup === true;

      if (!base64Data || typeof base64Data !== 'string') {
        return NextResponse.json(
          { success: false, error: 'base64Data is required' },
          { status: 400 }
        );
      }

      // If already a hosted HTTPS URL, return as-is
      if (/^https:\/\//i.test(base64Data)) {
        return NextResponse.json({ success: true, url: base64Data });
      }

      const dataMatch = base64Data.match(
        /^data:(image\/(?:png|jpeg|jpg|webp|gif));base64,(.+)$/i
      );
      if (!dataMatch) {
        return NextResponse.json(
          {
            success: false,
            error: 'Invalid file type: Only PNG, JPEG, WebP, or GIF images are allowed.',
          },
          { status: 400 }
        );
      }

      if (base64Data.length > 4_200_000) {
        return NextResponse.json(
          { success: false, error: 'Image is too large after compression (max 4 MB).' },
          { status: 413 }
        );
      }

      mimeType = dataMatch[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : dataMatch[1].toLowerCase();
      buffer = Buffer.from(dataMatch[2], 'base64');
    }

    const safeName = sanitizeFilename(filename);

    // 1. Primary: Cloudinary (unless caller explicitly requested Firebase failover)
    const cloudName = process.env.CLOUDINARY_CLOUD_NAME;
    const apiKey = process.env.CLOUDINARY_API_KEY;
    const apiSecret = process.env.CLOUDINARY_API_SECRET;
    const folder = process.env.CLOUDINARY_FOLDER || 'balaji-products';

    if (!preferBackup && cloudName && apiKey && apiSecret) {
      try {
        const timestamp = Math.floor(Date.now() / 1000);
        const publicId = `${Date.now()}_${safeName}`;
        const paramsToSign = `folder=${folder}&public_id=${publicId}&timestamp=${timestamp}`;
        const signature = crypto
          .createHash('sha1')
          .update(paramsToSign + apiSecret)
          .digest('hex');

        const formData = new FormData();
        formData.append('file', base64Data);
        formData.append('api_key', apiKey);
        formData.append('timestamp', String(timestamp));
        formData.append('folder', folder);
        formData.append('public_id', publicId);
        formData.append('signature', signature);

        const uploadRes = await fetch(
          `https://api.cloudinary.com/v1_1/${cloudName}/image/upload`,
          {
            method: 'POST',
            body: formData,
          }
        );

        const data = await uploadRes.json().catch(() => ({}));
        if (uploadRes.ok && data?.secure_url) {
          const optimizedUrl = (data.secure_url as string).replace(
            '/upload/',
            '/upload/f_auto,q_auto:good/'
          );
          return NextResponse.json({
            success: true,
            provider: 'cloudinary',
            url: optimizedUrl,
            publicId: data.public_id,
          });
        }
        console.warn('Cloudinary upload failed; failing over to Firebase Storage:', data);
      } catch (cloudErr) {
        console.warn('Cloudinary request threw; failing over to Firebase Storage:', cloudErr);
      }
    }

    // 2. Automatic Failover: Firebase Storage (Blaze backup)
    if (buffer) {
      try {
        const fbResult = await uploadToFirebaseStorage(buffer, mimeType, safeName);
        if (fbResult) {
          return NextResponse.json({
            success: true,
            provider: 'firebase',
            url: fbResult.url,
            storagePath: fbResult.storagePath,
          });
        }
      } catch (fbErr) {
        console.error('Firebase Storage failover failed:', fbErr);
      }
    }

    // 3. Last-resort fallback if neither Cloudinary nor Firebase Storage is configured
    if (!cloudName || !apiKey || !apiSecret) {
      return NextResponse.json({
        success: true,
        provider: 'inline',
        url: base64Data,
        fallback: true,
      });
    }

    return NextResponse.json(
      { success: false, error: 'Both Cloudinary and Firebase Storage uploads failed.' },
      { status: 502 }
    );
  } catch (error: unknown) {
    console.error('POST /api/upload error:', error);
    return NextResponse.json(
      {
        success: false,
        error: error instanceof Error ? error.message : 'Upload failed',
      },
      { status: 500 }
    );
  }
}
