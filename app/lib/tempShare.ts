export interface TempShareTarget {
  approvalStatus?: string | null;
  isAbandoned?: boolean | null;
  tempShareToken?: string | null;
  tempShareExpiresAt?: string | null;
}

/**
 * Checks if a provided temporary share token matches the product and has not expired.
 */
export function isValidTempShareToken(
  product: TempShareTarget | null | undefined,
  providedToken?: string | null,
  nowMs: number = Date.now()
): boolean {
  if (!product || !providedToken || !product.tempShareToken) return false;
  if (providedToken.trim() !== product.tempShareToken) return false;
  if (product.tempShareExpiresAt) {
    const exp = Date.parse(product.tempShareExpiresAt);
    if (!Number.isNaN(exp) && exp < nowMs) {
      return false;
    }
  }
  return true;
}

/**
 * Determines whether a product can be viewed publicly (either approved, or accessed via
 * a valid unexpired temporary share token while awaiting 2-way approval).
 */
export function canPubliclyViewProduct(
  product: TempShareTarget | null | undefined,
  providedToken?: string | null,
  nowMs: number = Date.now()
): boolean {
  if (!product || product.isAbandoned) return false;
  if (!product.approvalStatus || product.approvalStatus === 'approved') {
    return true;
  }
  return isValidTempShareToken(product, providedToken, nowMs);
}

export function buildTempShareExpiryIso(days: number = 7, nowMs: number = Date.now()): string {
  return new Date(nowMs + days * 24 * 60 * 60 * 1000).toISOString();
}
