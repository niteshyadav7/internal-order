import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '../../../lib/prisma';
import { requireStaff } from '../../../lib/apiAuth';

export const dynamic = 'force-dynamic';

const DEFAULT_SETTINGS = {
  categories: ['Electronics', 'Fashion', 'Home & Kitchen', 'Beauty & Care', 'Furniture & Decor', 'Fitness'],
  priceRangePct: 5,
};

export async function GET() {
  try {
    let settings = await prisma.setting.findUnique({ where: { id: 'global' } });
    if (!settings) {
      settings = await prisma.setting.create({
        data: {
          id: 'global',
          categories: DEFAULT_SETTINGS.categories,
          priceRangePct: DEFAULT_SETTINGS.priceRangePct,
        },
      });
    }
    return NextResponse.json({
      success: true,
      settings: {
        categories: settings.categories.length > 0 ? settings.categories : DEFAULT_SETTINGS.categories,
        priceRangePct: settings.priceRangePct ?? DEFAULT_SETTINGS.priceRangePct,
      },
    });
  } catch (error: any) {
    console.error('GET /api/db/settings error:', error);
    return NextResponse.json({ success: false, error: error.message || 'Internal Server Error' }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest) {
  const { error: authError } = await requireStaff(request);
  if (authError) return authError;

  try {
    const body = await request.json();
    const settings = body.settings || body;

    const existing = await prisma.setting.findUnique({ where: { id: 'global' } });
    const categories = settings.categories !== undefined ? settings.categories : (existing?.categories ?? DEFAULT_SETTINGS.categories);
    const priceRangePct = settings.priceRangePct !== undefined ? Number(settings.priceRangePct) : (existing?.priceRangePct ?? DEFAULT_SETTINGS.priceRangePct);

    await prisma.setting.upsert({
      where: { id: 'global' },
      update: { categories, priceRangePct },
      create: { id: 'global', categories, priceRangePct },
    });

    return NextResponse.json({ success: true });
  } catch (error: any) {
    console.error('PATCH /api/db/settings error:', error);
    return NextResponse.json({ success: false, error: error.message || 'Internal Server Error' }, { status: 500 });
  }
}
