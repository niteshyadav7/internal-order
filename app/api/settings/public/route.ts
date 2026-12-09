import { NextResponse } from 'next/server';
import { prisma } from '../../../lib/prisma';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const settings = await prisma.setting.findUnique({ where: { id: 'global' } });

    const payload = settings
      ? {
          success: true,
          settings: {
            categories: settings.categories,
            priceRangePct: settings.priceRangePct,
          },
        }
      : {
          success: true,
          settings: {
            priceRangePct: 5,
            categories: [],
          },
        };

    return NextResponse.json(payload, {
      headers: {
        'Cache-Control': 'public, s-maxage=120, stale-while-revalidate=600',
      },
    });
  } catch (error: any) {
    console.error('Error fetching public settings:', error);
    return NextResponse.json(
      { success: false, error: error.message || 'Internal Server Error' },
      { status: 500 }
    );
  }
}
