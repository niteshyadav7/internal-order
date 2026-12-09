import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

const { mockOrder, mockGetRequestAuth, mockRequireAuth, mockRequireStaff } = vi.hoisted(() => ({
  mockOrder: {
    findMany: vi.fn(),
    findUnique: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
  },
  mockGetRequestAuth: vi.fn(),
  mockRequireAuth: vi.fn(),
  mockRequireStaff: vi.fn(),
}));

vi.mock('../../app/lib/prisma', () => ({
  prisma: {
    order: mockOrder,
  },
}));

vi.mock('../../app/lib/apiAuth', () => ({
  getRequestAuth: (...args: any[]) => mockGetRequestAuth(...args),
  requireAuth: (...args: any[]) => mockRequireAuth(...args),
  requireStaff: (...args: any[]) => mockRequireStaff(...args),
}));

import { GET, POST, DELETE } from '../../app/api/db/orders/route';

describe('Orders API & Salesman Collaboration', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('scopes GET /api/db/orders to userUid for non-staff clients', async () => {
    mockGetRequestAuth.mockResolvedValue({
      isAuthenticated: true,
      isStaff: false,
      uid: 'client-1',
    });
    mockOrder.findMany.mockResolvedValue([]);

    const req = new NextRequest('http://localhost:3000/api/db/orders');
    const res = await GET(req);
    expect(res.status).toBe(200);
    expect(mockOrder.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userUid: 'client-1' },
      })
    );
  });

  it('prevents a client from creating an order under another userUid (403)', async () => {
    mockRequireAuth.mockResolvedValue({
      auth: { isAuthenticated: true, isAdminCookie: false, uid: 'client-1' },
      error: null,
    });

    const req = new NextRequest('http://localhost:3000/api/db/orders', {
      method: 'POST',
      body: JSON.stringify({
        action: 'create',
        order: { userUid: 'client-2', userName: 'Victim', userEmail: 'v@firm.com', items: [] },
      }),
    });
    const res = await POST(req);
    expect(res.status).toBe(403);
    expect(mockOrder.create).not.toHaveBeenCalled();
  });

  it('promotes first collaborator to primary when primary salesman leaves an order', async () => {
    mockRequireStaff.mockResolvedValue({
      auth: { isAuthenticated: true, isStaff: true, uid: 'sales-1' },
      error: null,
    });
    mockOrder.findUnique.mockResolvedValue({
      id: 'ord-1',
      assignedSalesmanUid: 'sales-1',
      assignedSalesmanName: 'Sales One',
      collaborators: [
        { uid: 'sales-2', name: 'Sales Two', joinedAt: '2026-01-01' },
        { uid: 'sales-3', name: 'Sales Three', joinedAt: '2026-01-02' },
      ],
    });
    mockOrder.update.mockResolvedValue({});

    const req = new NextRequest('http://localhost:3000/api/db/orders', {
      method: 'POST',
      body: JSON.stringify({
        action: 'leave',
        orderId: 'ord-1',
        salesmanUid: 'sales-1',
      }),
    });

    const res = await POST(req);
    expect(res.status).toBe(200);
    expect(mockOrder.update).toHaveBeenCalledWith({
      where: { id: 'ord-1' },
      data: {
        assignedSalesmanUid: 'sales-2',
        assignedSalesmanName: 'Sales Two',
        collaborators: [{ uid: 'sales-3', name: 'Sales Three', joinedAt: '2026-01-02' }],
      },
    });
  });

  it('blocks a client from deleting another user order (403)', async () => {
    mockGetRequestAuth.mockResolvedValue({
      isAuthenticated: true,
      isStaff: false,
      uid: 'client-1',
    });
    mockOrder.findUnique.mockResolvedValue({ userUid: 'client-2' });

    const req = new NextRequest('http://localhost:3000/api/db/orders?id=ord-99', { method: 'DELETE' });
    const res = await DELETE(req);
    expect(res.status).toBe(403);
    expect(mockOrder.delete).not.toHaveBeenCalled();
  });
});
