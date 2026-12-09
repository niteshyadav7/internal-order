import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

const { mockUser, mockGetRequestAuth, mockRequireAuth, mockRequireStaff } = vi.hoisted(() => ({
  mockUser: {
    findUnique: vi.fn(),
    findFirst: vi.fn(),
    findMany: vi.fn(),
    create: vi.fn(),
    upsert: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
  },
  mockGetRequestAuth: vi.fn(),
  mockRequireAuth: vi.fn(),
  mockRequireStaff: vi.fn(),
}));

vi.mock('../../app/lib/prisma', () => ({
  prisma: {
    user: mockUser,
  },
}));

vi.mock('../../app/lib/apiAuth', () => ({
  getRequestAuth: (...args: any[]) => mockGetRequestAuth(...args),
  requireAuth: (...args: any[]) => mockRequireAuth(...args),
  requireStaff: (...args: any[]) => mockRequireStaff(...args),
}));

import { GET, POST, PATCH } from '../../app/api/db/users/route';

describe('Users API & Privilege Escalation Protection', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('blocks a client from reading another user profile (403)', async () => {
    mockGetRequestAuth.mockResolvedValue({
      isAuthenticated: true,
      isStaff: false,
      uid: 'client-1',
    });

    const req = new NextRequest('http://localhost:3000/api/db/users?uid=client-2');
    const res = await GET(req);
    expect(res.status).toBe(403);
  });

  it('allows a client to read their own profile', async () => {
    mockGetRequestAuth.mockResolvedValue({
      isAuthenticated: true,
      isStaff: false,
      uid: 'client-1',
    });
    mockUser.findUnique.mockResolvedValue({
      uid: 'client-1',
      email: 'c1@firm.com',
      name: 'Buyer One',
      status: 'approved',
      createdAt: '2026-01-01',
      registrationCompleted: true,
      role: 'client',
      fcmTokens: [],
    });

    const req = new NextRequest('http://localhost:3000/api/db/users?uid=client-1');
    const res = await GET(req);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.user.uid).toBe('client-1');
  });

  it('strips privileged role/status fields when a non-staff client calls PATCH on own profile', async () => {
    mockGetRequestAuth.mockResolvedValue({
      isAuthenticated: true,
      isStaff: false,
      uid: 'client-1',
    });
    mockUser.update.mockResolvedValue({});

    const req = new NextRequest('http://localhost:3000/api/db/users', {
      method: 'PATCH',
      body: JSON.stringify({
        uid: 'client-1',
        details: {
          name: 'Updated Name',
          role: 'admin',       // attempted privilege escalation
          status: 'approved',  // attempted self-approval
        },
      }),
    });

    const res = await PATCH(req);
    expect(res.status).toBe(200);
    expect(mockUser.update).toHaveBeenCalledWith({
      where: { uid: 'client-1' },
      data: { name: 'Updated Name' },
    });
  });

  it('POST getOrCreate merges pre-registered email profile under new Firebase UID', async () => {
    mockRequireAuth.mockResolvedValue({
      auth: { isAuthenticated: true, isAdminCookie: false, uid: 'firebase-uid-99' },
      error: null,
    });
    mockUser.findUnique.mockResolvedValue(null);
    mockUser.findFirst.mockResolvedValue({
      uid: 'pre_12345',
      email: 'vip@firm.com',
      name: 'VIP Buyer',
      status: 'approved',
      createdAt: '2026-01-01',
      registrationCompleted: false,
      role: 'client',
      fcmTokens: [],
    });
    mockUser.upsert.mockResolvedValue({
      uid: 'firebase-uid-99',
      email: 'vip@firm.com',
      name: 'VIP Buyer',
      status: 'approved',
      createdAt: '2026-01-01',
      registrationCompleted: false,
      role: 'client',
      fcmTokens: [],
    });
    mockUser.delete.mockResolvedValue({});

    const req = new NextRequest('http://localhost:3000/api/db/users', {
      method: 'POST',
      body: JSON.stringify({
        action: 'getOrCreate',
        uid: 'firebase-uid-99',
        email: 'vip@firm.com',
        name: 'VIP Buyer',
      }),
    });

    const res = await POST(req);
    expect(res.status).toBe(200);
    expect(mockUser.delete).toHaveBeenCalledWith({ where: { uid: 'pre_12345' } });
  });
});
