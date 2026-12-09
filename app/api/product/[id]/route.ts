import { NextResponse } from 'next/server';
import { prisma } from '../../../lib/prisma';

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

    if (product) {
      return NextResponse.json(
        {
          success: true,
          product,
        },
        {
          headers: {
            'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=300',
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
