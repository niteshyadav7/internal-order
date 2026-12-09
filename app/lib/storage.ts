import { auth } from './firebase';

/**
 * Compresses & resizes a base64 image in the browser to high-quality WebP
 * (max 1600px, quality 0.85) so uploads never exceed Vercel's 4.5 MB request
 * body limit and load fast while saving Cloudinary credits.
 */
async function compressImageInBrowser(
  base64Data: string,
  maxDimension: number = 1600,
  quality: number = 0.85
): Promise<string> {
  if (typeof window === 'undefined' || !base64Data.startsWith('data:image/')) {
    return base64Data;
  }
  // Skip tiny images (< 120 KB) or SVGs/GIFs
  if (base64Data.length < 160_000 || base64Data.startsWith('data:image/svg') || base64Data.startsWith('data:image/gif')) {
    return base64Data;
  }

  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        let { width, height } = img;
        if (width > maxDimension || height > maxDimension) {
          const ratio = Math.min(maxDimension / width, maxDimension / height);
          width = Math.round(width * ratio);
          height = Math.round(height * ratio);
        }

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(base64Data);
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);

        // Prefer WebP; fall back to JPEG if browser doesn't support WebP encoding
        let compressed = canvas.toDataURL('image/webp', quality);
        if (!compressed.startsWith('data:image/webp')) {
          compressed = canvas.toDataURL('image/jpeg', quality);
        }

        // Only use compressed output if it is actually smaller
        resolve(compressed.length < base64Data.length ? compressed : base64Data);
      } catch {
        resolve(base64Data);
      }
    };
    img.onerror = () => resolve(base64Data);
    img.src = base64Data;
  });
}

/**
 * Uploads a base64 (data URL) image via /api/upload (backed by Cloudinary).
 * Automatically compresses to high-quality WebP in the browser first to prevent
 * Vercel 4.5 MB payload errors.
 */
export async function uploadImageToStorage(base64Data: string, filename: string): Promise<string> {
  if (/^https?:\/\//i.test(base64Data)) {
    return base64Data;
  }

  try {
    const optimizedBase64 = await compressImageInBrowser(base64Data, 1600, 0.85);

    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    try {
      const token = await auth?.currentUser?.getIdToken();
      if (token) headers.Authorization = `Bearer ${token}`;
    } catch {
      // admin_session cookie will still be sent automatically
    }

    const res = await fetch('/api/upload', {
      method: 'POST',
      headers,
      credentials: 'same-origin',
      body: JSON.stringify({ base64Data: optimizedBase64, filename }),
    });

    if (!res.ok) {
      console.warn('Storage upload API returned non-OK, falling back to compressed base64.');
      return optimizedBase64;
    }

    const json = await res.json();
    return json.url || optimizedBase64;
  } catch (err) {
    console.error('Storage upload error, falling back to inline base64:', err);
    return base64Data;
  }
}
