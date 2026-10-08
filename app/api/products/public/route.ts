import { NextResponse } from 'next/server';
import { getAdminDb } from '../../../lib/firebaseAdmin';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const adminDb = getAdminDb();
    const productsRef = adminDb.collection('products');
    const snapshot = await productsRef.get();

    const products: any[] = [];
    snapshot.forEach((doc) => {
      const data = doc.data();
      // Only include approved products that are in stock and not abandoned
      if (
        data.inStock !== false &&
        !data.isAbandoned &&
        (!data.approvalStatus || data.approvalStatus === 'approved')
      ) {
        products.push({ id: doc.id, ...data });
      }
    });

    // Sort by creation date descending
    products.sort((a, b) => {
      const dateA = a.createdAt ? new Date(a.createdAt).getTime() : 0;
      const dateB = b.createdAt ? new Date(b.createdAt).getTime() : 0;
      return dateB - dateA;
    });

    return NextResponse.json({
      success: true,
      products,
      count: products.length
    });
  } catch (error: any) {
    console.error('Error fetching public products catalog:', error);
    return NextResponse.json(
      { success: false, error: error.message || 'Internal Server Error', products: [] },
      { status: 500 }
    );
  }
}
