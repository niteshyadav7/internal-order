import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '../../../lib/prisma';
import { requireStaff } from '../../../lib/apiAuth';
import { normalizeBarcode } from '../../../lib/busyParser';
import type { StockCountEntry } from '../../../lib/stockOpsHelpers';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const { error: authError } = await requireStaff(request);
  if (authError) return authError;

  try {
    const sessions = await prisma.stockCountSession.findMany({
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    return NextResponse.json({ success: true, sessions });
  } catch (error: unknown) {
    console.error('GET /api/db/stock-counts error:', error);
    return NextResponse.json(
      {
        success: false,
        error: error instanceof Error ? error.message : 'Internal Server Error',
      },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  const { auth, error: authError } = await requireStaff(request);
  if (authError) return authError;

  try {
    const body = await request.json();
    const rawItems = Array.isArray(body?.items) ? (body.items as StockCountEntry[]) : [];
    const title =
      typeof body?.title === 'string' && body.title.trim()
        ? body.title.trim()
        : `Stock Count — ${new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })}`;
    const remark = typeof body?.remark === 'string' ? body.remark.trim() : '';
    const performer = body?.performer || {};

    if (rawItems.length === 0) {
      return NextResponse.json(
        { success: false, error: 'At least one counted barcode is required to save a session.' },
        { status: 400 }
      );
    }

    const now = new Date().toISOString();
    const sanitized: StockCountEntry[] = rawItems
      .map((it) => {
        const cleanBarcode = normalizeBarcode(it.barcode);
        if (!cleanBarcode) return null;
        return {
          barcode: cleanBarcode,
          nameEn: String(it.nameEn || `Item ${cleanBarcode}`).trim(),
          category: String(it.category || 'General').trim(),
          brand: String(it.brand || '').trim(),
          unit: String(it.unit || 'Pcs').trim(),
          price: Number(it.price) || 0,
          location: String(it.location || '').trim(),
          count: Math.max(0, Math.round(Number(it.count) || 0)),
          source:
            it.source === 'catalog' || it.source === 'busy' || it.source === 'unmatched'
              ? it.source
              : 'unmatched',
          remark: String(it.remark || '').trim(),
          lastScannedAt: it.lastScannedAt || now,
        };
      })
      .filter((x): x is StockCountEntry => x !== null);

    const totalSkus = sanitized.length;
    const totalPcs = sanitized.reduce((sum, it) => sum + it.count, 0);

    const countedByUid = String(performer.uid || auth.uid || 'staff');
    const countedByName = String(performer.name || auth.email || 'Staff');
    const countedByEmail = String(performer.email || auth.email || '');

    const session = await prisma.stockCountSession.create({
      data: {
        title,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        items: sanitized as any,
        totalSkus,
        totalPcs,
        remark,
        countedByUid,
        countedByName,
        countedByEmail,
        status: 'completed',
        createdAt: now,
        updatedAt: now,
      },
    });

    await prisma.activityLog
      .create({
        data: {
          action: 'SAVE_STOCK_COUNT_SESSION',
          performerUid: countedByUid,
          performerName: countedByName,
          performerEmail: countedByEmail,
          performerRole: String(performer.role || auth.role || 'staff'),
          details: `Saved physical stock count "${title}" (${totalSkus} barcodes, ${totalPcs} pcs)`,
          timestamp: now,
        },
      })
      .catch(() => {});

    return NextResponse.json({ success: true, session });
  } catch (error: unknown) {
    console.error('POST /api/db/stock-counts error:', error);
    return NextResponse.json(
      {
        success: false,
        error: error instanceof Error ? error.message : 'Internal Server Error',
      },
      { status: 500 }
    );
  }
}

export async function DELETE(request: NextRequest) {
  const { auth, error: authError } = await requireStaff(request);
  if (authError) return authError;

  if (!auth.isAdminCookie && auth.role !== 'admin') {
    return NextResponse.json(
      { success: false, error: 'Only Super Admin can delete saved stock count sessions.' },
      { status: 403 }
    );
  }

  try {
    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id')?.trim();
    if (!id) {
      return NextResponse.json({ success: false, error: 'id is required' }, { status: 400 });
    }
    await prisma.stockCountSession.delete({ where: { id } });
    return NextResponse.json({ success: true });
  } catch (error: unknown) {
    console.error('DELETE /api/db/stock-counts error:', error);
    return NextResponse.json(
      {
        success: false,
        error: error instanceof Error ? error.message : 'Internal Server Error',
      },
      { status: 500 }
    );
  }
}
