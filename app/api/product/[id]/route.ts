import { NextResponse } from 'next/server';
import { prisma } from '../../../lib/prisma';
import { canPubliclyViewProduct } from '../../../lib/tempShare';

export const dynamic = 'force-dynamic';

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    if (!id) {
      return NextResponse.json(
        { success: false, error: 'Product ID or Code is required' },
        { status: 400 }
      );
    }

    const { searchParams } = new URL(request.url);
    const token = searchParams.get('token');

    const decodedId = decodeURIComponent(id).trim();
    const upperCode = decodedId.toUpperCase();

    // Single DB query instead of 3 sequential roundtrips
    const product = await prisma.product.findFirst({
      where: {
        OR: [
          { id: decodedId },
          { code: decodedId },
          ...(upperCode !== decodedId ? [{ code: upperCode }] : []),
        ],
      },
    });

    if (product && canPubliclyViewProduct(product, token)) {
      const { tempShareToken: _hiddenToken, ...safeProduct } = product;
      return NextResponse.json(
        {
          success: true,
          product: safeProduct,
          isTempPreview: Boolean(product.approvalStatus && product.approvalStatus !== 'approved'),
        },
        {
          headers: {
            'Cache-Control': token
              ? 'private, max-age=30'
              : 'public, s-maxage=60, stale-while-revalidate=300',
          },
        }
      );
    }

    return NextResponse.json(
      { success: false, error: 'Product not found' },
      { status: 404 }
    );
  } catch (error: any) {
    console.error('Error fetching public product:', error);
    return NextResponse.json(
      { success: false, error: error.message || 'Internal Server Error' },
      { status: 500 }
    );
  }
}
