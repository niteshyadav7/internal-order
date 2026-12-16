import { NextResponse } from 'next/server';
import { prisma } from '../../../../lib/prisma';
import { extractRawCoverUrl } from '../../../../lib/productMetadata';
import { transformImageUrl } from '../../../../lib/image';
import { canPubliclyViewProduct } from '../../../../lib/tempShare';

export const dynamic = 'force-dynamic';

/**
 * Same-origin proxy for a product's Cover Photo (images[0].url || imageUrl).
 * - Prevents CORS errors during client-side Web Share API ({ files }) and clipboard image copy.
 * - Serves a reliable WhatsApp-compatible JPEG/image for og:image metadata (even for base64 or Google Drive URLs).
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    if (!id) {
      return NextResponse.json({ error: 'Product ID is required' }, { status: 400 });
    }

    const { searchParams } = new URL(request.url);
    const token = searchParams.get('token');

    const decodedId = decodeURIComponent(id).trim();
    const upperCode = decodedId.toUpperCase();

    const product = await prisma.product.findFirst({
      where: {
        OR: [
          { id: decodedId },
          { code: decodedId },
          ...(upperCode !== decodedId ? [{ code: upperCode }] : []),
        ],
      },
      select: {
        id: true,
        imageUrl: true,
        images: true,
        approvalStatus: true,
        isAbandoned: true,
        tempShareToken: true,
        tempShareExpiresAt: true,
      },
    });

    if (!canPubliclyViewProduct(product, token) || !product) {
      return NextResponse.json({ error: 'Product not found' }, { status: 404 });
    }

    const rawCover = extractRawCoverUrl(product);
    if (!rawCover) {
      return NextResponse.json({ error: 'No cover image available' }, { status: 404 });
    }

    // Handle inline base64 image fallback stored directly in DB
    const dataUrlMatch = rawCover.match(/^data:(image\/(?:png|jpeg|jpg|webp|gif));base64,(.+)$/i);
    if (dataUrlMatch) {
      const mime = dataUrlMatch[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : dataUrlMatch[1].toLowerCase();
      const buffer = Buffer.from(dataUrlMatch[2], 'base64');
      return new NextResponse(buffer, {
        status: 200,
        headers: {
          'Content-Type': mime,
          'Cache-Control': 'public, s-maxage=3600, stale-while-revalidate=86400',
        },
      });
    }

    // Normalize remote URL (Cloudinary forced JPEG for WhatsApp compatibility; Drive/Dropbox transformed)
    let targetUrl = transformImageUrl(rawCover);
    if (
      targetUrl.startsWith('https://res.cloudinary.com/') &&
      targetUrl.includes('/upload/')
    ) {
      targetUrl = targetUrl
        .replace(/\/upload\/f_auto,q_auto(?::[a-z0-9_]+)?\//i, '/upload/')
        .replace('/upload/', '/upload/c_limit,w_1080,h_1080,f_jpg,q_85/');
    }

    if (!/^https:\/\//i.test(targetUrl)) {
      return NextResponse.json({ error: 'Unsupported image URL protocol' }, { status: 400 });
    }

    const upstream = await fetch(targetUrl, {
      redirect: 'follow',
      headers: {
        Accept: 'image/jpeg,image/png,image/webp,image/*;q=0.8',
      },
    });

    if (!upstream.ok) {
      return NextResponse.json(
        { error: 'Failed to load cover image' },
        { status: 502 }
      );
    }

    const contentType = upstream.headers.get('content-type') || 'image/jpeg';
    if (!contentType.toLowerCase().startsWith('image/')) {
      return NextResponse.json(
        { error: 'Upstream resource is not an image' },
        { status: 502 }
      );
    }

    const arrayBuffer = await upstream.arrayBuffer();
    return new NextResponse(arrayBuffer, {
      status: 200,
      headers: {
        'Content-Type': contentType,
        'Cache-Control': 'public, s-maxage=3600, stale-while-revalidate=86400',
      },
    });
  } catch (error) {
    console.error('GET /api/product/[id]/cover error:', error);
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
  }
}
