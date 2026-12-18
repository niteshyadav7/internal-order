import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '../../../lib/prisma';
import { getRequestAuth, requireAuth, requireStaff } from '../../../lib/apiAuth';
import { jsonWithEtag } from '../../../lib/httpCache';

export const dynamic = 'force-dynamic';

// Helper to normalize Prisma User row into UserProfile shape
function serializeUser(u: any) {
  if (!u) return null;
  return {
    uid: u.uid,
    email: u.email,
    name: u.name,
    status: u.status,
    createdAt: u.createdAt,
    ...(u.customDetails !== null && u.customDetails !== undefined ? { customDetails: u.customDetails } : {}),
    registrationCompleted: u.registrationCompleted,
    ...(u.requestedFirmName ? { requestedFirmName: u.requestedFirmName } : {}),
    role: u.role,
    ...(u.plainPassword ? { plainPassword: u.plainPassword } : {}),
    ...(Array.isArray(u.fcmTokens) && u.fcmTokens.length > 0 ? { fcmTokens: u.fcmTokens } : {}),
  };
}

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const uid = searchParams.get('uid');

    if (uid) {
      const auth = await getRequestAuth(request, true);
      if (!auth.isAuthenticated) {
        return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
      }
      if (!auth.isStaff && auth.uid !== uid) {
        return NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 });
      }
      const user = await prisma.user.findUnique({ where: { uid } });
      return NextResponse.json({ success: true, user: serializeUser(user) });
    }

    const { error: staffErr } = await requireStaff(request);
    if (staffErr) return staffErr;

    const users = await prisma.user.findMany({
      orderBy: { createdAt: 'desc' },
      take: 1000,
    });
    return jsonWithEtag(request, {
      success: true,
      users: users.map(serializeUser),
    });
  } catch (error: any) {
    console.error('GET /api/db/users error:', error);
    return NextResponse.json({ success: false, error: error.message || 'Internal Server Error' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { action } = body;

    if (action === 'getOrCreate') {
      const { auth, error: authError } = await requireAuth(request);
      if (authError) return authError;
      const { uid, email, name } = body;
      if (!uid) {
        return NextResponse.json({ success: false, error: 'uid is required' }, { status: 400 });
      }
      if (!auth.isAdminCookie && auth.uid !== uid) {
        return NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 });
      }

      const existing = await prisma.user.findUnique({ where: { uid } });
      if (existing) {
        return NextResponse.json({ success: true, user: serializeUser(existing) });
      }

      // Check if user was pre-registered by Admin using their email (case-insensitive)
      if (email) {
        const preRegistered = await prisma.user.findFirst({
          where: {
            email: {
              equals: email.trim(),
              mode: 'insensitive',
            },
          },
        });

        if (preRegistered) {
          const oldUid = preRegistered.uid;
          const merged = await prisma.user.upsert({
            where: { uid },
            update: {
              email: preRegistered.email,
              name: preRegistered.name,
              status: preRegistered.status,
              customDetails: preRegistered.customDetails ?? undefined,
              registrationCompleted: preRegistered.registrationCompleted ?? false,
              requestedFirmName: preRegistered.requestedFirmName,
              role: preRegistered.role || 'client',
              plainPassword: preRegistered.plainPassword,
              fcmTokens: preRegistered.fcmTokens,
            },
            create: {
              uid,
              email: preRegistered.email,
              name: preRegistered.name,
              status: preRegistered.status,
              createdAt: preRegistered.createdAt,
              customDetails: preRegistered.customDetails ?? undefined,
              registrationCompleted: preRegistered.registrationCompleted ?? false,
              requestedFirmName: preRegistered.requestedFirmName,
              role: preRegistered.role || 'client',
              plainPassword: preRegistered.plainPassword,
              fcmTokens: preRegistered.fcmTokens,
            },
          });

          if (oldUid !== uid) {
            await prisma.user.delete({ where: { uid: oldUid } }).catch(() => {});
          }

          return NextResponse.json({ success: true, user: serializeUser(merged) });
        }
      }

      const newUser = await prisma.user.create({
        data: {
          uid,
          email: email || '',
          name: name || (email ? email.split('@')[0] : 'User'),
          status: 'pending',
          createdAt: new Date().toISOString(),
          registrationCompleted: false,
          role: 'client',
        },
      });

      return NextResponse.json({ success: true, user: serializeUser(newUser) });
    }

    if (action === 'syncAdmin') {
      const { error: staffErr } = await requireStaff(request);
      if (staffErr) return staffErr;
      const { uid, email } = body;
      if (!uid || !email) {
        return NextResponse.json({ success: false, error: 'uid and email are required' }, { status: 400 });
      }

      const existing = await prisma.user.findUnique({ where: { uid } });
      if (!existing || existing.status !== 'approved') {
        await prisma.user.upsert({
          where: { uid },
          update: {
            email,
            name: existing?.name || 'System Admin',
            status: 'approved',
            registrationCompleted: true,
            role: 'admin',
          },
          create: {
            uid,
            email,
            name: 'System Admin',
            status: 'approved',
            createdAt: new Date().toISOString(),
            registrationCompleted: true,
            role: 'admin',
          },
        });
      }

      return NextResponse.json({ success: true });
    }

    if (action === 'preRegister') {
      const { error: staffErr } = await requireStaff(request);
      if (staffErr) return staffErr;
      const { profile } = body;
      const generatedUid = `pre_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
      const created = await prisma.user.create({
        data: {
          uid: generatedUid,
          email: profile.email || '',
          name: profile.name || '',
          status: profile.status || 'approved',
          createdAt: new Date().toISOString(),
          customDetails: profile.customDetails ?? undefined,
          registrationCompleted: profile.registrationCompleted ?? false,
          requestedFirmName: profile.requestedFirmName ?? null,
          role: profile.role || 'client',
          plainPassword: profile.plainPassword ?? null,
          fcmTokens: profile.fcmTokens || [],
        },
      });
      return NextResponse.json({ success: true, user: serializeUser(created) });
    }

    return NextResponse.json({ success: false, error: 'Unknown action' }, { status: 400 });
  } catch (error: any) {
    console.error('POST /api/db/users error:', error);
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
    const { uid, action, details, token } = body;

    if (!uid) {
      return NextResponse.json({ success: false, error: 'uid is required' }, { status: 400 });
    }

    // Non-staff users can only update their own profile
    if (!auth.isStaff && auth.uid !== uid) {
      return NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 });
    }

    if (action === 'addFcmToken' && token) {
      const existing = await prisma.user.findUnique({ where: { uid } });
      if (!existing) {
        return NextResponse.json({ success: false, error: 'User not found' }, { status: 404 });
      }
      const nextTokens = Array.from(new Set([...(existing.fcmTokens || []), token]));
      await prisma.user.update({
        where: { uid },
        data: { fcmTokens: nextTokens },
      });
      return NextResponse.json({ success: true });
    }

    const updateData: any = {};
    if (details) {
      if (details.name !== undefined) updateData.name = details.name;
      if (details.customDetails !== undefined) updateData.customDetails = details.customDetails;
      if (details.registrationCompleted !== undefined) updateData.registrationCompleted = details.registrationCompleted;
      if (details.requestedFirmName !== undefined) updateData.requestedFirmName = details.requestedFirmName;
      if (details.fcmTokens !== undefined) updateData.fcmTokens = details.fcmTokens;

      // Privileged fields (role, status, email, plainPassword) can only be modified by Staff/Admin
      if (auth.isStaff) {
        if (details.email !== undefined) updateData.email = details.email;
        if (details.status !== undefined) updateData.status = details.status;
        if (details.role !== undefined) updateData.role = details.role;
        if (details.plainPassword !== undefined) updateData.plainPassword = details.plainPassword;
      }
    }

    await prisma.user.update({
      where: { uid },
      data: updateData,
    });

    return NextResponse.json({ success: true });
  } catch (error: any) {
    console.error('PATCH /api/db/users error:', error);
    return NextResponse.json({ success: false, error: error.message || 'Internal Server Error' }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  const { error: staffErr } = await requireStaff(request);
  if (staffErr) return staffErr;

  try {
    const { searchParams } = new URL(request.url);
    let uid = searchParams.get('uid');
    if (!uid) {
      const body = await request.json().catch(() => ({}));
      uid = body.uid;
    }

    if (!uid) {
      return NextResponse.json({ success: false, error: 'uid is required' }, { status: 400 });
    }

    await prisma.user.delete({ where: { uid } });
    return NextResponse.json({ success: true });
  } catch (error: any) {
    console.error('DELETE /api/db/users error:', error);
    return NextResponse.json({ success: false, error: error.message || 'Internal Server Error' }, { status: 500 });
  }
}
