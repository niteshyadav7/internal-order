import { describe, it, expect, afterAll } from 'vitest';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

describe('Live Supabase PostgreSQL (Prisma) Integration Smoke Test', () => {
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('connects to Supabase PostgreSQL and queries all 9 tables', async () => {
    const counts = await Promise.all([
      prisma.user.count(),
      prisma.product.count(),
      prisma.order.count(),
      prisma.profileField.count(),
      prisma.setting.count(),
      prisma.metadata.count(),
      prisma.stockAlert.count(),
      prisma.activityLog.count(),
      prisma.role.count(),
    ]);

    expect(counts).toHaveLength(9);
    counts.forEach((c) => expect(typeof c).toBe('number'));
  });

  it('performs full CRUD lifecycle on products table and cleans up after itself', async () => {
    const uniqueCode = `TEST_${Date.now()}`;
    const created = await prisma.product.create({
      data: {
        nameEn: 'Automated Test Saree',
        nameHi: 'टेस्ट साड़ी',
        descEn: 'Temporary test product',
        descHi: '',
        price: 1200,
        unit: 'pc',
        imageUrl: 'https://res.cloudinary.com/l0ddqpby/image/upload/f_auto,q_auto:good/test.webp',
        category: 'Fashion',
        code: uniqueCode,
        createdAt: new Date().toISOString(),
        approvalStatus: 'draft',
      },
    });

    try {
      expect(created.id).toBeTruthy();
      expect(created.code).toBe(uniqueCode);

      const fetched = await prisma.product.findUnique({ where: { id: created.id } });
      expect(fetched?.nameEn).toBe('Automated Test Saree');

      const updated = await prisma.product.update({
        where: { id: created.id },
        data: { price: 1500, inStock: false },
      });
      expect(updated.price).toBe(1500);
      expect(updated.inStock).toBe(false);
    } finally {
      await prisma.product.delete({ where: { id: created.id } });
    }

    const afterDelete = await prisma.product.findUnique({ where: { id: created.id } });
    expect(afterDelete).toBeNull();
  });
});
