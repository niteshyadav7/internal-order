import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { prisma } from '../../../lib/prisma';
import { requireStaff } from '../../../lib/apiAuth';
import { buildTempShareExpiryIso } from '../../../lib/tempShare';
import { normalizeBarcode, getBarcodeLookupVariants } from '../../../lib/busyParser';

export const dynamic = 'force-dynamic';

function serializeProduct(p: any) {
  if (!p) return null;
  const out: any = {
    id: p.id,
    nameEn: p.nameEn,
    nameHi: p.nameHi,
    descEn: p.descEn,
    descHi: p.descHi,
    price: p.price,
    unit: p.unit,
    imageUrl: p.imageUrl,
    category: p.category,
    createdAt: p.createdAt,
    inStock: p.inStock,
    isAbandoned: p.isAbandoned,
    approvalStatus: p.approvalStatus,
  };
  if (p.code !== null && p.code !== undefined) out.code = p.code;
  if (p.design !== null && p.design !== undefined) out.design = p.design;
  if (p.location !== null && p.location !== undefined) out.location = p.location;
  if (p.brand !== null && p.brand !== undefined) out.brand = p.brand;
  if (p.images !== null && p.images !== undefined) out.images = p.images;
  if (p.variants !== null && p.variants !== undefined) out.variants = p.variants;
  if (p.priceRangePct !== null && p.priceRangePct !== undefined) out.priceRangePct = p.priceRangePct;
  if (p.minPrice !== null && p.minPrice !== undefined) out.minPrice = p.minPrice;
  if (p.maxPrice !== null && p.maxPrice !== undefined) out.maxPrice = p.maxPrice;
  if (p.abandonedAt !== null && p.abandonedAt !== undefined) out.abandonedAt = p.abandonedAt;
  if (p.abandonedReason !== null && p.abandonedReason !== undefined) out.abandonedReason = p.abandonedReason;
  if (p.createdBy !== null && p.createdBy !== undefined) out.createdBy = p.createdBy;
  if (p.lastModifiedBy !== null && p.lastModifiedBy !== undefined) out.lastModifiedBy = p.lastModifiedBy;
  if (p.approvedBy !== null && p.approvedBy !== undefined) out.approvedBy = p.approvedBy;
  if (p.approvalHistory !== null && p.approvalHistory !== undefined) out.approvalHistory = p.approvalHistory;
  if (p.reviewNotes !== null && p.reviewNotes !== undefined) out.reviewNotes = p.reviewNotes;
  if (p.tempShareToken !== null && p.tempShareToken !== undefined) out.tempShareToken = p.tempShareToken;
  if (p.tempShareExpiresAt !== null && p.tempShareExpiresAt !== undefined) out.tempShareExpiresAt = p.tempShareExpiresAt;
  return out;
}

function buildProductData(details: any) {
  const data: any = {};
  const scalarFields = [
    'nameEn', 'nameHi', 'descEn', 'descHi', 'price', 'unit', 'imageUrl', 'category',
    'inStock', 'code', 'design', 'location', 'brand', 'priceRangePct', 'minPrice',
    'maxPrice', 'isAbandoned', 'abandonedAt', 'abandonedReason', 'approvalStatus',
    'reviewNotes',
  ];
  const jsonFields = ['images', 'variants', 'createdBy', 'lastModifiedBy', 'approvedBy', 'approvalHistory'];

  for (const key of scalarFields) {
    if (details[key] !== undefined) {
      if (key === 'code') {
        const cleaned = normalizeBarcode(details[key]);
        data[key] = cleaned || null;
      } else {
        data[key] = details[key];
      }
    }
  }
  for (const key of jsonFields) {
    if (details[key] !== undefined) data[key] = details[key];
  }
  return data;
}

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id');
    const paginated = searchParams.get('paginated') === 'true';

    if (id) {
      const trimmed = id.trim();
      const codeVariants = getBarcodeLookupVariants(trimmed);
      // Single DB roundtrip instead of 3 sequential queries
      const product = await prisma.product.findFirst({
        where: {
          OR: [
            { id: trimmed },
            ...codeVariants.map((c) => ({ code: c })),
          ],
        },
      });
      return NextResponse.json({ success: true, product: serializeProduct(product) });
    }

    if (paginated) {
      const cursor = searchParams.get('cursor');
      const batchSize = Math.max(1, Math.min(100, parseInt(searchParams.get('batchSize') || '15', 10)));

      const products = await prisma.product.findMany({
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: batchSize,
        ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
      });

      const lastVisible = products.length > 0 ? products[products.length - 1].id : null;
      const hasMore = products.length === batchSize;

      return NextResponse.json({
        success: true,
        products: products.map(serializeProduct),
        lastVisible,
        hasMore,
      });
    }

    const products = await prisma.product.findMany({
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 1000,
    });
    return NextResponse.json({
      success: true,
      products: products.map(serializeProduct),
    });
  } catch (error: any) {
    console.error('GET /api/db/products error:', error);
    return NextResponse.json({ success: false, error: error.message || 'Internal Server Error' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const { auth, error: authError } = await requireStaff(request);
  if (authError) return authError;

  try {
    const body = await request.json();
    const { action } = body;

    if (!action || action === 'create') {
      const product = body.product || body;
      const isSuperAdmin = Boolean(auth.isAdminCookie || auth.role === 'admin');
      // Multi-approval safety: non-admin staff ALWAYS enter pending_review
      const resolvedApprovalStatus = isSuperAdmin
        ? (product.approvalStatus || 'pending_review')
        : 'pending_review';
      const shouldGenerateToken =
        Boolean(body.generateTempShare || product.generateTempShare) ||
        resolvedApprovalStatus !== 'approved';
      const tempShareToken =
        product.tempShareToken ||
        (shouldGenerateToken ? crypto.randomBytes(16).toString('hex') : null);
      const tempShareExpiresAt =
        product.tempShareExpiresAt ||
        (tempShareToken ? buildTempShareExpiryIso(7) : null);

      const created = await prisma.product.create({
        data: {
          nameEn: product.nameEn || '',
          nameHi: product.nameHi || '',
          descEn: product.descEn || '',
          descHi: product.descHi || '',
          price: Number(product.price) || 0,
          unit: product.unit || 'Pcs',
          imageUrl: product.imageUrl || '',
          category: product.category || 'General',
          createdAt: new Date().toISOString(),
          inStock: product.inStock ?? true,
          code: normalizeBarcode(product.code) || null,
          design: product.design ?? null,
          location: product.location ?? null,
          brand: product.brand ?? null,
          images: product.images ?? undefined,
          variants: product.variants ?? undefined,
          priceRangePct: product.priceRangePct ?? null,
          minPrice: product.minPrice ?? null,
          maxPrice: product.maxPrice ?? null,
          isAbandoned: product.isAbandoned ?? false,
          abandonedAt: product.abandonedAt ?? null,
          abandonedReason: product.abandonedReason ?? null,
          approvalStatus: resolvedApprovalStatus,
          createdBy: product.createdBy ?? undefined,
          lastModifiedBy: product.lastModifiedBy ?? undefined,
          approvedBy: product.approvedBy ?? undefined,
          approvalHistory: product.approvalHistory ?? undefined,
          reviewNotes: product.reviewNotes ?? null,
          tempShareToken,
          tempShareExpiresAt,
        },
      });
      return NextResponse.json({ success: true, product: serializeProduct(created) });
    }

    if (action === 'appendImages') {
      const { productId, newImages = [], location, performer } = body;
      if (!productId || !Array.isArray(newImages) || newImages.length === 0) {
        return NextResponse.json(
          { success: false, error: 'productId and newImages are required' },
          { status: 400 }
        );
      }

      const existing = await prisma.product.findUnique({ where: { id: productId } });
      if (!existing) {
        return NextResponse.json({ success: false, error: 'Product not found' }, { status: 404 });
      }

      const currentImages = Array.isArray(existing.images)
        ? (existing.images as Array<{ url: string; label?: string }>)
        : existing.imageUrl
          ? [{ url: existing.imageUrl, label: 'Image 1' }]
          : [];
      const currentVariants = Array.isArray(existing.variants)
        ? (existing.variants as Array<Record<string, unknown>>)
        : [];

      const startIdx = currentImages.length;
      type IncomingAppendImage = {
        url: string;
        label?: string;
        designNo?: string;
        location?: string;
      };
      const typedNewImages = newImages as IncomingAppendImage[];

      const mergedImages = [
        ...currentImages,
        ...typedNewImages.map((img, i) => {
          const dNo = (img.designNo || '').trim();
          return {
            url: img.url,
            label: img.label || (dNo ? `Design ${dNo}` : `Image ${startIdx + i + 1}`),
          };
        }),
      ];

      const now = new Date().toISOString();
      const addedVariants = typedNewImages.map((img, i) => {
        const idx = startIdx + i;
        const photoDesignNo = (img.designNo || '').trim();
        const photoLocation = (img.location || '').trim();
        return {
          id: `v_qc_${Date.now()}_${idx}`,
          name: photoDesignNo || `Model ${idx + 1}`,
          imageIndex: idx,
          location: photoLocation || location || existing.location || '',
          designNo:
            photoDesignNo ||
            (existing.design ? `${existing.design}-${idx + 1}` : `Model ${idx + 1}`),
          inStock: true,
        };
      });

      const isSuperAdmin = Boolean(auth.isAdminCookie || auth.role === 'admin');
      const tempShareToken =
        existing.tempShareToken || crypto.randomBytes(16).toString('hex');
      const tempShareExpiresAt =
        existing.tempShareExpiresAt || buildTempShareExpiryIso(7);

      const updated = await prisma.product.update({
        where: { id: productId },
        data: {
          imageUrl: existing.imageUrl || mergedImages[0]?.url || '',
          images: mergedImages,
          variants: [...currentVariants, ...addedVariants] as any,
          ...(location && !existing.location ? { location } : {}),
          ...(isSuperAdmin ? {} : { approvalStatus: 'pending_review' }),
          ...(performer ? { lastModifiedBy: { ...performer, at: now } } : {}),
          tempShareToken,
          tempShareExpiresAt,
        },
      });

      return NextResponse.json({ success: true, product: serializeProduct(updated) });
    }

    if (action === 'abandon') {
      const { id, reason = 'out_of_stock' } = body;
      await prisma.product.update({
        where: { id },
        data: {
          isAbandoned: true,
          inStock: false,
          abandonedAt: new Date().toISOString(),
          abandonedReason: reason,
        },
      });
      return NextResponse.json({ success: true });
    }

    if (action === 'restore') {
      const { id } = body;
      await prisma.product.update({
        where: { id },
        data: {
          isAbandoned: false,
          inStock: true,
          abandonedAt: null,
          abandonedReason: null,
        },
      });
      return NextResponse.json({ success: true });
    }

    if (action === 'abandonVariant') {
      const { productId, variantIndexOrDesign, currentVariants, reason = 'out_of_stock' } = body;
      let variants = currentVariants;
      if (!variants) {
        const existing = await prisma.product.findUnique({ where: { id: productId } });
        variants = Array.isArray(existing?.variants) ? existing.variants : [];
      }

      const updatedVariants = (variants || []).map((v: any, idx: number) => {
        const isMatch = typeof variantIndexOrDesign === 'number'
          ? idx === variantIndexOrDesign
          : (v.designNo?.toLowerCase() === String(variantIndexOrDesign).toLowerCase() ||
             v.name?.toLowerCase() === String(variantIndexOrDesign).toLowerCase());
        if (isMatch) {
          return {
            ...v,
            isAbandoned: true,
            inStock: false,
            abandonedAt: new Date().toISOString(),
            abandonedReason: reason,
          };
        }
        return v;
      });

      const allVariantsAbandoned = updatedVariants.length > 0 && updatedVariants.every((v: any) => v.isAbandoned || v.inStock === false);
      await prisma.product.update({
        where: { id: productId },
        data: {
          variants: updatedVariants,
          ...(allVariantsAbandoned ? { inStock: false, isAbandoned: true, abandonedAt: new Date().toISOString() } : {}),
        },
      });
      return NextResponse.json({ success: true });
    }

    if (action === 'restoreVariant') {
      const { productId, variantIndexOrDesign, currentVariants } = body;
      let variants = currentVariants;
      if (!variants) {
        const existing = await prisma.product.findUnique({ where: { id: productId } });
        variants = Array.isArray(existing?.variants) ? existing.variants : [];
      }

      const updatedVariants = (variants || []).map((v: any, idx: number) => {
        const isMatch = typeof variantIndexOrDesign === 'number'
          ? idx === variantIndexOrDesign
          : (v.designNo?.toLowerCase() === String(variantIndexOrDesign).toLowerCase() ||
             v.name?.toLowerCase() === String(variantIndexOrDesign).toLowerCase());
        if (isMatch) {
          const rest = { ...v, isAbandoned: false, inStock: true };
          delete rest.abandonedAt;
          delete rest.abandonedReason;
          return rest;
        }
        return v;
      });

      await prisma.product.update({
        where: { id: productId },
        data: {
          variants: updatedVariants,
          inStock: true,
          isAbandoned: false,
        },
      });
      return NextResponse.json({ success: true });
    }

    if (action === 'approve') {
      const { productId, reviewer, note = 'Approved for live catalog', isDirectSuperAdmin = false } = body;
      const existing = await prisma.product.findUnique({ where: { id: productId } });
      if (!existing) {
        return NextResponse.json({ success: false, error: 'Product not found in database' }, { status: 404 });
      }

      if (!isDirectSuperAdmin) {
        const lastAuthorUid = (existing.lastModifiedBy as any)?.uid || (existing.createdBy as any)?.uid;
        if (lastAuthorUid && lastAuthorUid === reviewer.uid) {
          return NextResponse.json(
            { success: false, error: 'Maker-Checker Policy: You cannot approve a product you created or last modified. A second reviewer must sign off.' },
            { status: 403 }
          );
        }
      }

      const newRecord = {
        action: isDirectSuperAdmin ? 'DIRECT_PUBLISHED' : 'APPROVED',
        userUid: reviewer.uid,
        userName: reviewer.name,
        userEmail: reviewer.email,
        timestamp: new Date().toISOString(),
        note,
      };
      const currentHistory = Array.isArray(existing.approvalHistory) ? existing.approvalHistory : [];

      await prisma.product.update({
        where: { id: productId },
        data: {
          approvalStatus: 'approved',
          approvedBy: {
            uid: reviewer.uid,
            name: reviewer.name,
            email: reviewer.email,
            at: new Date().toISOString(),
          },
          approvalHistory: [...currentHistory, newRecord] as any,
          reviewNotes: null,
        },
      });
      return NextResponse.json({ success: true });
    }

    if (action === 'requestChanges') {
      const { productId, reviewer, reviewNotes } = body;
      const existing = await prisma.product.findUnique({ where: { id: productId } });
      if (!existing) {
        return NextResponse.json({ success: false, error: 'Product not found in database' }, { status: 404 });
      }

      const newRecord = {
        action: 'CHANGES_REQUESTED',
        userUid: reviewer.uid,
        userName: reviewer.name,
        userEmail: reviewer.email,
        timestamp: new Date().toISOString(),
        note: reviewNotes,
      };
      const currentHistory = Array.isArray(existing.approvalHistory) ? existing.approvalHistory : [];

      await prisma.product.update({
        where: { id: productId },
        data: {
          approvalStatus: 'changes_requested',
          lastModifiedBy: {
            uid: reviewer.uid,
            name: reviewer.name,
            email: reviewer.email,
            at: new Date().toISOString(),
          },
          reviewNotes,
          approvalHistory: [...currentHistory, newRecord] as any,
        },
      });
      return NextResponse.json({ success: true });
    }

    if (action === 'updateWithApproval') {
      const { productId, details, modifier, isDirectSuperAdmin = false, modificationNote } = body;
      const existing = await prisma.product.findUnique({ where: { id: productId } });
      if (!existing) {
        return NextResponse.json({ success: false, error: 'Product not found' }, { status: 404 });
      }

      const newRecord = {
        action: isDirectSuperAdmin ? 'DIRECT_PUBLISHED' : 'EDITED',
        userUid: modifier.uid,
        userName: modifier.name,
        userEmail: modifier.email,
        timestamp: new Date().toISOString(),
        note: modificationNote || 'Product details updated',
      };
      const currentHistory = Array.isArray(existing.approvalHistory) ? existing.approvalHistory : [];

      const updatePayload: any = {
        ...buildProductData(details || {}),
        lastModifiedBy: {
          uid: modifier.uid,
          name: modifier.name,
          email: modifier.email,
          at: new Date().toISOString(),
        },
        approvalHistory: [...currentHistory, newRecord],
      };

      if (isDirectSuperAdmin) {
        updatePayload.approvalStatus = 'approved';
        updatePayload.approvedBy = {
          uid: modifier.uid,
          name: modifier.name,
          email: modifier.email,
          at: new Date().toISOString(),
        };
        updatePayload.reviewNotes = null;
      } else {
        updatePayload.approvalStatus = 'pending_review';
      }

      await prisma.product.update({
        where: { id: productId },
        data: updatePayload,
      });
      return NextResponse.json({ success: true });
    }

    if (action === 'batchApprove') {
      const { productIds = [], reviewer, note = 'Batch approved by second reviewer' } = body;
      if (!Array.isArray(productIds) || productIds.length === 0) {
        return NextResponse.json({ success: true, approvedCount: 0, skippedCount: 0, errors: [] });
      }

      // 1 single query to fetch all requested products (eliminates N+1)
      const existingProducts = await prisma.product.findMany({
        where: { id: { in: productIds } },
      });

      let skippedCount = 0;
      const errors: string[] = [];
      const now = new Date().toISOString();
      const updates: any[] = [];

      for (const existing of existingProducts) {
        const lastAuthorUid = (existing.lastModifiedBy as any)?.uid || (existing.createdBy as any)?.uid;
        if (lastAuthorUid && lastAuthorUid === reviewer.uid) {
          skippedCount++;
          errors.push(`"${existing.nameEn}": Self-approval restricted (you uploaded or modified this item).`);
          continue;
        }

        const newRecord = {
          action: 'APPROVED',
          userUid: reviewer.uid,
          userName: reviewer.name,
          userEmail: reviewer.email,
          timestamp: now,
          note,
        };
        const currentHistory = Array.isArray(existing.approvalHistory) ? existing.approvalHistory : [];

        updates.push(
          prisma.product.update({
            where: { id: existing.id },
            data: {
              approvalStatus: 'approved',
              approvedBy: {
                uid: reviewer.uid,
                name: reviewer.name,
                email: reviewer.email,
                at: now,
              },
              approvalHistory: [...currentHistory, newRecord] as any,
              reviewNotes: null,
            },
          })
        );
      }

      // Execute all updates in a single database transaction
      if (updates.length > 0) {
        await prisma.$transaction(updates);
      }

      return NextResponse.json({
        success: true,
        approvedCount: updates.length,
        skippedCount,
        errors,
      });
    }

    return NextResponse.json({ success: false, error: 'Unknown action' }, { status: 400 });
  } catch (error: any) {
    console.error('POST /api/db/products error:', error);
    return NextResponse.json({ success: false, error: error.message || 'Internal Server Error' }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest) {
  const { error: authError } = await requireStaff(request);
  if (authError) return authError;

  try {
    const body = await request.json();
    const { id, details } = body;
    if (!id) {
      return NextResponse.json({ success: false, error: 'id is required' }, { status: 400 });
    }

    await prisma.product.update({
      where: { id },
      data: buildProductData(details || {}),
    });

    return NextResponse.json({ success: true });
  } catch (error: any) {
    console.error('PATCH /api/db/products error:', error);
    return NextResponse.json({ success: false, error: error.message || 'Internal Server Error' }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  const { error: authError } = await requireStaff(request);
  if (authError) return authError;

  try {
    const { searchParams } = new URL(request.url);
    let id = searchParams.get('id');
    if (!id) {
      const body = await request.json().catch(() => ({}));
      id = body.id;
    }

    if (!id) {
      return NextResponse.json({ success: false, error: 'id is required' }, { status: 400 });
    }

    await prisma.product.delete({ where: { id } });
    return NextResponse.json({ success: true });
  } catch (error: any) {
    console.error('DELETE /api/db/products error:', error);
    return NextResponse.json({ success: false, error: error.message || 'Internal Server Error' }, { status: 500 });
  }
}
