export const BALAJI_WHATSAPP_NUMBER = '919897592467';
export const BALAJI_PHONE_E164 = '+919897592467';
export const BALAJI_DISPLAY_PHONE = '+91 9897592467';
export const SITE_URL =
  process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/+$/, '') ||
  'https://balajitextiles.phyteam.com';

export function formatPriceRange(
  price: number,
  pct: number = 5,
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
    return `₹${minPrice.toLocaleString('en-IN')} - ₹${maxPrice.toLocaleString('en-IN')}`;
  }
  if (pct === 0) {
    return `₹${price.toLocaleString('en-IN')} - ₹${price.toLocaleString('en-IN')}`;
  }
  const factor = pct / 100;
  let min = price * (1 - factor);
  let max = price * (1 + factor);
  if (price >= 10000) {
    min = Math.floor(min / 1000) * 1000;
    max = Math.ceil(max / 1000) * 1000;
  } else if (price >= 1000) {
    min = Math.floor(min / 100) * 100;
    max = Math.ceil(max / 100) * 100;
  } else {
    min = Math.floor(min / 10) * 10;
    max = Math.ceil(max / 10) * 10;
  }
  return `₹${min.toLocaleString('en-IN')} - ₹${max.toLocaleString('en-IN')}`;
}
