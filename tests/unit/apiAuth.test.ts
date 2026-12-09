import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

const mockVerifyIdToken = vi.fn();
const mockFindUnique = vi.fn();

vi.mock('../../app/lib/firebaseAdmin', () => ({
  getAdminAuth: () => ({
    verifyIdToken: mockVerifyIdToken,
  }),
}));

vi.mock('../../app/lib/prisma', () => ({
  prisma: {
    user: {
      findUnique: (...args: any[]) => mockFindUnique(...args),
    },
  },
}));

import { requireAuth, requireStaff } from '../../app/lib/apiAuth';
import { createAdminSessionToken } from '../../app/lib/session';

function makeRequest(opts?: { cookie?: string; bearer?: string }) {
  const headers: Record<string, string> = {};
  if (opts?.bearer) headers.authorization = `Bearer ${opts.bearer}`;
  if (opts?.cookie) headers.cookie = opts.cookie;
  return new NextRequest('http://localhost:3000/api/db/users', { headers });
}

describe('API Auth & Role Enforcement (apiAuth.ts)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('rejects unauthenticated requests with 401', async () => {
    const req = makeRequest();
    const resAuth = await requireAuth(req);
    expect(resAuth.error?.status).toBe(401);

    const resStaff = await requireStaff(req);
    expect(resStaff.error?.status).toBe(401);
  });

  it('grants admin/staff access when a validly HMAC-signed admin_session cookie is present', async () => {
    const signedToken = createAdminSessionToken('admin@gmail.com');
    const req = makeRequest({ cookie: `admin_session=${signedToken}` });
    const res = await requireStaff(req);
    expect(res.error).toBeNull();
    expect(res.auth.isAdminCookie).toBe(true);
    expect(res.auth.isStaff).toBe(true);
    expect(res.auth.email).toBe('admin@gmail.com');
  });

  it('rejects forged/unsigned admin_session cookies with 401', async () => {
    const req = makeRequest({ cookie: 'admin_session=admin@gmail.com' });
    const res = await requireStaff(req);
    expect(res.error?.status).toBe(401);
  });

  it('allows Firebase client on requireAuth but blocks on requireStaff (403)', async () => {
    mockVerifyIdToken.mockResolvedValue({ uid: 'client-1', email: 'buyer@firm.com' });
    mockFindUnique.mockResolvedValue({ role: 'client', status: 'approved' });

    const req = makeRequest({ bearer: 'valid-client-token' });
    const authRes = await requireAuth(req);
    expect(authRes.error).toBeNull();
    expect(authRes.auth.uid).toBe('client-1');

    const staffRes = await requireStaff(req);
    expect(staffRes.error?.status).toBe(403);
  });

  it('allows approved salesman on requireStaff', async () => {
    mockVerifyIdToken.mockResolvedValue({ uid: 'sales-1', email: 'sales@balaji.com' });
    mockFindUnique.mockResolvedValue({ role: 'salesman', status: 'approved' });

    const req = makeRequest({ bearer: 'valid-sales-token' });
    const staffRes = await requireStaff(req);
    expect(staffRes.error).toBeNull();
    expect(staffRes.auth.isStaff).toBe(true);
    expect(staffRes.auth.role).toBe('salesman');
  });

  it('blocks unapproved (pending) salesman on requireStaff (403)', async () => {
    mockVerifyIdToken.mockResolvedValue({ uid: 'sales-2', email: 'pending@balaji.com' });
    mockFindUnique.mockResolvedValue({ role: 'salesman', status: 'pending' });

    const req = makeRequest({ bearer: 'pending-sales-token' });
    const staffRes = await requireStaff(req);
    expect(staffRes.error?.status).toBe(403);
  });
});
