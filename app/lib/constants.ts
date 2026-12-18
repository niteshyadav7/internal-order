export const BALAJI_WHATSAPP_NUMBER = '919897592467';
export const BALAJI_PHONE_E164 = '+919897592467';
export const BALAJI_DISPLAY_PHONE = '+91 9897592467';
export const SITE_URL =
  process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/+$/, '') ||
  'https://balajitextiles.phyteam.com';

export function resolveEffectivePriceRangePct(
  itemPct?: number | null,
  globalPct?: number | null
): number {
  if (typeof itemPct === 'number' && Number.isFinite(itemPct) && itemPct >= 0) {
    return itemPct;
  }
  if (typeof globalPct === 'number' && Number.isFinite(globalPct) && globalPct >= 0) {
    return globalPct;
  }
  return 0;
}

export function formatPriceRange(
  price: number,
  pct: number | null = 0,
  minPrice?: number | null,
  maxPrice?: number | null
): string {
  if (!price || price <= 0) return 'N/A';
  if (
    minPrice !== undefined &&
    maxPrice !== undefined &&
    minPrice !== null &&
    maxPrice !== null &&
    minPrice > 0 &&
    maxPrice > 0
  ) {
    if (minPrice === maxPrice) {
      return `₹${minPrice.toLocaleString('en-IN')}`;
    }
    return `₹${minPrice.toLocaleString('en-IN')} - ₹${maxPrice.toLocaleString('en-IN')}`;
  }

  const safePct = typeof pct === 'number' && Number.isFinite(pct) && pct > 0 ? pct : 0;
  if (safePct === 0) {
    return `₹${price.toLocaleString('en-IN')}`;
  }

  const factor = safePct / 100;
  const min = Math.max(0, Math.round(price * (1 - factor)));
  const max = Math.round(price * (1 + factor));
  if (min === max) {
    return `₹${min.toLocaleString('en-IN')}`;
  }
  return `₹${min.toLocaleString('en-IN')} - ₹${max.toLocaleString('en-IN')}`;
}
