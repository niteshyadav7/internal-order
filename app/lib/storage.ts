import { uploadProductImageDirect } from './directUpload';

/**
 * Converts a base64 data URL into a raw Blob in-browser without sending Base64 over the network.
 */
async function dataUrlToBlob(dataUrl: string): Promise<Blob> {
  const res = await fetch(dataUrl);
  return res.blob();
}

/**
 * Uploads an image (base64 data URL) using single-hop Direct Upload:
 *   Browser -> WebP Blob (1600px @ 0.88) -> Cloudinary CDN directly (0 Vercel image bandwidth)
 *   with automatic Firebase Storage failover if Cloudinary is unavailable/over-quota.
 * Used by BulkImportModal, Add Product, and Edit Product forms.
 */
export async function uploadImageToStorage(base64Data: string, filename: string): Promise<string> {
  if (/^https?:\/\//i.test(base64Data)) {
    return base64Data;
  }

  try {
    const blob = await dataUrlToBlob(base64Data);
    const result = await uploadProductImageDirect(blob, filename || 'product.webp');
    return result.url;
  } catch (err) {
    console.error('Direct storage upload error, falling back to inline base64:', err);
    return base64Data;
  }
}
