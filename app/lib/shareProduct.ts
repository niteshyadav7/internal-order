import { formatPriceRange, resolveEffectivePriceRangePct, SITE_URL } from './constants';
import { transformImageUrl, getSizedImageUrl } from './image';

export interface ShareableProduct {
  id?: string;
  nameEn: string;
  nameHi?: string;
  descEn?: string;
  price: number;
  unit: string;
  imageUrl?: string;
  category: string;
  code?: string;
  brand?: string;
  images?: Array<{ url: string; label?: string }>;
  variants?: Array<{ inStock?: boolean; isAbandoned?: boolean }>;
  priceRangePct?: number;
  minPrice?: number;
  maxPrice?: number;
  approvalStatus?: string;
  tempShareToken?: string;
  tempShareExpiresAt?: string;
}

export interface ShareMessageOptions {
  origin?: string;
  includePrice?: boolean;
  priceRangePct?: number;
  customNote?: string;
}

/**
 * Resolves the product's Cover Photo URL.
 * Admin & BulkImport always store the Cover Photo at images[0], falling back to imageUrl.
 */
export function getProductCoverImageUrl(product: ShareableProduct): string {
  const raw =
    product.images && product.images.length > 0 && product.images[0]?.url
      ? product.images[0].url
      : product.imageUrl || '';
  return raw ? transformImageUrl(raw) : '';
}

/**
 * Generates the canonical shareable product URL.
 * If the product is still pending approval and has a tempShareToken, automatically appends &token=...
 * so Vyaparis can view the product immediately while it remains hidden from the public catalog.
 */
export function getProductShareUrl(
  product: Pick<ShareableProduct, 'id' | 'code' | 'approvalStatus' | 'tempShareToken'>,
  origin?: string
): string {
  const base = (
    origin ||
    (typeof window !== 'undefined' ? window.location.origin : SITE_URL)
  ).replace(/\/+$/, '');
  const identifier = product.id || product.code || '';
  if (!identifier) return base;
  const needsTempToken =
    Boolean(product.tempShareToken) &&
    Boolean(product.approvalStatus && product.approvalStatus !== 'approved');
  const tokenQuery = needsTempToken
    ? `&token=${encodeURIComponent(product.tempShareToken!)}`
    : '';
  return `${base}/?product=${encodeURIComponent(identifier)}${tokenQuery}`;
}

/**
 * Generates a WhatsApp-ready promotional caption containing product details + link,
 * designed for 1-click copy/paste or native image+caption sharing into WhatsApp groups.
 */
export function buildProductShareMessage(
  product: ShareableProduct,
  options: ShareMessageOptions = {}
): string {
  const {
    origin,
    includePrice = true,
    priceRangePct = 0,
    customNote = '',
  } = options;

  const shareUrl = getProductShareUrl(product, origin);
  const lines: string[] = [];

  lines.push('✨ *Balaji Textiles — New Arrival* ✨');
  if (customNote.trim()) {
    lines.push(customNote.trim());
  }

  const titleLine = `📌 *${product.nameEn}*${product.code ? ` (Code: ${product.code})` : ''}`;
  lines.push(titleLine);

  const metaParts: string[] = [];
  if (product.category) metaParts.push(`Category: ${product.category}`);
  if (product.brand) metaParts.push(`Brand: ${product.brand}`);
  if (metaParts.length > 0) {
    lines.push(`🏷️ ${metaParts.join(' | ')}`);
  }

  if (includePrice && product.price > 0) {
    const pct = resolveEffectivePriceRangePct(product.priceRangePct, priceRangePct);
    const priceText = formatPriceRange(
      product.price,
      pct,
      product.minPrice,
      product.maxPrice
    );
    lines.push(`💰 Price: ${priceText} / ${product.unit || 'Pcs'}`);
  }

  const activeVariantsCount = (product.variants || []).filter(
    (v) => v.inStock !== false && !v.isAbandoned
  ).length;
  const totalMediaCount =
    activeVariantsCount > 0
      ? activeVariantsCount
      : product.images && product.images.length > 1
        ? product.images.length
        : 0;

  if (totalMediaCount > 1) {
    lines.push(`🎨 ${totalMediaCount} Designs Available`);
  }

  lines.push('');
  lines.push('👇 View all designs & order directly:');
  lines.push(shareUrl);

  return lines.join('\n');
}

/**
 * Fetches the product's cover photo as a Blob:
 *  - Fast path (0 Vercel Origin Transfer): If the cover is on Cloudinary, fetches the
 *    WhatsApp-safe JPEG directly from Cloudinary CDN (supports CORS).
 *  - Fallback: Uses our same-origin /api/product/[id]/cover proxy for Google Drive,
 *    Firebase Storage, or inline base64 images.
 */
export async function fetchProductCoverBlob(
  productId: string,
  tempShareToken?: string,
  directCoverUrl?: string
): Promise<Blob | null> {
  if (
    directCoverUrl &&
    directCoverUrl.startsWith('https://res.cloudinary.com/')
  ) {
    try {
      const jpegUrl = getSizedImageUrl(directCoverUrl, 'og');
      const directRes = await fetch(jpegUrl, { mode: 'cors', cache: 'force-cache' });
      if (directRes.ok) {
        const blob = await directRes.blob();
        if (blob.type.startsWith('image/')) return blob;
      }
    } catch {
      // Fall through to same-origin proxy
    }
  }

  if (!productId) return null;
  try {
    const tokenQuery = tempShareToken
      ? `?token=${encodeURIComponent(tempShareToken)}`
      : '';
    const res = await fetch(
      `/api/product/${encodeURIComponent(productId)}/cover${tokenQuery}`,
      {
        cache: 'force-cache',
      }
    );
    if (!res.ok) return null;
    const blob = await res.blob();
    if (!blob.type.startsWith('image/')) return null;
    return blob;
  } catch (err) {
    console.warn('Failed to fetch product cover blob:', err);
    return null;
  }
}

/**
 * Converts a Blob into a File object suitable for Web Share API Level 2 (navigator.share({ files })).
 */
export async function fetchProductCoverFile(
  product: Pick<ShareableProduct, 'id' | 'nameEn' | 'code' | 'tempShareToken' | 'images' | 'imageUrl'>
): Promise<File | null> {
  if (!product.id) return null;
  const coverUrl = getProductCoverImageUrl(product as ShareableProduct);
  const blob = await fetchProductCoverBlob(product.id, product.tempShareToken, coverUrl);
  if (!blob) return null;

  const safeSlug = (product.nameEn || product.code || 'balaji-product')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);

  const ext = blob.type.includes('png')
    ? 'png'
    : blob.type.includes('webp')
      ? 'webp'
      : 'jpg';
  const mime = blob.type || 'image/jpeg';

  return new File([blob], `${safeSlug || 'product'}.${ext}`, { type: mime });
}

/**
 * Converts any image blob to PNG (required by Chromium ClipboardItem for images)
 * and writes it to the system clipboard so desktop WhatsApp Web users can paste directly.
 */
export async function copyProductCoverImageToClipboard(
  productId: string,
  tempShareToken?: string,
  directCoverUrl?: string
): Promise<boolean> {
  if (
    typeof window === 'undefined' ||
    typeof navigator === 'undefined' ||
    !navigator.clipboard ||
    typeof ClipboardItem === 'undefined'
  ) {
    return false;
  }

  const blob = await fetchProductCoverBlob(productId, tempShareToken, directCoverUrl);
  if (!blob) return false;

  try {
    let pngBlob: Blob = blob;
    if (blob.type !== 'image/png') {
      const bitmapUrl = URL.createObjectURL(blob);
      try {
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
          const el = new Image();
          el.onload = () => resolve(el);
          el.onerror = reject;
          el.src = bitmapUrl;
        });
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth || img.width;
        canvas.height = img.naturalHeight || img.height;
        const ctx = canvas.getContext('2d');
        if (!ctx) return false;
        ctx.drawImage(img, 0, 0);
        const converted = await new Promise<Blob | null>((resolve) =>
          canvas.toBlob((b) => resolve(b), 'image/png')
        );
        if (!converted) return false;
        pngBlob = converted;
      } finally {
        URL.revokeObjectURL(bitmapUrl);
      }
    }

    await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlob })]);
    return true;
  } catch (err) {
    console.warn('Clipboard image copy failed:', err);
    return false;
  }
}
