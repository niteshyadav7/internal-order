import { cache } from 'react';
import type { Metadata } from 'next';
import { prisma } from './prisma';
import { formatPriceRange, SITE_URL } from './constants';
import { canPubliclyViewProduct } from './tempShare';

interface ProductImageEntry {
  url?: string;
  label?: string;
}

export const getPublicProductForMetadata = cache(
  async (rawId: string, token?: string | null) => {
    const trimmed = rawId.trim();
    if (!trimmed) return null;
    const upper = trimmed.toUpperCase();

    try {
      const product = await prisma.product.findFirst({
        where: {
          OR: [
            { id: trimmed },
            { code: trimmed },
            ...(upper !== trimmed ? [{ code: upper }] : []),
          ],
        },
        select: {
          id: true,
          nameEn: true,
          descEn: true,
          price: true,
          unit: true,
          imageUrl: true,
          images: true,
          category: true,
          code: true,
          brand: true,
          priceRangePct: true,
          minPrice: true,
          maxPrice: true,
          approvalStatus: true,
          isAbandoned: true,
          tempShareToken: true,
          tempShareExpiresAt: true,
        },
      });

      if (!canPubliclyViewProduct(product, token) || !product) {
        return null;
      }
      return product;
    } catch (err) {
      console.error('Error fetching product for metadata:', err);
      return null;
    }
  }
);

/**
 * Extracts raw cover photo URL (images[0].url preferred, else imageUrl).
 */
export function extractRawCoverUrl(product: {
  images?: unknown;
  imageUrl?: string | null;
}): string {
  if (Array.isArray(product.images) && product.images.length > 0) {
    const first = product.images[0] as ProductImageEntry | null;
    if (first && typeof first.url === 'string' && first.url.trim()) {
      return first.url.trim();
    }
  }
  return product.imageUrl?.trim() || '';
}

/**
 * Produces a WhatsApp-crawler-friendly JPEG URL for og:image.
 * - Cloudinary URLs get normalized directly to c_limit,w_1080,h_1080,f_jpg,q_80
 *   (fast CDN delivery, guaranteed JPEG format for WhatsApp scraper).
 * - Google Drive / Base64 / other hosts route through our same-origin /api/product/[id]/cover endpoint.
 */
export function buildOgCoverImageUrl(
  productId: string,
  rawCoverUrl: string,
  token?: string | null
): string | null {
  if (!rawCoverUrl) return null;

  if (
    rawCoverUrl.startsWith('https://res.cloudinary.com/') &&
    rawCoverUrl.includes('/upload/')
  ) {
    // Strip existing f_auto/q_auto transform segment if present so we force JPEG
    return rawCoverUrl
      .replace(/\/upload\/f_auto,q_auto(?::[a-z0-9_]+)?\//i, '/upload/')
      .replace('/upload/', '/upload/c_limit,w_1080,h_1080,f_jpg,q_80/');
  }

  const tokenQuery = token ? `?token=${encodeURIComponent(token)}` : '';
  return `${SITE_URL}/api/product/${encodeURIComponent(productId)}/cover${tokenQuery}`;
}

export async function buildProductMetadata(
  rawId?: string | null,
  token?: string | null
): Promise<Metadata> {
  const defaultMeta: Metadata = {
    title: 'Balaji Textiles',
    description: 'Premium E-Commerce Textiles Storefront',
    openGraph: {
      title: 'Balaji Textiles',
      description: 'Premium E-Commerce Textiles Storefront',
      siteName: 'Balaji Textiles',
      type: 'website',
    },
  };

  if (!rawId) return defaultMeta;

  const product = await getPublicProductForMetadata(rawId, token);
  if (!product) return defaultMeta;

  const title = `${product.nameEn}${product.code ? ` (${product.code})` : ''} - Balaji Textiles`;
  const priceText = formatPriceRange(
    product.price,
    product.priceRangePct ?? 5,
    product.minPrice,
    product.maxPrice
  );

  const descParts: string[] = [];
  if (product.category) descParts.push(product.category);
  if (product.brand) descParts.push(`Brand: ${product.brand}`);
  if (priceText !== 'N/A') descParts.push(`${priceText} / ${product.unit || 'Pcs'}`);
  if (product.descEn?.trim()) descParts.push(product.descEn.trim().slice(0, 120));
  const description =
    descParts.join(' • ') || 'View designs & order directly from Balaji Textiles';

  const rawCover = extractRawCoverUrl(product);
  const ogImageUrl = buildOgCoverImageUrl(product.id, rawCover, token);
  const canonicalUrl = `${SITE_URL}/?product=${encodeURIComponent(product.id)}${
    token ? `&token=${encodeURIComponent(token)}` : ''
  }`;

  return {
    title,
    description,
    openGraph: {
      title,
      description,
      url: canonicalUrl,
      siteName: 'Balaji Textiles',
      type: 'website',
      ...(ogImageUrl
        ? {
            images: [
              {
                url: ogImageUrl,
                width: 1080,
                height: 1080,
                alt: product.nameEn,
              },
            ],
          }
        : {}),
    },
    twitter: {
      card: ogImageUrl ? 'summary_large_image' : 'summary',
      title,
      description,
      ...(ogImageUrl ? { images: [ogImageUrl] } : {}),
    },
  };
}
