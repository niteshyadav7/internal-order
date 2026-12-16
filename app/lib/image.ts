/**
 * Compresses an image File/Blob client-side using a canvas element.
 * Returns a raw WebP Blob (zero Base64 bloat, lower mobile RAM for rapid camera capture).
 */
export function compressImageToBlob(
  file: Blob,
  maxWidth = 1600,
  maxHeight = 1600,
  quality = 0.88
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined') {
      resolve(file);
      return;
    }

    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        let width = img.naturalWidth || img.width;
        let height = img.naturalHeight || img.height;

        if (width > height) {
          if (width > maxWidth) {
            height = Math.round((height * maxWidth) / width);
            width = maxWidth;
          }
        } else if (height > maxHeight) {
          width = Math.round((width * maxHeight) / height);
          height = maxHeight;
        }

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(file);
          return;
        }

        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, 0, 0, width, height);

        canvas.toBlob(
          (blob) => {
            if (blob) {
              resolve(blob);
            } else {
              resolve(file);
            }
          },
          'image/webp',
          quality
        );
      } catch (err) {
        reject(err);
      } finally {
        URL.revokeObjectURL(objectUrl);
      }
    };
    img.onerror = (err) => {
      URL.revokeObjectURL(objectUrl);
      reject(err);
    };
    img.src = objectUrl;
  });
}

/**
 * Compresses an image file client-side using a canvas element.
 * Resizes the image to fit within maxWidth/maxHeight (maintaining aspect ratio)
 * and outputs a base64 encoded WebP string with the specified quality.
 */
export function compressImage(
  file: File,
  maxWidth = 1600,
  maxHeight = 1600,
  quality = 0.88
): Promise<string> {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined') {
      resolve('');
      return;
    }

    const reader = new FileReader();
    reader.readAsDataURL(file);
    reader.onload = (event) => {
      const img = new Image();
      img.src = event.target?.result as string;
      img.onload = () => {
        const canvas = document.createElement('canvas');
        let width = img.width;
        let height = img.height;

        if (width > height) {
          if (width > maxWidth) {
            height = Math.round((height * maxWidth) / width);
            width = maxWidth;
          }
        } else {
          if (height > maxHeight) {
            width = Math.round((width * maxHeight) / height);
            height = maxHeight;
          }
        }

        canvas.width = width;
        canvas.height = height;

        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(event.target?.result as string);
          return;
        }

        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, 0, 0, width, height);
        const dataUrl = canvas.toDataURL('image/webp', quality);
        resolve(dataUrl);
      };
      img.onerror = (err) => {
        reject(err);
      };
    };
    reader.onerror = (err) => {
      reject(err);
    };
  });
}

/**
 * Returns a size-optimized Cloudinary delivery URL for a specific UI slot
 * (thumb / reel / zoom / og) to preserve crisp fabric detail while saving bandwidth.
 * Non-Cloudinary URLs (e.g. Firebase Storage) are returned unchanged.
 */
export function getSizedImageUrl(
  url: string,
  slot: 'thumb' | 'reel' | 'zoom' | 'og'
): string {
  const transformed = transformImageUrl(url);
  if (
    !transformed.startsWith('https://res.cloudinary.com/') ||
    !transformed.includes('/upload/')
  ) {
    return transformed;
  }

  const base = transformed.replace(
    /\/upload\/(?:[a-z0-9_:,.-]+)\/(?=v\d+\/|[^/]+\/)/i,
    '/upload/'
  );

  const presets: Record<typeof slot, string> = {
    thumb: 'c_fill,w_320,h_320,f_auto,q_auto',
    reel: 'c_limit,w_1080,f_auto,q_auto:good',
    zoom: 'c_limit,w_1800,f_auto,q_auto:best',
    og: 'c_limit,w_1080,h_1080,f_jpg,q_80',
  };

  return base.replace('/upload/', `/upload/${presets[slot]}/`);
}

/**
 * Transforms image sharing URLs (like Google Drive or Dropbox) into direct, renderable image URLs.
 */
export function transformImageUrl(url: string): string {
  if (!url) return '';

  let processedUrl = url.trim();

  if (
    (processedUrl.startsWith('drive.google.com') ||
     processedUrl.startsWith('docs.google.com') ||
     processedUrl.startsWith('dropbox.com') ||
     processedUrl.startsWith('www.dropbox.com')) &&
    !processedUrl.startsWith('http://') &&
    !processedUrl.startsWith('https://')
  ) {
    processedUrl = 'https://' + processedUrl;
  }

  if (processedUrl.includes('drive.google.com') || processedUrl.includes('docs.google.com')) {
    let fileId = '';

    const pathMatch = processedUrl.match(/\/file\/d\/([a-zA-Z0-9_-]+)/);
    if (pathMatch && pathMatch[1]) {
      fileId = pathMatch[1];
    } else {
      const paramMatch = processedUrl.match(/[?&]id=([a-zA-Z0-9_-]+)/);
      if (paramMatch && paramMatch[1]) {
        fileId = paramMatch[1];
      }
    }

    if (fileId) {
      return `https://drive.google.com/thumbnail?id=${fileId}&sz=w1600`;
    }
  }

  if (processedUrl.includes('dropbox.com')) {
    return processedUrl
      .replace('www.dropbox.com', 'dl.dropboxusercontent.com')
      .replace('?dl=0', '')
      .replace('?dl=1', '');
  }

  return processedUrl;
}
