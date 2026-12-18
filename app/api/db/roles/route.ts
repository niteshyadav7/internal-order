import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '../../../lib/prisma';
import { requireAuth, requireStaff } from '../../../lib/apiAuth';
import { jsonWithEtag } from '../../../lib/httpCache';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const { error: authError } = await requireAuth(request);
  if (authError) return authError;

  try {
    const roles = await prisma.role.findMany();
    return jsonWithEtag(request, { success: true, roles });
  } catch (error: any) {
    console.error('GET /api/db/roles error:', error);
    return NextResponse.json({ success: false, error: error.message || 'Internal Server Error' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const { error: authError } = await requireStaff(request);
  if (authError) return authError;

  try {
    const body = await request.json();
    const role = body.role || body;
    if (!role?.id) {
      return NextResponse.json({ success: false, error: 'role.id is required' }, { status: 400 });
    }

    const saved = await prisma.role.upsert({
      where: { id: role.id },
      update: {
        name: role.name,
        description: role.description || '',
        allowedTabs: role.allowedTabs || [],
        isSystem: role.isSystem ?? false,
      },
      create: {
        id: role.id,
        name: role.name,
        description: role.description || '',
        allowedTabs: role.allowedTabs || [],
        createdAt: role.createdAt || new Date().toISOString(),
        isSystem: role.isSystem ?? false,
      },
    });
    return NextResponse.json({ success: true, role: saved });
  } catch (error: any) {
    console.error('POST /api/db/roles error:', error);
    return NextResponse.json({ success: false, error: error.message || 'Internal Server Error' }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  const { error: authError } = await requireStaff(request);
  if (authError) return authError;

  try {
    const { searchParams } = new URL(request.url);
    let id = searchParams.get('id');
    if (!id) {
      const body = await request.json().catch(() => ({}));
      id = body.id;
    }
    if (!id) {
      return NextResponse.json({ success: false, error: 'id is required' }, { status: 400 });
    }
    await prisma.role.delete({ where: { id } });
    return NextResponse.json({ success: true });
  } catch (error: any) {
    console.error('DELETE /api/db/roles error:', error);
    return NextResponse.json({ success: false, error: error.message || 'Internal Server Error' }, { status: 500 });
  }
}
