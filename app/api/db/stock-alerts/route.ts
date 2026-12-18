import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '../../../lib/prisma';
import { requireStaff } from '../../../lib/apiAuth';
import { jsonWithEtag } from '../../../lib/httpCache';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const { error: authError } = await requireStaff(request);
  if (authError) return authError;

  try {
    const alerts = await prisma.stockAlert.findMany({
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    return jsonWithEtag(request, { success: true, alerts });
  } catch (error: any) {
    console.error('GET /api/db/stock-alerts error:', error);
    return NextResponse.json({ success: false, error: error.message || 'Internal Server Error' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const { error: authError } = await requireStaff(request);
  if (authError) return authError;

  try {
    const body = await request.json();
    const alert = body.alert || body;
    const created = await prisma.stockAlert.create({
      data: {
        productId: alert.productId,
        productName: alert.productName,
        reportedByUid: alert.reportedByUid,
        reportedByName: alert.reportedByName,
        reason: alert.reason,
        resolved: false,
        createdAt: new Date().toISOString(),
      },
    });
    return NextResponse.json({ success: true, alert: created });
  } catch (error: any) {
    console.error('POST /api/db/stock-alerts error:', error);
    return NextResponse.json({ success: false, error: error.message || 'Internal Server Error' }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest) {
  const { error: authError } = await requireStaff(request);
  if (authError) return authError;

  try {
    const body = await request.json();
    const { id } = body;
    if (!id) {
      return NextResponse.json({ success: false, error: 'id is required' }, { status: 400 });
    }
    await prisma.stockAlert.update({
      where: { id },
      data: {
        resolved: true,
        resolvedAt: new Date().toISOString(),
      },
    });
    return NextResponse.json({ success: true });
  } catch (error: any) {
    console.error('PATCH /api/db/stock-alerts error:', error);
    return NextResponse.json({ success: false, error: error.message || 'Internal Server Error' }, { status: 500 });
  }
}
