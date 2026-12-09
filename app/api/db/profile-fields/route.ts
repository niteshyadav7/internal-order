import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '../../../lib/prisma';
import { requireStaff } from '../../../lib/apiAuth';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    let fields = await prisma.profileField.findMany({
      orderBy: { createdAt: 'asc' },
    });

    const initMeta = await prisma.metadata.findUnique({ where: { id: 'fields_init' } });
    if (!initMeta) {
      const defaultField = await prisma.profileField.create({
        data: {
          labelEn: 'Firm Name',
          labelHi: 'फर्म का नाम',
          type: 'text',
          required: true,
          createdAt: new Date().toISOString(),
        },
      });
      await prisma.metadata.upsert({
        where: { id: 'fields_init' },
        update: { data: { initialized: true } },
        create: { id: 'fields_init', data: { initialized: true } },
      });
      fields = [...fields, defaultField];
    }

    return NextResponse.json({ success: true, fields });
  } catch (error: any) {
    console.error('GET /api/db/profile-fields error:', error);
    return NextResponse.json({ success: false, error: error.message || 'Internal Server Error' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const { error: authError } = await requireStaff(request);
  if (authError) return authError;

  try {
    const body = await request.json();
    const field = body.field || body;
    const created = await prisma.profileField.create({
      data: {
        labelEn: field.labelEn,
        labelHi: field.labelHi,
        type: field.type || 'text',
        required: Boolean(field.required),
        createdAt: new Date().toISOString(),
      },
    });
    return NextResponse.json({ success: true, field: created });
  } catch (error: any) {
    console.error('POST /api/db/profile-fields error:', error);
    return NextResponse.json({ success: false, error: error.message || 'Internal Server Error' }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest) {
  const { error: authError } = await requireStaff(request);
  if (authError) return authError;

  try {
    const body = await request.json();
    const { id, updates } = body;
    if (!id) {
      return NextResponse.json({ success: false, error: 'id is required' }, { status: 400 });
    }
    const updateData: any = {};
    if (updates?.labelEn !== undefined) updateData.labelEn = updates.labelEn;
    if (updates?.labelHi !== undefined) updateData.labelHi = updates.labelHi;
    if (updates?.type !== undefined) updateData.type = updates.type;
    if (updates?.required !== undefined) updateData.required = updates.required;

    await prisma.profileField.update({
      where: { id },
      data: updateData,
    });
    return NextResponse.json({ success: true });
  } catch (error: any) {
    console.error('PATCH /api/db/profile-fields error:', error);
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
    await prisma.profileField.delete({ where: { id } });
    return NextResponse.json({ success: true });
  } catch (error: any) {
    console.error('DELETE /api/db/profile-fields error:', error);
    return NextResponse.json({ success: false, error: error.message || 'Internal Server Error' }, { status: 500 });
  }
}
