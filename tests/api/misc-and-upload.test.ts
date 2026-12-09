import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

const { mockSetting, mockProfileField, mockMetadata, mockRequireStaff } = vi.hoisted(() => ({
  mockSetting: { findUnique: vi.fn(), create: vi.fn(), upsert: vi.fn() },
  mockProfileField: { findMany: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn() },
  mockMetadata: { findUnique: vi.fn(), upsert: vi.fn() },
  mockRequireStaff: vi.fn(),
}));

vi.mock('../../app/lib/prisma', () => ({
  prisma: {
    setting: mockSetting,
    profileField: mockProfileField,
    metadata: mockMetadata,
  },
}));

vi.mock('../../app/lib/apiAuth', () => ({
  requireStaff: (...args: any[]) => mockRequireStaff(...args),
}));

import { GET as getPublicSettings } from '../../app/api/settings/public/route';
import { GET as getProfileFields } from '../../app/api/db/profile-fields/route';
import { POST as uploadImage } from '../../app/api/upload/route';

describe('Settings, Profile Fields & Cloudinary Upload API', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('GET /api/settings/public sets CDN Cache-Control header', async () => {
    mockSetting.findUnique.mockResolvedValue({
      id: 'global',
      categories: ['Sarees', 'Kurtis'],
      priceRangePct: 7,
    });

    const res = await getPublicSettings();
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toContain('s-maxage=120');
    const json = await res.json();
    expect(json.settings.priceRangePct).toBe(7);
  });

  it('GET /api/db/profile-fields auto-seeds default Firm Name field once', async () => {
    mockProfileField.findMany.mockResolvedValue([]);
    mockMetadata.findUnique.mockResolvedValue(null);
    mockProfileField.create.mockResolvedValue({
      id: 'f1',
      labelEn: 'Firm Name',
      labelHi: 'फर्म का नाम',
      type: 'text',
      required: true,
      createdAt: '2026-01-01',
    });
    mockMetadata.upsert.mockResolvedValue({});

    const res = await getProfileFields();
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.fields).toHaveLength(1);
    expect(json.fields[0].labelEn).toBe('Firm Name');
    expect(mockMetadata.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'fields_init' } })
    );
  });

  it('POST /api/upload rejects unauthenticated requests with 401', async () => {
    mockRequireStaff.mockResolvedValueOnce({
      auth: { isAuthenticated: false, isStaff: false },
      error: new Response(JSON.stringify({ success: false, error: 'Unauthorized' }), { status: 401 }),
    });

    const req = new NextRequest('http://localhost:3000/api/upload', {
      method: 'POST',
      body: JSON.stringify({ base64Data: 'data:image/png;base64,abc', filename: 'test.png' }),
    });
    const res = await uploadImage(req);
    expect(res.status).toBe(401);
  });

  it('POST /api/upload passes through already-hosted HTTPS URLs without re-uploading', async () => {
    mockRequireStaff.mockResolvedValueOnce({
      auth: { isAuthenticated: true, isStaff: true },
      error: null,
    });

    const url = 'https://res.cloudinary.com/l0ddqpby/image/upload/f_auto,q_auto:good/sample.webp';
    const req = new NextRequest('http://localhost:3000/api/upload', {
      method: 'POST',
      body: JSON.stringify({ base64Data: url, filename: 'sample.webp' }),
    });
    const res = await uploadImage(req);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.url).toBe(url);
  });

  it('POST /api/upload blocks SVG/HTML data URLs with 400', async () => {
    mockRequireStaff.mockResolvedValueOnce({
      auth: { isAuthenticated: true, isStaff: true },
      error: null,
    });

    const req = new NextRequest('http://localhost:3000/api/upload', {
      method: 'POST',
      body: JSON.stringify({
        base64Data: 'data:image/svg+xml;base64,PHN2Zy8+',
        filename: 'evil.svg',
      }),
    });
    const res = await uploadImage(req);
    expect(res.status).toBe(400);
  });
});
