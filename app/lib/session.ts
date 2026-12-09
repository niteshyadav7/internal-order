import crypto from 'crypto';

const SESSION_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

function getSessionSecret(): string {
  // Prefer dedicated SESSION_SECRET; fall back to deriving from existing server-only secrets
  const explicit = process.env.ADMIN_SESSION_SECRET || process.env.SESSION_SECRET;
  if (explicit && explicit.length >= 16) return explicit;

  const fallbackMaterial = [
    process.env.ADMIN_PASSWORD || '',
    process.env.DATABASE_URL || '',
    process.env.CLOUDINARY_API_SECRET || '',
    'balaji-admin-session-v1',
  ].join('|');

  return crypto.createHash('sha256').update(fallbackMaterial).digest('hex');
}

/**
 * Creates an HMAC-SHA256 signed, expiring admin session token:
 *   `<base64url(payload)>.<base64url(hmac)>`
 */
export function createAdminSessionToken(email: string): string {
  const payload = JSON.stringify({
    email: email.trim().toLowerCase(),
    exp: Date.now() + SESSION_TTL_MS,
  });
  const encodedPayload = Buffer.from(payload, 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encodedPayload)
    .digest('base64url');

  return `${encodedPayload}.${sig}`;
}

/**
 * Verifies the HMAC-SHA256 signature (constant-time) and expiration of an
 * `admin_session` cookie value. Returns the verified email or null if invalid/forged/expired.
 */
export function verifyAdminSessionToken(token: string | undefined | null): string | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;

  const [encodedPayload, providedSig] = parts;
  if (!encodedPayload || !providedSig) return null;

  try {
    const expectedSig = crypto
      .createHmac('sha256', getSessionSecret())
      .update(encodedPayload)
      .digest('base64url');

    const a = Buffer.from(providedSig, 'utf8');
    const b = Buffer.from(expectedSig, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return null;
    }

    const decoded = JSON.parse(Buffer.from(encodedPayload, 'base64url').toString('utf8'));
    if (!decoded || typeof decoded.email !== 'string' || typeof decoded.exp !== 'number') {
      return null;
    }
    if (Date.now() > decoded.exp) {
      return null;
    }

    return decoded.email.toLowerCase();
  } catch {
    return null;
  }
}
