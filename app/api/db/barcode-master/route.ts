import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '../../../lib/prisma';
import { requireStaff } from '../../../lib/apiAuth';
import { normalizeBarcode, getBarcodeLookupVariants } from '../../../lib/busyParser';
import { jsonWithEtag } from '../../../lib/httpCache';

export const dynamic = 'force-dynamic';

/**
 * Busy / Excel Master Barcode Database API (Staff/Admin only).
 * - GET ?code=<barcode>: O(1) lookup against BOTH existing products AND barcode_masters.
 * - GET ?stats=true / ?search=...: Admin summary & search view.
 * - POST: Chunked upsert of up to 500 Busy/Excel rows per request.
 * - DELETE: Delete single entry or clear all master entries (Admin only).
 */
export async function GET(request: NextRequest) {
  const { error: authError } = await requireStaff(request);
  if (authError) return authError;

  try {
    const { searchParams } = new URL(request.url);
    const rawCode = searchParams.get('code');
    const search = searchParams.get('search')?.trim() || '';
    const statsOnly = searchParams.get('stats') === 'true';
    const compact = searchParams.get('compact') === 'true';

    // 1. Instant Barcode Lookup (used by Quick Shoot camera scanner)
    if (rawCode !== null) {
      const code = normalizeBarcode(rawCode);
      if (!code) {
        return NextResponse.json(
          { success: false, error: 'code parameter is required' },
          { status: 400 }
        );
      }

      const variants = getBarcodeLookupVariants(rawCode);

      const [existingProduct, masterItem] = await Promise.all([
        prisma.product.findFirst({
          where: {
            OR: variants.map((v) => ({ code: v })),
          },
          select: {
            id: true,
            nameEn: true,
            nameHi: true,
            descEn: true,
            price: true,
            unit: true,
            imageUrl: true,
            images: true,
            variants: true,
            category: true,
            code: true,
            design: true,
            location: true,
            brand: true,
            priceRangePct: true,
            minPrice: true,
            maxPrice: true,
            approvalStatus: true,
            tempShareToken: true,
            tempShareExpiresAt: true,
            inStock: true,
            isAbandoned: true,
          },
        }),
        prisma.barcodeMaster.findFirst({
          where: {
            OR: variants.map((v) => ({ barcode: v })),
          },
        }),
      ]);

      return NextResponse.json({
        success: true,
        normalizedCode: code,
        found: Boolean(existingProduct || masterItem),
        existingProduct: existingProduct || null,
        masterItem: masterItem || null,
      });
    }

    // 2. Compact Local Dictionary Cache (used by Stock Count for 0ms local lookup)
    if (compact) {
      const compactItems = await prisma.barcodeMaster.findMany({
        select: {
          barcode: true,
          nameEn: true,
          category: true,
          brand: true,
          price: true,
          unit: true,
          location: true,
        },
        orderBy: { updatedAt: 'desc' },
        take: 10000,
      });
      return jsonWithEtag(
        request,
        { success: true, count: compactItems.length, items: compactItems },
        { cacheControl: 'private, max-age=120' }
      );
    }

    // 3. Stats / Admin Browser
    const totalCount = await prisma.barcodeMaster.count();
    if (statsOnly) {
      const latest = await prisma.barcodeMaster.findFirst({
        orderBy: { updatedAt: 'desc' },
        select: { updatedAt: true, source: true },
      });
      return NextResponse.json({
        success: true,
        totalCount,
        lastUpdatedAt: latest?.updatedAt || null,
      });
    }

    const items = await prisma.barcodeMaster.findMany({
      where: search
        ? {
            OR: [
              { barcode: { contains: search, mode: 'insensitive' } },
              { nameEn: { contains: search, mode: 'insensitive' } },
              { category: { contains: search, mode: 'insensitive' } },
              { brand: { contains: search, mode: 'insensitive' } },
            ],
          }
        : undefined,
      orderBy: { updatedAt: 'desc' },
      take: 100,
    });

    return NextResponse.json({
      success: true,
      totalCount,
      items,
    });
  } catch (error: unknown) {
    console.error('GET /api/db/barcode-master error:', error);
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
  const { error: authError } = await requireStaff(request);
  if (authError) return authError;

  try {
    const body = await request.json();
    const rawItems = Array.isArray(body?.items) ? body.items : [];
    const source = typeof body?.source === 'string' ? body.source : 'busy_import';

    if (rawItems.length === 0) {
      return NextResponse.json(
        { success: false, error: 'items array is required and cannot be empty' },
        { status: 400 }
      );
    }

    if (rawItems.length > 500) {
      return NextResponse.json(
        { success: false, error: 'Maximum 500 items per batch request. Please chunk uploads.' },
        { status: 400 }
      );
    }

    const now = new Date().toISOString();
    let upsertedCount = 0;

    // Run upserts in parallel micro-batches of 25 to avoid saturating Prisma pool
    const CHUNK_SIZE = 25;
    for (let i = 0; i < rawItems.length; i += CHUNK_SIZE) {
      const slice = rawItems.slice(i, i + CHUNK_SIZE);
      await Promise.all(
        slice.map(async (item: Record<string, unknown>) => {
          const barcode = normalizeBarcode(item?.barcode);
          if (!barcode) return;

          const nameEn = String(item?.nameEn || '').trim() || `Item ${barcode}`;
          const price = Number(item?.price) || 0;
          const mainRate =
            item?.mainRate !== undefined && item?.mainRate !== null && Number(item.mainRate) > 0
              ? Number(item.mainRate)
              : null;
          const category = String(item?.category || '').trim() || 'General';
          const unit = String(item?.unit || '').trim() || 'Pcs';

          await prisma.barcodeMaster.upsert({
            where: { barcode },
            create: {
              barcode,
              nameEn,
              nameHi: String(item?.nameHi || '').trim(),
              price,
              mainRate,
              category,
              brand: item?.brand ? String(item.brand).trim() : null,
              design: item?.design ? String(item.design).trim() : null,
              unit,
              location: item?.location ? String(item.location).trim() : null,
              descEn: String(item?.descEn || '').trim(),
              rawMeta: item?.rawMeta ?? undefined,
              source,
              createdAt: now,
              updatedAt: now,
            },
            update: {
              nameEn,
              ...(item?.nameHi ? { nameHi: String(item.nameHi).trim() } : {}),
              price,
              mainRate,
              category,
              brand: item?.brand ? String(item.brand).trim() : null,
              design: item?.design ? String(item.design).trim() : null,
              unit,
              ...(item?.location ? { location: String(item.location).trim() } : {}),
              ...(item?.descEn ? { descEn: String(item.descEn).trim() } : {}),
              ...(item?.rawMeta ? { rawMeta: item.rawMeta } : {}),
              source,
              updatedAt: now,
            },
          });
          upsertedCount++;
        })
      );
    }

    const totalCount = await prisma.barcodeMaster.count();
    return NextResponse.json({
      success: true,
      upsertedCount,
      totalCount,
    });
  } catch (error: unknown) {
    console.error('POST /api/db/barcode-master error:', error);
    return NextResponse.json(
      {
        success: false,
        error: error instanceof Error ? error.message : 'Failed to import barcode master data',
      },
      { status: 500 }
    );
  }
}

export async function DELETE(request: NextRequest) {
  const { auth, error: authError } = await requireStaff(request);
  if (authError) return authError;

  try {
    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id');
    const clearAll = searchParams.get('clearAll') === 'true';

    if (clearAll) {
      if (!auth.isAdminCookie && auth.role !== 'admin') {
        return NextResponse.json(
          { success: false, error: 'Only Admin can clear all master records.' },
          { status: 403 }
        );
      }
      const res = await prisma.barcodeMaster.deleteMany({});
      return NextResponse.json({ success: true, deletedCount: res.count });
    }

    if (!id) {
      return NextResponse.json({ success: false, error: 'id is required' }, { status: 400 });
    }

    await prisma.barcodeMaster.delete({ where: { id } });
    return NextResponse.json({ success: true });
  } catch (error: unknown) {
    console.error('DELETE /api/db/barcode-master error:', error);
    return NextResponse.json(
      {
        success: false,
        error: error instanceof Error ? error.message : 'Failed to delete record',
      },
      { status: 500 }
    );
  }
}
