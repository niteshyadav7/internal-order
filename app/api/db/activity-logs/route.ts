import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '../../../lib/prisma';
import { requireStaff } from '../../../lib/apiAuth';
import { jsonWithEtag } from '../../../lib/httpCache';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const { error: authError } = await requireStaff(request);
  if (authError) return authError;

  try {
    const logs = await prisma.activityLog.findMany({
      orderBy: { timestamp: 'desc' },
      take: 200,
    });
    return jsonWithEtag(request, { success: true, logs });
  } catch (error: any) {
    console.error('GET /api/db/activity-logs error:', error);
    return NextResponse.json({ success: false, error: error.message || 'Internal Server Error' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const { error: authError } = await requireStaff(request);
  if (authError) return authError;

  try {
    const body = await request.json();
    const entry = body.entry || body;
    const created = await prisma.activityLog.create({
      data: {
        action: entry.action,
        performerUid: entry.performerUid,
        performerName: entry.performerName,
        performerEmail: entry.performerEmail,
        performerRole: entry.performerRole ?? null,
        details: entry.details,
        targetProductId: entry.targetProductId ?? null,
        targetProductName: entry.targetProductName ?? null,
        timestamp: entry.timestamp || new Date().toISOString(),
      },
    });
    return NextResponse.json({ success: true, log: created });
  } catch (error: any) {
    console.error('POST /api/db/activity-logs error:', error);
    return NextResponse.json({ success: false, error: error.message || 'Internal Server Error' }, { status: 500 });
  }
}
