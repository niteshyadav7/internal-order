import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

const { mockProduct, mockTransaction, mockRequireStaff } = vi.hoisted(() => ({
  mockProduct: {
    findMany: vi.fn(),
    findUnique: vi.fn(),
    findFirst: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
  },
  mockTransaction: vi.fn(),
  mockRequireStaff: vi.fn(),
}));

vi.mock('../../app/lib/prisma', () => ({
  prisma: {
    product: mockProduct,
    $transaction: (...args: any[]) => mockTransaction(...args),
  },
}));

vi.mock('../../app/lib/apiAuth', () => ({
  requireStaff: (...args: any[]) => mockRequireStaff(...args),
}));

import { GET as getPublicProducts } from '../../app/api/products/public/route';
import { GET as getPublicProductById } from '../../app/api/product/[id]/route';
import { GET as getDbProducts, POST as postDbProducts, DELETE as deleteDbProducts } from '../../app/api/db/products/route';

describe('Products API & Maker-Checker Workflow', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRequireStaff.mockResolvedValue({
      auth: { isAuthenticated: true, isStaff: true, isAdminCookie: true, uid: 'admin-1', email: 'admin@gmail.com', role: 'admin' },
      error: null,
    });
  });

  it('GET /api/products/public returns CDN Cache-Control and filters approved in-stock products', async () => {
    mockProduct.findMany.mockResolvedValue([
      { id: 'p1', nameEn: 'Silk Saree', price: 2500, approvalStatus: 'approved', inStock: true, isAbandoned: false },
    ]);

    const res = await getPublicProducts();
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toContain('s-maxage=120');
    const json = await res.json();
    expect(json.success).toBe(true);
    expect(json.products).toHaveLength(1);
    expect(mockProduct.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { approvalStatus: 'approved', isAbandoned: false, inStock: true },
        select: expect.not.objectContaining({ approvalHistory: true }),
      })
    );
  });

  it('GET /api/product/[id] queries by ID/code in 1 single DB call and returns 404 when missing', async () => {
    mockProduct.findFirst.mockResolvedValueOnce({ id: 'p1', code: 'C503', nameEn: 'Kurti' });
    const res = await getPublicProductById(new Request('http://localhost:3000/api/product/c503'), {
      params: Promise.resolve({ id: 'c503' }),
    });
    expect(res.status).toBe(200);
    expect(mockProduct.findFirst).toHaveBeenCalledTimes(1);

    mockProduct.findFirst.mockResolvedValueOnce(null);
    const notFound = await getPublicProductById(new Request('http://localhost:3000/api/product/missing'), {
      params: Promise.resolve({ id: 'missing' }),
    });
    expect(notFound.status).toBe(404);
  });

  it('GET /api/db/products supports cursor pagination', async () => {
    mockProduct.findMany.mockResolvedValue([
      { id: 'p1', nameEn: 'Item 1', nameHi: '', descEn: '', descHi: '', price: 100, unit: 'pc', imageUrl: '', category: 'Fashion', createdAt: '2026-01-01', inStock: true, isAbandoned: false, approvalStatus: 'approved' },
      { id: 'p2', nameEn: 'Item 2', nameHi: '', descEn: '', descHi: '', price: 200, unit: 'pc', imageUrl: '', category: 'Fashion', createdAt: '2026-01-01', inStock: true, isAbandoned: false, approvalStatus: 'approved' },
    ]);

    const req = new NextRequest('http://localhost:3000/api/db/products?paginated=true&batchSize=2');
    const res = await getDbProducts(req);
    const json = await res.json();
    expect(json.success).toBe(true);
    expect(json.lastVisible).toBe('p2');
    expect(json.hasMore).toBe(true);
  });

  it('POST /api/db/products enforces Maker-Checker self-approval guard', async () => {
    mockProduct.findUnique.mockResolvedValue({
      id: 'p1',
      nameEn: 'Lehenga',
      createdBy: { uid: 'staff-1', name: 'Raju', email: 'raju@balaji.com' },
      approvalHistory: [],
    });

    const req = new NextRequest('http://localhost:3000/api/db/products', {
      method: 'POST',
      body: JSON.stringify({
        action: 'approve',
        productId: 'p1',
        reviewer: { uid: 'staff-1', name: 'Raju', email: 'raju@balaji.com' },
        isDirectSuperAdmin: false,
      }),
    });

    const res = await postDbProducts(req);
    expect(res.status).toBe(403);
    const json = await res.json();
    expect(json.error).toContain('Maker-Checker Policy');
    expect(mockProduct.update).not.toHaveBeenCalled();
  });

  it('POST /api/db/products batchApprove runs 1 findMany + 1 $transaction and skips self-authored items', async () => {
    mockProduct.findMany.mockResolvedValue([
      { id: 'p1', nameEn: 'Own Item', createdBy: { uid: 'reviewer-1' }, approvalHistory: [] },
      { id: 'p2', nameEn: 'Other Item', createdBy: { uid: 'maker-2' }, approvalHistory: [] },
    ]);
    mockProduct.update.mockReturnValue('update-op');
    mockTransaction.mockResolvedValue(['ok']);

    const req = new NextRequest('http://localhost:3000/api/db/products', {
      method: 'POST',
      body: JSON.stringify({
        action: 'batchApprove',
        productIds: ['p1', 'p2'],
        reviewer: { uid: 'reviewer-1', name: 'Checker', email: 'checker@balaji.com' },
      }),
    });

    const res = await postDbProducts(req);
    const json = await res.json();
    expect(res.status).toBe(200);
    expect(json.approvedCount).toBe(1);
    expect(json.skippedCount).toBe(1);
    expect(mockTransaction).toHaveBeenCalledTimes(1);
  });

  it('DELETE /api/db/products rejects unauthorized callers', async () => {
    mockRequireStaff.mockResolvedValueOnce({
      auth: { isAuthenticated: false, isStaff: false },
      error: new Response(JSON.stringify({ success: false, error: 'Unauthorized' }), { status: 401 }),
    });

    const req = new NextRequest('http://localhost:3000/api/db/products?id=p1', { method: 'DELETE' });
    const res = await deleteDbProducts(req);
    expect(res.status).toBe(401);
    expect(mockProduct.delete).not.toHaveBeenCalled();
  });
});
