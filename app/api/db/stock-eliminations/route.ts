import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '../../../lib/prisma';
import { requireStaff } from '../../../lib/apiAuth';
import {
  applyEliminationItemsToProduct,
  type StockEliminationItem,
} from '../../../lib/stockOpsHelpers';
import { normalizeBarcode } from '../../../lib/busyParser';

export const dynamic = 'force-dynamic';

function isApprover(auth: { isAdminCookie: boolean; role: string | null }): boolean {
  return Boolean(auth.isAdminCookie || auth.role === 'admin');
}

async function executeEliminationBatch(
  items: StockEliminationItem[],
  reason: string,
  nowIso: string
): Promise<{
  updatedProducts: number;
  eliminatedVariants: number;
  skippedProducts: number;
}> {
  // Group items by productId so multiple design entries for the same product update in 1 write
  const grouped = new Map<
    string,
    { fullProduct: boolean; targetDesigns: Set<string>; remarks: string[] }
  >();

  for (const item of items) {
    if (!item?.productId) continue;
    let bucket = grouped.get(item.productId);
    if (!bucket) {
      bucket = { fullProduct: false, targetDesigns: new Set<string>(), remarks: [] };
      grouped.set(item.productId, bucket);
    }
    if (item.scope === 'product' || !item.variantDesignNos || item.variantDesignNos.length === 0) {
      bucket.fullProduct = true;
    } else {
      item.variantDesignNos.forEach((d) => {
        const clean = String(d || '').trim();
        if (clean) bucket!.targetDesigns.add(clean);
      });
    }
    if (item.itemRemark?.trim()) {
      bucket.remarks.push(item.itemRemark.trim());
    }
  }

  let updatedProducts = 0;
  let eliminatedVariants = 0;
  let skippedProducts = 0;

  for (const [productId, group] of grouped.entries()) {
    const existing = await prisma.product.findUnique({ where: { id: productId } });
    if (!existing) {
      skippedProducts++;
      continue;
    }

    const itemReason = [reason.trim(), ...group.remarks]
      .filter(Boolean)
      .join(' • ')
      .slice(0, 240);

    const outcome = applyEliminationItemsToProduct(
      existing,
      Array.from(group.targetDesigns),
      group.fullProduct,
      itemReason || 'Eliminated via Scan Approval',
      nowIso
    );

    if (!outcome.changed) {
      skippedProducts++;
      continue;
    }

    await prisma.product.update({
      where: { id: productId },
      data: {
        inStock: outcome.updateData.inStock,
        isAbandoned: outcome.updateData.isAbandoned,
        abandonedAt: outcome.updateData.abandonedAt,
        abandonedReason: outcome.updateData.abandonedReason,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        variants: outcome.updateData.variants as any,
      },
    });

    updatedProducts++;
    eliminatedVariants += outcome.eliminatedVariantsCount;
  }

  return { updatedProducts, eliminatedVariants, skippedProducts };
}

export async function GET(request: NextRequest) {
  const { error: authError } = await requireStaff(request);
  if (authError) return authError;

  try {
    const { searchParams } = new URL(request.url);
    const status = searchParams.get('status') || 'all';
    const countOnly = searchParams.get('countOnly') === 'true';

    const pendingCount = await prisma.stockEliminationRequest.count({
      where: { status: 'pending' },
    });

    if (countOnly) {
      return NextResponse.json({ success: true, pendingCount });
    }

    const requests = await prisma.stockEliminationRequest.findMany({
      where: status !== 'all' ? { status } : undefined,
      orderBy: { createdAt: 'desc' },
      take: 100,
    });

    return NextResponse.json({
      success: true,
      pendingCount,
      requests,
    });
  } catch (error: unknown) {
    console.error('GET /api/db/stock-eliminations error:', error);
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
    const rawItems = Array.isArray(body?.items) ? (body.items as StockEliminationItem[]) : [];
    const remark = typeof body?.remark === 'string' ? body.remark.trim() : '';
    const autoApprove = Boolean(body?.autoApprove) && isApprover(auth);
    const performer = body?.performer || {};

    if (rawItems.length === 0) {
      return NextResponse.json(
        { success: false, error: 'At least one item is required to submit an elimination request.' },
        { status: 400 }
      );
    }

    const sanitizedItems: StockEliminationItem[] = rawItems
      .filter((it) => it && typeof it.productId === 'string' && it.productId.trim())
      .map((it, idx) => ({
        key: it.key || `${it.productId}_${idx}`,
        productId: it.productId.trim(),
        code: normalizeBarcode(it.code || ''),
        productName: String(it.productName || 'Product').trim(),
        imageUrl: it.imageUrl || undefined,
        category: it.category || undefined,
        location: it.location || undefined,
        scope: it.scope === 'product' ? 'product' : 'variants',
        variantDesignNos: Array.isArray(it.variantDesignNos)
          ? it.variantDesignNos.map((d) => String(d || '').trim()).filter(Boolean)
          : [],
        itemRemark: typeof it.itemRemark === 'string' ? it.itemRemark.trim() : '',
      }));

    if (sanitizedItems.length === 0) {
      return NextResponse.json(
        { success: false, error: 'No valid products found in submission.' },
        { status: 400 }
      );
    }

    const now = new Date().toISOString();
    const submittedByUid = String(performer.uid || auth.uid || 'staff');
    const submittedByName = String(performer.name || auth.email || 'Staff');
    const submittedByEmail = String(performer.email || auth.email || '');
    const submittedByRole = String(performer.role || auth.role || 'salesman');

    let eliminatedSummary = null;
    if (autoApprove) {
      eliminatedSummary = await executeEliminationBatch(
        sanitizedItems,
        remark ? `Admin Direct Elimination: ${remark}` : 'Admin Direct Elimination',
        now
      );
    }

    const created = await prisma.stockEliminationRequest.create({
      data: {
        status: autoApprove ? 'approved' : 'pending',
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        items: sanitizedItems as any,
        remark,
        submittedByUid,
        submittedByName,
        submittedByEmail,
        submittedByRole,
        adminComment: autoApprove ? remark || 'Direct elimination by Admin' : null,
        reviewedByUid: autoApprove ? submittedByUid : null,
        reviewedByName: autoApprove ? submittedByName : null,
        reviewedAt: autoApprove ? now : null,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        eliminatedSummary: (eliminatedSummary ?? undefined) as any,
        createdAt: now,
        updatedAt: now,
      },
    });

    await prisma.activityLog
      .create({
        data: {
          action: autoApprove ? 'DIRECT_STOCK_ELIMINATION' : 'SUBMIT_STOCK_ELIMINATION',
          performerUid: submittedByUid,
          performerName: submittedByName,
          performerEmail: submittedByEmail,
          performerRole: submittedByRole,
          details: autoApprove
            ? `Direct eliminated ${sanitizedItems.length} item(s)${remark ? ` — ${remark}` : ''}`
            : `Submitted ${sanitizedItems.length} item(s) for stock elimination approval${remark ? ` — ${remark}` : ''}`,
          timestamp: now,
        },
      })
      .catch(() => {});

    return NextResponse.json({
      success: true,
      request: created,
      eliminatedSummary,
    });
  } catch (error: unknown) {
    console.error('POST /api/db/stock-eliminations error:', error);
    return NextResponse.json(
      {
        success: false,
        error: error instanceof Error ? error.message : 'Internal Server Error',
      },
      { status: 500 }
    );
  }
}

export async function PATCH(request: NextRequest) {
  const { auth, error: authError } = await requireStaff(request);
  if (authError) return authError;

  if (!isApprover(auth)) {
    return NextResponse.json(
      { success: false, error: 'Only Super Admin can approve or reject stock eliminations.' },
      { status: 403 }
    );
  }

  try {
    const body = await request.json();
    const id = typeof body?.id === 'string' ? body.id.trim() : '';
    const action = body?.action;
    const adminComment = typeof body?.adminComment === 'string' ? body.adminComment.trim() : '';
    const approvedItemKeys: string[] | null = Array.isArray(body?.approvedItemKeys)
      ? body.approvedItemKeys.map(String)
      : null;
    const reviewer = body?.reviewer || {};

    if (!id || (action !== 'approve' && action !== 'reject')) {
      return NextResponse.json(
        { success: false, error: 'id and action ("approve" | "reject") are required.' },
        { status: 400 }
      );
    }

    const existing = await prisma.stockEliminationRequest.findUnique({ where: { id } });
    if (!existing) {
      return NextResponse.json(
        { success: false, error: 'Elimination request not found.' },
        { status: 404 }
      );
    }
    if (existing.status !== 'pending') {
      return NextResponse.json(
        { success: false, error: `Request is already ${existing.status}.` },
        { status: 409 }
      );
    }

    const now = new Date().toISOString();
    const reviewedByUid = String(reviewer.uid || auth.uid || 'admin');
    const reviewedByName = String(reviewer.name || auth.email || 'Admin');
    const reviewedByEmail = String(reviewer.email || auth.email || '');

    if (action === 'reject') {
      const updated = await prisma.stockEliminationRequest.update({
        where: { id },
        data: {
          status: 'rejected',
          adminComment: adminComment || 'Rejected by Admin',
          reviewedByUid,
          reviewedByName,
          reviewedAt: now,
          updatedAt: now,
        },
      });

      await prisma.activityLog
        .create({
          data: {
            action: 'REJECT_STOCK_ELIMINATION',
            performerUid: reviewedByUid,
            performerName: reviewedByName,
            performerEmail: reviewedByEmail,
            performerRole: 'admin',
            details: `Rejected stock elimination request from ${existing.submittedByName}${adminComment ? ` — ${adminComment}` : ''}`,
            timestamp: now,
          },
        })
        .catch(() => {});

      return NextResponse.json({ success: true, request: updated });
    }

    // Approve & Execute Stock Elimination
    const allItems = Array.isArray(existing.items)
      ? (existing.items as unknown as StockEliminationItem[])
      : [];
    const itemsToApply = approvedItemKeys
      ? allItems.filter((it) => approvedItemKeys.includes(it.key))
      : allItems;

    if (itemsToApply.length === 0) {
      return NextResponse.json(
        { success: false, error: 'Select at least one item to approve & eliminate.' },
        { status: 400 }
      );
    }

    const combinedReason = [
      'Eliminated via Scan Approval',
      existing.remark,
      adminComment,
    ]
      .filter(Boolean)
      .join(' — ');

    const summary = await executeEliminationBatch(itemsToApply, combinedReason, now);

    const updated = await prisma.stockEliminationRequest.update({
      where: { id },
      data: {
        status: 'approved',
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        items: itemsToApply as any,
        adminComment: adminComment || null,
        reviewedByUid,
        reviewedByName,
        reviewedAt: now,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        eliminatedSummary: summary as any,
        updatedAt: now,
      },
    });

    await prisma.activityLog
      .create({
        data: {
          action: 'APPROVE_STOCK_ELIMINATION',
          performerUid: reviewedByUid,
          performerName: reviewedByName,
          performerEmail: reviewedByEmail,
          performerRole: 'admin',
          details: `Approved elimination from ${existing.submittedByName}: ${summary.updatedProducts} product(s), ${summary.eliminatedVariants} design(s) eliminated${adminComment ? ` — ${adminComment}` : ''}`,
          timestamp: now,
        },
      })
      .catch(() => {});

    return NextResponse.json({
      success: true,
      request: updated,
      eliminatedSummary: summary,
    });
  } catch (error: unknown) {
    console.error('PATCH /api/db/stock-eliminations error:', error);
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

  if (!isApprover(auth)) {
    return NextResponse.json(
      { success: false, error: 'Only Super Admin can delete stock elimination history.' },
      { status: 403 }
    );
  }

  try {
    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id')?.trim();
    if (!id) {
      return NextResponse.json({ success: false, error: 'id is required' }, { status: 400 });
    }
    await prisma.stockEliminationRequest.delete({ where: { id } });
    return NextResponse.json({ success: true });
  } catch (error: unknown) {
    console.error('DELETE /api/db/stock-eliminations error:', error);
    return NextResponse.json(
      {
        success: false,
        error: error instanceof Error ? error.message : 'Internal Server Error',
      },
      { status: 500 }
    );
  }
}
