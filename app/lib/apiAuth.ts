import { NextRequest, NextResponse } from 'next/server';
import { getAdminAuth } from './firebaseAdmin';
import { prisma } from './prisma';
import { verifyAdminSessionToken } from './session';

export interface RequestAuth {
  isAuthenticated: boolean;
  isAdminCookie: boolean;
  isStaff: boolean;
  uid: string | null;
  email: string | null;
  role: string | null;
}

/**
 * Extracts and verifies caller identity from either:
 *  1) HTTP-only `admin_session` cookie (set by /api/admin/login), OR
 *  2) `Authorization: Bearer <firebase-id-token>` header
 */
export async function getRequestAuth(request: NextRequest, checkStaffRole = false): Promise<RequestAuth> {
  const rawAdminCookie = request.cookies.get('admin_session')?.value || null;
  const adminCookie = verifyAdminSessionToken(rawAdminCookie);
  const authHeader = request.headers.get('authorization') || '';
  const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;

  let uid: string | null = null;
  let email: string | null = adminCookie;
  let role: string | null = adminCookie ? 'admin' : null;
  let isStaff = Boolean(adminCookie);

  if (bearerToken) {
    try {
      const decoded = await getAdminAuth().verifyIdToken(bearerToken);
      uid = decoded.uid || null;
      email = decoded.email || email;
    } catch {
      // Fallback: verify via Google Identity Toolkit if Admin SDK key isn't present
      const apiKey = process.env.NEXT_PUBLIC_FIREBASE_API_KEY;
      if (apiKey) {
        try {
          const res = await fetch(
            `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${apiKey}`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ idToken: bearerToken }),
            }
          );
          if (res.ok) {
            const data = await res.json();
            if (data.users?.[0]) {
              uid = data.users[0].localId || null;
              email = data.users[0].email || email;
            }
          }
        } catch {
          // ignore
        }
      }
    }
  }

  // If caller is authenticated via Firebase token (not admin_session cookie) and
  // route requires staff privileges, check their role in Supabase PostgreSQL.
  if (!isStaff && checkStaffRole && uid) {
    const expectedAdminEmail = (process.env.ADMIN_EMAIL || 'admin@gmail.com').toLowerCase();
    if (email && email.toLowerCase() === expectedAdminEmail) {
      isStaff = true;
      role = 'admin';
    } else {
      const dbUser = await prisma.user.findUnique({
        where: { uid },
        select: { role: true, status: true },
      });
      if (dbUser && dbUser.status === 'approved' && dbUser.role && dbUser.role !== 'client') {
        isStaff = true;
        role = dbUser.role;
      } else if (dbUser) {
        role = dbUser.role;
      }
    }
  }

  const isAuthenticated = Boolean(adminCookie || uid);
  return {
    isAuthenticated,
    isAdminCookie: Boolean(adminCookie),
    isStaff,
    uid,
    email,
    role,
  };
}

export async function requireAuth(request: NextRequest): Promise<{ auth: RequestAuth; error: NextResponse | null }> {
  const auth = await getRequestAuth(request, false);
  if (!auth.isAuthenticated) {
    return {
      auth,
      error: NextResponse.json({ success: false, error: 'Unauthorized: Please sign in.' }, { status: 401 }),
    };
  }
  return { auth, error: null };
}

export async function requireStaff(request: NextRequest): Promise<{ auth: RequestAuth; error: NextResponse | null }> {
  const auth = await getRequestAuth(request, true);
  if (!auth.isAuthenticated) {
    return {
      auth,
      error: NextResponse.json({ success: false, error: 'Unauthorized: Please sign in.' }, { status: 401 }),
    };
  }
  if (!auth.isStaff) {
    return {
      auth,
      error: NextResponse.json({ success: false, error: 'Forbidden: Staff or Admin access required.' }, { status: 403 }),
    };
  }
  return { auth, error: null };
}
