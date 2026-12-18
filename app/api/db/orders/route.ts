import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '../../../lib/prisma';
import { getRequestAuth, requireAuth, requireStaff } from '../../../lib/apiAuth';
import { jsonWithEtag } from '../../../lib/httpCache';

export const dynamic = 'force-dynamic';

function serializeOrder(o: any) {
  if (!o) return null;
  const out: any = {
    id: o.id,
    userUid: o.userUid,
    userName: o.userName,
    userEmail: o.userEmail,
    items: o.items || [],
    status: o.status,
    createdAt: o.createdAt,
  };
  if (o.userFirmName) out.userFirmName = o.userFirmName;
  if (o.completedAt) out.completedAt = o.completedAt;
  if (o.trackingNumber) out.trackingNumber = o.trackingNumber;
  if (o.adminNotes) out.adminNotes = o.adminNotes;
  if (o.salesmanNotes) out.salesmanNotes = o.salesmanNotes;
  if (o.assignedSalesmanUid) out.assignedSalesmanUid = o.assignedSalesmanUid;
  if (o.assignedSalesmanName) out.assignedSalesmanName = o.assignedSalesmanName;
  if (o.collaborators) out.collaborators = o.collaborators;
  return out;
}

export async function GET(request: NextRequest) {
  try {
    const auth = await getRequestAuth(request, true);
    if (!auth.isAuthenticated) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const requestedLimit = parseInt(searchParams.get('limit') || '150', 10);
    const takeLimit = Number.isFinite(requestedLimit)
      ? Math.max(10, Math.min(500, requestedLimit))
      : 150;

    // Staff/Admin see recent orders; clients only see their own orders
    const orders = await prisma.order.findMany({
      where: auth.isStaff ? undefined : { userUid: auth.uid || '__none__' },
      orderBy: { createdAt: 'desc' },
      take: takeLimit,
    });
    return jsonWithEtag(request, {
      success: true,
      orders: orders.map(serializeOrder),
    });
  } catch (error: any) {
    console.error('GET /api/db/orders error:', error);
    return NextResponse.json({ success: false, error: error.message || 'Internal Server Error' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { action } = body;

    if (!action || action === 'create') {
      const { auth, error: authError } = await requireAuth(request);
      if (authError) return authError;
      const order = body.order || body;
      if (!auth.isAdminCookie && auth.uid && order.userUid !== auth.uid) {
        return NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 });
      }
      const created = await prisma.order.create({
        data: {
          userUid: order.userUid,
          userName: order.userName,
          userEmail: order.userEmail,
          userFirmName: order.userFirmName ?? null,
          items: order.items || [],
          status: 'pending',
          createdAt: new Date().toISOString(),
          trackingNumber: order.trackingNumber ?? null,
          adminNotes: order.adminNotes ?? null,
          salesmanNotes: order.salesmanNotes ?? null,
          assignedSalesmanUid: order.assignedSalesmanUid ?? null,
          assignedSalesmanName: order.assignedSalesmanName ?? null,
          collaborators: order.collaborators ?? undefined,
        },
      });
      return NextResponse.json({ success: true, order: serializeOrder(created) });
    }

    // All remaining order actions (claim/complete/release/join/leave/updateItemPrep/addSalesmanNote) are Staff-only
    const { error: staffErr } = await requireStaff(request);
    if (staffErr) return staffErr;

    if (action === 'claim') {
      const { orderId, salesmanUid, salesmanName } = body;
      await prisma.order.update({
        where: { id: orderId },
        data: {
          status: 'processing',
          assignedSalesmanUid: salesmanUid,
          assignedSalesmanName: salesmanName,
        },
      });
      return NextResponse.json({ success: true });
    }

    if (action === 'complete') {
      const { orderId } = body;
      await prisma.order.update({
        where: { id: orderId },
        data: {
          status: 'completed',
          completedAt: new Date().toISOString(),
        },
      });
      return NextResponse.json({ success: true });
    }

    if (action === 'release') {
      const { orderId } = body;
      await prisma.order.update({
        where: { id: orderId },
        data: {
          status: 'pending',
          assignedSalesmanUid: null,
          assignedSalesmanName: null,
          collaborators: [],
        },
      });
      return NextResponse.json({ success: true });
    }

    if (action === 'join') {
      const { orderId, salesmanUid, salesmanName } = body;
      const existing = await prisma.order.findUnique({ where: { id: orderId } });
      if (!existing) {
        return NextResponse.json({ success: false, error: 'Order not found' }, { status: 404 });
      }
      const currentCollaborators = Array.isArray(existing.collaborators) ? (existing.collaborators as any[]) : [];
      if (existing.assignedSalesmanUid === salesmanUid || currentCollaborators.some((c: any) => c.uid === salesmanUid)) {
        return NextResponse.json({ success: true });
      }
      const updatedCollaborators = [
        ...currentCollaborators,
        {
          uid: salesmanUid,
          name: salesmanName,
          joinedAt: new Date().toISOString(),
        },
      ];
      await prisma.order.update({
        where: { id: orderId },
        data: {
          collaborators: updatedCollaborators,
          status: 'processing',
        },
      });
      return NextResponse.json({ success: true });
    }

    if (action === 'leave') {
      const { orderId, salesmanUid } = body;
      const existing = await prisma.order.findUnique({ where: { id: orderId } });
      if (!existing) {
        return NextResponse.json({ success: false, error: 'Order not found' }, { status: 404 });
      }
      const currentCollaborators = (Array.isArray(existing.collaborators) ? (existing.collaborators as any[]) : []).filter(
        (c: any) => c.uid !== salesmanUid
      );

      if (existing.assignedSalesmanUid === salesmanUid) {
        if (currentCollaborators.length > 0) {
          const newPrimary = currentCollaborators[0];
          const remaining = currentCollaborators.slice(1);
          await prisma.order.update({
            where: { id: orderId },
            data: {
              assignedSalesmanUid: newPrimary.uid,
              assignedSalesmanName: newPrimary.name,
              collaborators: remaining,
            },
          });
        } else {
          await prisma.order.update({
            where: { id: orderId },
            data: {
              status: 'pending',
              assignedSalesmanUid: null,
              assignedSalesmanName: null,
              collaborators: [],
            },
          });
        }
      } else {
        await prisma.order.update({
          where: { id: orderId },
          data: {
            collaborators: currentCollaborators,
          },
        });
      }
      return NextResponse.json({ success: true });
    }

    if (action === 'updateItemPrep') {
      const { orderId, itemIndex, prepStatus, salesmanUid, salesmanName } = body;
      const existing = await prisma.order.findUnique({ where: { id: orderId } });
      if (!existing) {
        return NextResponse.json({ success: false, error: 'Order not found' }, { status: 404 });
      }
      const items = Array.isArray(existing.items) ? [...(existing.items as any[])] : [];
      if (!items[itemIndex]) {
        return NextResponse.json({ success: false, error: 'Item not found in order' }, { status: 404 });
      }
      items[itemIndex] = {
        ...items[itemIndex],
        prepStatus,
        pickedByUid: salesmanUid,
        pickedByName: salesmanName,
        pickedAt: new Date().toISOString(),
      };
      await prisma.order.update({
        where: { id: orderId },
        data: { items },
      });
      return NextResponse.json({ success: true });
    }

    if (action === 'addSalesmanNote') {
      const { orderId, note } = body;
      await prisma.order.update({
        where: { id: orderId },
        data: { salesmanNotes: note },
      });
      return NextResponse.json({ success: true });
    }

    return NextResponse.json({ success: false, error: 'Unknown action' }, { status: 400 });
  } catch (error: any) {
    console.error('POST /api/db/orders error:', error);
    return NextResponse.json({ success: false, error: error.message || 'Internal Server Error' }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const auth = await getRequestAuth(request, true);
    if (!auth.isAuthenticated) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const body = await request.json();
    const { id, details } = body;
    if (!id) {
      return NextResponse.json({ success: false, error: 'id is required' }, { status: 400 });
    }

    if (!auth.isStaff) {
      const existing = await prisma.order.findUnique({ where: { id }, select: { userUid: true } });
      if (!existing || existing.userUid !== auth.uid) {
        return NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 });
      }
    }

    const updateData: any = {};
    const fields = [
      'userUid', 'userName', 'userEmail', 'userFirmName', 'items', 'status',
      'completedAt', 'trackingNumber', 'adminNotes', 'salesmanNotes',
      'assignedSalesmanUid', 'assignedSalesmanName', 'collaborators',
    ];
    for (const key of fields) {
      if (details && details[key] !== undefined) {
        updateData[key] = details[key];
      }
    }

    await prisma.order.update({
      where: { id },
      data: updateData,
    });
    return NextResponse.json({ success: true });
  } catch (error: any) {
    console.error('PATCH /api/db/orders error:', error);
    return NextResponse.json({ success: false, error: error.message || 'Internal Server Error' }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const auth = await getRequestAuth(request, true);
    if (!auth.isAuthenticated) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    let id = searchParams.get('id');
    if (!id) {
      const body = await request.json().catch(() => ({}));
      id = body.id;
    }

    if (!id) {
      return NextResponse.json({ success: false, error: 'id is required' }, { status: 400 });
    }

    if (!auth.isStaff) {
      const existing = await prisma.order.findUnique({ where: { id }, select: { userUid: true } });
      if (!existing || existing.userUid !== auth.uid) {
        return NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 });
      }
    }

    await prisma.order.delete({ where: { id } });
    return NextResponse.json({ success: true });
  } catch (error: any) {
    console.error('DELETE /api/db/orders error:', error);
    return NextResponse.json({ success: false, error: error.message || 'Internal Server Error' }, { status: 500 });
  }
}
