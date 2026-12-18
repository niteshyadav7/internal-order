import type { ProductImage, ProductVariant } from './db';

export interface PerPhotoTagInput {
  id: string;
  url: string;
  designNo?: string;
  location?: string;
}

/**
 * Given a previous photo's design number (e.g. "101", "D-09", "A12"),
 * suggests the next sequential design number ("102", "D-10", "A13").
 * Returns null if the input does not end with digits.
 */
export function suggestNextDesignNo(prevDesignNo: string | null | undefined): string | null {
  const trimmed = (prevDesignNo || '').trim();
  if (!trimmed) return null;

  const match = trimmed.match(/^(.*?)(\d+)$/);
  if (!match) return null;

  const prefix = match[1];
  const digits = match[2];
  const nextNum = parseInt(digits, 10) + 1;
  if (!Number.isFinite(nextNum)) return null;

  const padded = String(nextNum).padStart(digits.length, '0');
  return `${prefix}${padded}`;
}

/**
 * Returns the Set of photo IDs whose non-empty `designNo` appears more than once
 * (case-insensitive, trimmed).
 */
export function findDuplicateDesignNos(
  photos: Array<{ id: string; designNo?: string }>
): Set<string> {
  const buckets = new Map<string, string[]>();
  for (const p of photos) {
    const key = (p.designNo || '').trim().toLowerCase();
    if (!key) continue;
    const list = buckets.get(key) || [];
    list.push(p.id);
    buckets.set(key, list);
  }

  const duplicates = new Set<string>();
  for (const ids of buckets.values()) {
    if (ids.length > 1) {
      ids.forEach((id) => duplicates.add(id));
    }
  }
  return duplicates;
}

/**
 * Builds ProductImage[] and ProductVariant[] from per-photo captured entries,
 * preserving each photo's unique designNo and location while falling back cleanly
 * to item-level defaults only when a photo's field is left empty.
 */
export function buildQuickCaptureMediaAndVariants(
  photos: PerPhotoTagInput[],
  options: {
    fallbackDesign?: string;
    fallbackLocation?: string;
    idPrefix?: string;
    startIndex?: number;
  } = {}
): {
  images: ProductImage[];
  variants: ProductVariant[];
  summaryDesign: string | null;
  summaryLocation: string | null;
} {
  const fallbackDesign = (options.fallbackDesign || '').trim();
  const fallbackLocation = (options.fallbackLocation || '').trim();
  const idPrefix = options.idPrefix || `v_qc_${Date.now()}`;
  const startIndex = options.startIndex ?? 0;

  const images: ProductImage[] = [];
  const variants: ProductVariant[] = [];
  const uniqueDesigns: string[] = [];
  const uniqueLocations: string[] = [];

  photos.forEach((photo, idx) => {
    const globalIdx = startIndex + idx;
    const photoDesign = (photo.designNo || '').trim();
    const photoLocation = (photo.location || '').trim();

    const resolvedDesign =
      photoDesign ||
      (fallbackDesign
        ? photos.length > 1 || startIndex > 0
          ? `${fallbackDesign}-${globalIdx + 1}`
          : fallbackDesign
        : `Model ${globalIdx + 1}`);

    const resolvedLocation = photoLocation || fallbackLocation || '';

    if (photoDesign && !uniqueDesigns.some((d) => d.toLowerCase() === photoDesign.toLowerCase())) {
      uniqueDesigns.push(photoDesign);
    }
    if (
      resolvedLocation &&
      !uniqueLocations.some((l) => l.toLowerCase() === resolvedLocation.toLowerCase())
    ) {
      uniqueLocations.push(resolvedLocation);
    }

    images.push({
      url: photo.url,
      label: photoDesign ? `Design ${photoDesign}` : `Image ${globalIdx + 1}`,
    });

    variants.push({
      id: `${idPrefix}_${globalIdx}`,
      name: photoDesign || `Model ${globalIdx + 1}`,
      imageIndex: globalIdx,
      location: resolvedLocation,
      designNo: resolvedDesign,
      inStock: true,
    });
  });

  const summaryDesign =
    fallbackDesign || (uniqueDesigns.length > 0 ? uniqueDesigns.join(', ') : null);
  const summaryLocation =
    fallbackLocation || (uniqueLocations.length > 0 ? uniqueLocations.join(', ') : null);

  return { images, variants, summaryDesign, summaryLocation };
}
