import { NextResponse } from 'next/server';
import { getAdminDb } from '../../../lib/firebaseAdmin';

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
    const adminDb = getAdminDb();
    const productsRef = adminDb.collection('products');

    // 1. Try finding by Firestore Document ID
    try {
      const docRef = productsRef.doc(decodedId);
      const docSnap = await docRef.get();
      if (docSnap.exists) {
        const data = docSnap.data();
        return NextResponse.json({
          success: true,
          product: { id: docSnap.id, ...data }
        });
      }
    } catch (docErr) {
      // Document ID lookup error, proceed to fallback code lookups
    }

    // 2. Fallback: Search by exact product code (e.g. 'C503')
    const qCodeSnap = await productsRef.where('code', '==', decodedId).limit(1).get();
    if (!qCodeSnap.empty) {
      const firstDoc = qCodeSnap.docs[0];
      return NextResponse.json({
        success: true,
        product: { id: firstDoc.id, ...firstDoc.data() }
      });
    }

    // 3. Fallback: Try uppercase code
    const upperCode = decodedId.toUpperCase();
    if (upperCode !== decodedId) {
      const qUpperSnap = await productsRef.where('code', '==', upperCode).limit(1).get();
      if (!qUpperSnap.empty) {
        const firstDoc = qUpperSnap.docs[0];
        return NextResponse.json({
          success: true,
          product: { id: firstDoc.id, ...firstDoc.data() }
        });
      }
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
