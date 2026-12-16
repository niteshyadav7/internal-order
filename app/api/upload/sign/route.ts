import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { requireStaff } from '../../../lib/apiAuth';

export const dynamic = 'force-dynamic';

/**
 * Generates a short-lived signed Cloudinary upload payload (~150 bytes) so mobile
 * clients can upload compressed WebP Blobs directly to Cloudinary CDN in 1 hop
 * (zero Vercel image bandwidth, zero 4.5MB serverless body limit).
 */
export async function POST(request: NextRequest) {
  const { error: authError } = await requireStaff(request);
  if (authError) return authError;

  try {
    const body = await request.json().catch(() => ({}));
    const rawFilename = typeof body?.filename === 'string' ? body.filename : 'product';

    const cloudName = process.env.CLOUDINARY_CLOUD_NAME;
    const apiKey = process.env.CLOUDINARY_API_KEY;
    const apiSecret = process.env.CLOUDINARY_API_SECRET;
    const folder = process.env.CLOUDINARY_FOLDER || 'balaji-products';

    if (!cloudName || !apiKey || !apiSecret) {
      return NextResponse.json(
        {
          success: false,
          directAvailable: false,
          error: 'Cloudinary direct upload is not configured; use /api/upload fallback.',
        },
        { status: 503 }
      );
    }

    const timestamp = Math.floor(Date.now() / 1000);
    const safeName = rawFilename
      .replace(/\.[^.]+$/, '')
      .trim()
      .replace(/[^a-zA-Z0-9_-]/g, '_')
      .slice(0, 60);
    const randomSuffix = crypto.randomBytes(4).toString('hex');
    const publicId = `${Date.now()}_${randomSuffix}_${safeName || 'img'}`;

    const paramsToSign = `folder=${folder}&public_id=${publicId}&timestamp=${timestamp}`;
    const signature = crypto
      .createHash('sha1')
      .update(paramsToSign + apiSecret)
      .digest('hex');

    return NextResponse.json({
      success: true,
      directAvailable: true,
      cloudName,
      apiKey,
      folder,
      publicId,
      timestamp,
      signature,
      uploadUrl: `https://api.cloudinary.com/v1_1/${cloudName}/image/upload`,
    });
  } catch (error: unknown) {
    console.error('POST /api/upload/sign error:', error);
    return NextResponse.json(
      {
        success: false,
        error: error instanceof Error ? error.message : 'Failed to sign upload',
      },
      { status: 500 }
    );
  }
}
