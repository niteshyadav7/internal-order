import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { requireStaff } from '../../lib/apiAuth';

export const dynamic = 'force-dynamic';

/**
 * Uploads a base64 data URL image to Cloudinary (using signed REST API with
 * automatic f_auto,q_auto optimization so high-quality images take minimal space
 * and never fill up Supabase PostgreSQL).
 * Falls back to inline base64 only if Cloudinary env vars are not configured.
 */
export async function POST(request: NextRequest) {
  const { error: authError } = await requireStaff(request);
  if (authError) return authError;

  try {
    const { base64Data, filename } = await request.json();
    if (!base64Data || typeof base64Data !== 'string') {
      return NextResponse.json({ success: false, error: 'base64Data is required' }, { status: 400 });
    }

    // If it's already a hosted HTTPS URL, return as-is
    if (/^https:\/\//i.test(base64Data)) {
      return NextResponse.json({ success: true, url: base64Data });
    }

    // Strictly validate allowed image MIME types (blocks SVG/HTML/JS uploads)
    if (!/^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(base64Data)) {
      return NextResponse.json(
        { success: false, error: 'Invalid file type: Only PNG, JPEG, WebP, or GIF images are allowed.' },
        { status: 400 }
      );
    }

    // Enforce max payload size (~4 MB base64) to protect Vercel serverless memory
    if (base64Data.length > 4_200_000) {
      return NextResponse.json(
        { success: false, error: 'Image is too large after compression (max 4 MB).' },
        { status: 413 }
      );
    }

    const cloudName = process.env.CLOUDINARY_CLOUD_NAME;
    const apiKey = process.env.CLOUDINARY_API_KEY;
    const apiSecret = process.env.CLOUDINARY_API_SECRET;
    const folder = process.env.CLOUDINARY_FOLDER || 'balaji-products';

    if (!cloudName || !apiKey || !apiSecret) {
      console.warn('Cloudinary credentials incomplete in .env.local — falling back to inline base64.');
      return NextResponse.json({ success: true, url: base64Data, fallback: true });
    }

    const timestamp = Math.floor(Date.now() / 1000);
    const safeName = (filename || 'product')
      .replace(/\.[^.]+$/, '')
      .trim()
      .replace(/[^a-zA-Z0-9_-]/g, '_')
      .slice(0, 60);
    const publicId = `${Date.now()}_${safeName || 'img'}`;

    // Cloudinary signed upload signature (parameters sorted alphabetically)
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

    const data = await uploadRes.json();

    if (!uploadRes.ok || !data.secure_url) {
      console.error('Cloudinary upload failed:', data);
      return NextResponse.json(
        { success: false, error: data?.error?.message || 'Cloudinary upload failed' },
        { status: 500 }
      );
    }

    // Inject automatic format (WebP/AVIF) & high-quality compression into delivery URL
    const optimizedUrl = (data.secure_url as string).replace(
      '/upload/',
      '/upload/f_auto,q_auto:good/'
    );

    return NextResponse.json({
      success: true,
      url: optimizedUrl,
      publicId: data.public_id,
    });
  } catch (error: any) {
    console.error('POST /api/upload error:', error);
    return NextResponse.json({ success: false, error: error.message || 'Upload failed' }, { status: 500 });
  }
}
