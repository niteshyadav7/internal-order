import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

const {
  mockStockEliminationRequest,
  mockStockCountSession,
  mockProduct,
  mockActivityLog,
  mockRequireStaff,
} = vi.hoisted(() => ({
  mockStockEliminationRequest: {
    count: vi.fn(),
    findMany: vi.fn(),
    findUnique: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
  },
  mockStockCountSession: {
    findMany: vi.fn(),
    create: vi.fn(),
    delete: vi.fn(),
  },
  mockProduct: {
    findUnique: vi.fn(),
    update: vi.fn(),
  },
  mockActivityLog: {
    create: vi.fn(),
  },
  mockRequireStaff: vi.fn(),
}));

vi.mock('../../app/lib/prisma', () => ({
  prisma: {
    stockEliminationRequest: mockStockEliminationRequest,
    stockCountSession: mockStockCountSession,
    product: mockProduct,
    activityLog: mockActivityLog,
  },
}));

vi.mock('../../app/lib/apiAuth', () => ({
  requireStaff: mockRequireStaff,
}));

import {
  GET as getEliminations,
  POST as postElimination,
  PATCH as patchElimination,
} from '../../app/api/db/stock-eliminations/route';
import {
  GET as getStockCounts,
  POST as postStockCount,
} from '../../app/api/db/stock-counts/route';

describe('Stock Elimination & Stock Count APIs', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockActivityLog.create.mockResolvedValue({ id: 'log-1' });
    mockRequireStaff.mockResolvedValue({
      auth: {
        isAuthenticated: true,
        isAdminCookie: false,
        isStaff: true,
        uid: 'salesman-1',
        email: 'sales@balaji.com',
        role: 'salesman',
      },
      error: null,
    });
  });

  it('POST /api/db/stock-eliminations creates pending batch for salesman even if autoApprove=true is sent', async () => {
    mockStockEliminationRequest.create.mockImplementation(async ({ data }: any) => ({
      id: 'elim-1',
      ...data,
    }));

    const req = new NextRequest('http://localhost:3000/api/db/stock-eliminations', {
      method: 'POST',
      body: JSON.stringify({
        autoApprove: true, // Salesman must NOT self-approve!
        remark: 'Rack R-12 sold out',
        items: [
          {
            key: 'k1',
            productId: 'p1',
            code: 'B37914',
            productName: 'SuperGirl',
            scope: 'variants',
            variantDesignNos: ['101'],
          },
        ],
      }),
    });

    const res = await postElimination(req);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.success).toBe(true);
    expect(json.request.status).toBe('pending');
    expect(json.request.items[0].code).toBe('37914'); // Leading B stripped
    expect(mockProduct.update).not.toHaveBeenCalled();
  });

  it('PATCH /api/db/stock-eliminations blocks non-admin with 403', async () => {
    const req = new NextRequest('http://localhost:3000/api/db/stock-eliminations', {
      method: 'PATCH',
      body: JSON.stringify({ id: 'elim-1', action: 'approve' }),
    });
    const res = await patchElimination(req);
    expect(res.status).toBe(403);
  });

  it('PATCH /api/db/stock-eliminations approves & eliminates matching variants for Admin', async () => {
    mockRequireStaff.mockResolvedValue({
      auth: {
        isAuthenticated: true,
        isAdminCookie: true,
        isStaff: true,
        uid: 'admin-1',
        email: 'admin@balaji.com',
        role: 'admin',
      },
      error: null,
    });

    mockStockEliminationRequest.findUnique.mockResolvedValueOnce({
      id: 'elim-1',
      status: 'pending',
      remark: 'Sold in morning',
      submittedByName: 'Rahul',
      items: [
        {
          key: 'k1',
          productId: 'p1',
          code: '37914',
          productName: 'SuperGirl',
          scope: 'variants',
          variantDesignNos: ['101'],
          itemRemark: 'Last piece sold',
        },
      ],
    });

    mockProduct.findUnique.mockResolvedValueOnce({
      id: 'p1',
      inStock: true,
      isAbandoned: false,
      variants: [
        { id: 'v1', name: '101', designNo: '101', inStock: true },
        { id: 'v2', name: '102', designNo: '102', inStock: true },
      ],
    });
    mockProduct.update.mockResolvedValueOnce({ id: 'p1' });
    mockStockEliminationRequest.update.mockImplementation(async ({ data }: any) => ({
      id: 'elim-1',
      ...data,
    }));

    const req = new NextRequest('http://localhost:3000/api/db/stock-eliminations', {
      method: 'PATCH',
      body: JSON.stringify({
        id: 'elim-1',
        action: 'approve',
        adminComment: 'Verified in godown',
      }),
    });

    const res = await patchElimination(req);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.success).toBe(true);
    expect(json.eliminatedSummary.updatedProducts).toBe(1);
    expect(json.eliminatedSummary.eliminatedVariants).toBe(1);
    expect(mockProduct.update).toHaveBeenCalledTimes(1);
    const updatedVariants = mockProduct.update.mock.calls[0][0].data.variants;
    expect(updatedVariants[0].isAbandoned).toBe(true);
    expect(updatedVariants[1].inStock).toBe(true);
  });

  it('GET /api/db/stock-eliminations returns pendingCount and requests', async () => {
    mockStockEliminationRequest.count.mockResolvedValueOnce(2);
    mockStockEliminationRequest.findMany.mockResolvedValueOnce([{ id: 'elim-1', status: 'pending' }]);
    const req = new NextRequest('http://localhost:3000/api/db/stock-eliminations?status=pending');
    const res = await getEliminations(req);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.pendingCount).toBe(2);
    expect(json.requests).toHaveLength(1);
  });

  it('POST & GET /api/db/stock-counts saves normalized session totals cleanly', async () => {
    mockStockCountSession.create.mockImplementation(async ({ data }: any) => ({
      id: 'sess-1',
      ...data,
    }));

    const postReq = new NextRequest('http://localhost:3000/api/db/stock-counts', {
      method: 'POST',
      body: JSON.stringify({
        title: 'Floor 1 Count',
        items: [
          { barcode: 'B37914', nameEn: 'SuperGirl', count: 12, source: 'catalog' },
          { barcode: '50012', nameEn: 'Banarasi', count: 8, source: 'busy' },
        ],
      }),
    });

    const postRes = await postStockCount(postReq);
    expect(postRes.status).toBe(200);
    const postJson = await postRes.json();
    expect(postJson.session.totalSkus).toBe(2);
    expect(postJson.session.totalPcs).toBe(20);
    expect(postJson.session.items[0].barcode).toBe('37914');

    mockStockCountSession.findMany.mockResolvedValueOnce([postJson.session]);
    const getRes = await getStockCounts(
      new NextRequest('http://localhost:3000/api/db/stock-counts')
    );
    expect(getRes.status).toBe(200);
    const getJson = await getRes.json();
    expect(getJson.sessions).toHaveLength(1);
  });
});
