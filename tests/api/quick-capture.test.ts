import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

const { mockProduct, mockBarcodeMaster, mockRequireStaff } = vi.hoisted(() => ({
  mockProduct: {
    findFirst: vi.fn(),
    findUnique: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
  },
  mockBarcodeMaster: {
    findFirst: vi.fn(),
    findMany: vi.fn(),
    count: vi.fn(),
    upsert: vi.fn(),
    delete: vi.fn(),
    deleteMany: vi.fn(),
  },
  mockRequireStaff: vi.fn(),
}));

vi.mock('../../app/lib/prisma', () => ({
  prisma: {
    product: mockProduct,
    barcodeMaster: mockBarcodeMaster,
  },
}));

vi.mock('../../app/lib/apiAuth', () => ({
  requireStaff: (...args: any[]) => mockRequireStaff(...args),
}));

import { GET as getBarcodeMaster, POST as postBarcodeMaster } from '../../app/api/db/barcode-master/route';
import { GET as getPublicProductById } from '../../app/api/product/[id]/route';
import { POST as postDbProducts } from '../../app/api/db/products/route';
import { POST as postSignUpload } from '../../app/api/upload/sign/route';

describe('Quick Capture, Busy Barcode Master & Temp Share APIs', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRequireStaff.mockResolvedValue({
      auth: {
        isAuthenticated: true,
        isStaff: true,
        isAdminCookie: false,
        uid: 'salesman-1',
        email: 'sales@balaji.com',
        role: 'salesman',
      },
      error: null,
    });
  });

  it('GET /api/db/barcode-master?code=37914 returns Busy master auto-fill details', async () => {
    mockProduct.findFirst.mockResolvedValue(null);
    mockBarcodeMaster.findFirst.mockResolvedValue({
      id: 'bm-1',
      barcode: '37914',
      nameEn: 'SuperGirl',
      price: 850,
      mainRate: 850,
      category: 'LOOSEDYD',
      unit: 'Pcs',
    });

    const req = new NextRequest('http://localhost:3000/api/db/barcode-master?code=37914');
    const res = await getBarcodeMaster(req);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.success).toBe(true);
    expect(json.found).toBe(true);
    expect(json.masterItem.nameEn).toBe('SuperGirl');
    expect(json.existingProduct).toBeNull();
  });

  it('POST /api/db/barcode-master upserts batched Busy rows and rejects >500 rows', async () => {
    mockBarcodeMaster.upsert.mockResolvedValue({});
    mockBarcodeMaster.count.mockResolvedValue(120);

    const okReq = new NextRequest('http://localhost:3000/api/db/barcode-master', {
      method: 'POST',
      body: JSON.stringify({
        items: [
          { barcode: '37914', nameEn: 'SuperGirl', price: 850, category: 'LOOSEDYD' },
          { barcode: '37915', nameEn: 'Maharani', price: 1450, category: 'Silk' },
        ],
      }),
    });
    const okRes = await postBarcodeMaster(okReq);
    expect(okRes.status).toBe(200);
    const okJson = await okRes.json();
    expect(okJson.upsertedCount).toBe(2);
    expect(okJson.totalCount).toBe(120);

    const tooBig = Array.from({ length: 501 }, (_, i) => ({
      barcode: `B${i}`,
      nameEn: `Item ${i}`,
      price: 100,
    }));
    const bigReq = new NextRequest('http://localhost:3000/api/db/barcode-master', {
      method: 'POST',
      body: JSON.stringify({ items: tooBig }),
    });
    const bigRes = await postBarcodeMaster(bigReq);
    expect(bigRes.status).toBe(400);
  });

  it('GET /api/product/[id] blocks pending_review without token and allows valid temp token (stripping token from response)', async () => {
    const pendingProd = {
      id: 'prod-pending-1',
      nameEn: 'New Unapproved Saree',
      approvalStatus: 'pending_review',
      isAbandoned: false,
      tempShareToken: 'valid_tok_999',
      tempShareExpiresAt: new Date(Date.now() + 86400_000).toISOString(),
    };

    // Without token -> 404
    mockProduct.findFirst.mockResolvedValueOnce(pendingProd);
    const blockedRes = await getPublicProductById(
      new Request('http://localhost:3000/api/product/prod-pending-1'),
      { params: Promise.resolve({ id: 'prod-pending-1' }) }
    );
    expect(blockedRes.status).toBe(404);

    // With valid token -> 200 + isTempPreview: true + token not leaked
    mockProduct.findFirst.mockResolvedValueOnce(pendingProd);
    const allowedRes = await getPublicProductById(
      new Request('http://localhost:3000/api/product/prod-pending-1?token=valid_tok_999'),
      { params: Promise.resolve({ id: 'prod-pending-1' }) }
    );
    expect(allowedRes.status).toBe(200);
    const allowedJson = await allowedRes.json();
    expect(allowedJson.success).toBe(true);
    expect(allowedJson.isTempPreview).toBe(true);
    expect(allowedJson.product.tempShareToken).toBeUndefined();
  });

  it('POST /api/db/products forces pending_review & generates tempShareToken for salesman quick-captures', async () => {
    mockProduct.create.mockImplementation(async ({ data }: any) => ({
      id: 'prod-qc-1',
      ...data,
    }));

    const req = new NextRequest('http://localhost:3000/api/db/products', {
      method: 'POST',
      body: JSON.stringify({
        action: 'create',
        generateTempShare: true,
        product: {
          nameEn: 'Salesman Quick Saree',
          price: 950,
          category: 'Silk',
          approvalStatus: 'approved', // Salesman should NOT be allowed to self-approve!
        },
      }),
    });

    const res = await postDbProducts(req);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.product.approvalStatus).toBe('pending_review');
    expect(typeof json.product.tempShareToken).toBe('string');
    expect(json.product.tempShareToken.length).toBeGreaterThanOrEqual(16);
    expect(json.product.tempShareExpiresAt).toBeTruthy();
  });

  it('POST /api/db/products appendImages preserves unique per-photo designNo and location on each appended variant', async () => {
    mockProduct.findUnique.mockResolvedValueOnce({
      id: 'prod-exist-1',
      nameEn: 'Existing Banarasi',
      imageUrl: 'https://cdn/old1.webp',
      images: [{ url: 'https://cdn/old1.webp', label: 'Design 100' }],
      variants: [
        { id: 'v_old_0', name: '100', imageIndex: 0, location: 'R-1', designNo: '100', inStock: true },
      ],
      location: 'R-1',
      design: '100',
      tempShareToken: 'tok_existing',
      tempShareExpiresAt: new Date(Date.now() + 86400_000).toISOString(),
    });
    mockProduct.update.mockImplementation(async ({ data }: any) => ({
      id: 'prod-exist-1',
      ...data,
    }));

    const req = new NextRequest('http://localhost:3000/api/db/products', {
      method: 'POST',
      body: JSON.stringify({
        action: 'appendImages',
        productId: 'prod-exist-1',
        location: 'R-1',
        newImages: [
          { url: 'https://cdn/new1.webp', designNo: '101', location: 'R-12' },
          { url: 'https://cdn/new2.webp', designNo: '205', location: 'R-18' },
        ],
      }),
    });

    const res = await postDbProducts(req);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.success).toBe(true);
    expect(json.product.images).toHaveLength(3);
    expect(json.product.images[1].label).toBe('Design 101');
    expect(json.product.images[2].label).toBe('Design 205');
    expect(json.product.variants[1]).toMatchObject({
      name: '101',
      designNo: '101',
      location: 'R-12',
      imageIndex: 1,
    });
    expect(json.product.variants[2]).toMatchObject({
      name: '205',
      designNo: '205',
      location: 'R-18',
      imageIndex: 2,
    });
  });

  it('GET /api/db/barcode-master strips leading B and matches clean barcode without B', async () => {
    mockProduct.findFirst.mockResolvedValueOnce(null);
    mockBarcodeMaster.findFirst.mockResolvedValueOnce({
      barcode: '37914',
      nameEn: 'SuperGirl',
      price: 850,
      category: 'LOOSEDYD',
    });

    const req = new NextRequest('http://localhost:3000/api/db/barcode-master?code=B37914');
    const res = await getBarcodeMaster(req);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.success).toBe(true);
    expect(json.normalizedCode).toBe('37914');
    expect(json.found).toBe(true);
    expect(json.masterItem.barcode).toBe('37914');
  });

  it('POST /api/upload/sign returns signed Cloudinary params when configured', async () => {
    const prevName = process.env.CLOUDINARY_CLOUD_NAME;
    const prevKey = process.env.CLOUDINARY_API_KEY;
    const prevSecret = process.env.CLOUDINARY_API_SECRET;
    process.env.CLOUDINARY_CLOUD_NAME = 'test-cloud';
    process.env.CLOUDINARY_API_KEY = 'test-key';
    process.env.CLOUDINARY_API_SECRET = 'test-secret';

    try {
      const req = new NextRequest('http://localhost:3000/api/upload/sign', {
        method: 'POST',
        body: JSON.stringify({ filename: 'saree_1.webp' }),
      });
      const res = await postSignUpload(req);
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.success).toBe(true);
      expect(json.uploadUrl).toBe('https://api.cloudinary.com/v1_1/test-cloud/image/upload');
      expect(typeof json.signature).toBe('string');
      expect(json.signature).toHaveLength(40);
    } finally {
      if (prevName === undefined) delete process.env.CLOUDINARY_CLOUD_NAME;
      else process.env.CLOUDINARY_CLOUD_NAME = prevName;
      if (prevKey === undefined) delete process.env.CLOUDINARY_API_KEY;
      else process.env.CLOUDINARY_API_KEY = prevKey;
      if (prevSecret === undefined) delete process.env.CLOUDINARY_API_SECRET;
      else process.env.CLOUDINARY_API_SECRET = prevSecret;
    }
  });
});
