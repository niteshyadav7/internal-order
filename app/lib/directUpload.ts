import { auth } from './firebase';
import { compressImageToBlob } from './image';

export interface DirectUploadResult {
  url: string;
  provider: 'cloudinary' | 'firebase' | 'inline';
}

async function getStaffAuthHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = {};
  if (typeof window !== 'undefined' && auth?.currentUser) {
    try {
      const token = await auth.currentUser.getIdToken();
      if (token) headers.Authorization = `Bearer ${token}`;
    } catch {
      // Admin cookie session still authenticates same-origin requests
    }
  }
  return headers;
}

/**
 * Optimized single-hop Direct Upload:
 *  1. Compresses photo client-side to WebP Blob (1600px @ 0.88 — crisp zari detail, ~250KB).
 *  2. Requests a tiny signed upload payload from POST /api/upload/sign (~150 bytes).
 *  3. Uploads the binary Blob directly from browser -> Cloudinary CDN (0 MB Vercel bandwidth).
 *  4. If Cloudinary fails or is over quota, automatically fails over to Firebase Storage via /api/upload.
 */
export async function uploadProductImageDirect(
  fileOrBlob: Blob,
  filename = 'quick_capture.webp'
): Promise<DirectUploadResult> {
  const compressedBlob = await compressImageToBlob(fileOrBlob, 1600, 1600, 0.88);
  const authHeaders = await getStaffAuthHeaders();

  // Attempt 1: Direct signed upload to Cloudinary
  try {
    const signRes = await fetch('/api/upload/sign', {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders,
      },
      body: JSON.stringify({ filename }),
    });

    if (signRes.ok) {
      const signData = await signRes.json();
      if (signData?.success && signData?.uploadUrl && signData?.signature) {
        const formData = new FormData();
        formData.append('file', compressedBlob, filename);
        formData.append('api_key', signData.apiKey);
        formData.append('timestamp', String(signData.timestamp));
        formData.append('folder', signData.folder);
        formData.append('public_id', signData.publicId);
        formData.append('signature', signData.signature);

        const cloudRes = await fetch(signData.uploadUrl, {
          method: 'POST',
          body: formData,
        });

        if (cloudRes.ok) {
          const cloudJson = await cloudRes.json();
          if (cloudJson?.secure_url) {
            const optimizedUrl = (cloudJson.secure_url as string).replace(
              '/upload/',
              '/upload/f_auto,q_auto:good/'
            );
            return { url: optimizedUrl, provider: 'cloudinary' };
          }
        }
      }
    }
  } catch (err) {
    console.warn('Direct Cloudinary upload failed; falling back to Firebase Storage:', err);
  }

  // Attempt 2: Automatic Failover to Firebase Storage via /api/upload multipart
  const fallbackForm = new FormData();
  fallbackForm.append('file', compressedBlob, filename);
  fallbackForm.append('filename', filename);
  fallbackForm.append('preferBackup', 'firebase');

  const fbRes = await fetch('/api/upload', {
    method: 'POST',
    credentials: 'same-origin',
    headers: authHeaders,
    body: fallbackForm,
  });

  const fbJson = await fbRes.json().catch(() => ({}));
  if (!fbRes.ok || !fbJson?.success || !fbJson?.url) {
    throw new Error(fbJson?.error || 'Image upload failed on both primary and backup storage.');
  }

  return {
    url: fbJson.url,
    provider: fbJson.provider === 'firebase' ? 'firebase' : fbJson.provider === 'cloudinary' ? 'cloudinary' : 'inline',
  };
}
