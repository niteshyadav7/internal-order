import { NextResponse } from 'next/server';
import { getAdminDb } from '../../../lib/firebaseAdmin';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const adminDb = getAdminDb();
    const settingsDoc = await adminDb.collection('settings').doc('global').get();

    if (settingsDoc.exists) {
      return NextResponse.json({
        success: true,
        settings: settingsDoc.data()
      });
    }

    return NextResponse.json({
      success: true,
      settings: {
        priceRangePct: 5,
        categories: []
      }
    });
  } catch (error: any) {
    console.error('Error fetching public settings:', error);
    return NextResponse.json(
      { success: false, error: error.message || 'Internal Server Error' },
      { status: 500 }
    );
  }
}
