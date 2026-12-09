import { NextResponse } from 'next/server';
import { prisma } from '../../../lib/prisma';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    // Select only storefront fields (excludes admin audit/history blobs to cut payload & egress)
    const products = await prisma.product.findMany({
      where: {
        approvalStatus: 'approved',
        isAbandoned: false,
        inStock: true,
      },
      select: {
        id: true,
        nameEn: true,
        nameHi: true,
        descEn: true,
        descHi: true,
        price: true,
        unit: true,
        imageUrl: true,
        category: true,
        createdAt: true,
        inStock: true,
        code: true,
        design: true,
        location: true,
        brand: true,
        images: true,
        variants: true,
        priceRangePct: true,
        minPrice: true,
        maxPrice: true,
        isAbandoned: true,
        approvalStatus: true,
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 1000,
    });

    return NextResponse.json(
      {
        success: true,
        products,
        count: products.length,
      },
      {
        headers: {
          // Served from Vercel Edge CDN for 60s, stale-while-revalidate for 5m
          'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=300',
        },
      }
    );
  } catch (error: any) {
    console.error('Error fetching public products catalog:', error);
    return NextResponse.json(
      { success: false, error: error.message || 'Internal Server Error', products: [] },
      { status: 500 }
    );
  }
}
