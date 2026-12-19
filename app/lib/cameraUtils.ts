export interface ZoomRange {
  supported: boolean;
  min: number;
  max: number;
  step: number;
}

export interface NormalizedCropBox {
  /** Normalized 0..1 coordinates relative to displayed (post-rotation) image */
  x: number;
  y: number;
  width: number;
  height: number;
}

export type CropAspectPreset = 'free' | '1:1' | '3:4' | '4:5' | '4:3';

export interface EnhanceFilterPreset {
  brightness: number;
  contrast: number;
  saturate: number;
}

export interface CropRenderOptions {
  crop: NormalizedCropBox;
  rotationDeg: number; // 0 | 90 | 180 | 270
  brightness?: number; // 1.0 = normal
  contrast?: number; // 1.0 = normal
  saturate?: number; // 1.0 = normal
  /** When true, measures image luminance and applies smart anti-glare adaptive enhance */
  autoEnhance?: boolean;
  watermarkText?: string;
  maxDimension?: number;
  quality?: number;
}

/**
 * Computes a natural, saree-friendly Auto-Enhance filter based on actual image luminance (0..255).
 * Prevents white-table / showroom-LED blowout while gently lifting dim godown photos and
 * making fabric colors & zari contrast pop cleanly.
 */
export function computeAdaptiveEnhancePreset(avgLuminance: number): EnhanceFilterPreset {
  const lum = Number.isFinite(avgLuminance) ? Math.max(0, Math.min(255, avgLuminance)) : 130;
  if (lum < 105) {
    // Dim / shadowed godown shot -> gentle lift + crispness
    return { brightness: 1.08, contrast: 1.06, saturate: 1.08 };
  }
  if (lum > 165) {
    // Already bright / white table -> prevent whiteness blowout, deepen contrast & color richness
    return { brightness: 0.98, contrast: 1.06, saturate: 1.12 };
  }
  // Balanced lighting -> subtle clarity & vibrant textile colors
  return { brightness: 1.02, contrast: 1.05, saturate: 1.1 };
}

/**
 * Measures average perceived luminance (0..255) on a tiny 48x48 offscreen canvas (< 2ms).
 * Falls back to 130 (balanced) if canvas/CORS restricts pixel reads.
 */
export function measureImageLuminance(
  source: HTMLImageElement | HTMLCanvasElement | HTMLVideoElement
): number {
  try {
    const sampleSize = 48;
    const canvas = document.createElement('canvas');
    canvas.width = sampleSize;
    canvas.height = sampleSize;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return 130;
    ctx.drawImage(source, 0, 0, sampleSize, sampleSize);
    const data = ctx.getImageData(0, 0, sampleSize, sampleSize).data;
    let totalLum = 0;
    const pixelCount = data.length / 4;
    for (let i = 0; i < data.length; i += 4) {
      // Standard Rec. 601 perceived luminance
      totalLum += 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    }
    return pixelCount > 0 ? totalLum / pixelCount : 130;
  } catch {
    return 130;
  }
}

/**
 * Clamps a zoom factor safely within [min, max].
 */
export function clampZoom(zoom: number, min = 1, max = 3): number {
  if (!Number.isFinite(zoom)) return min;
  return Math.round(Math.max(min, Math.min(max, zoom)) * 10) / 10;
}

/**
 * Computes the centered source rectangle for digital zoom capture on a video/image frame.
 * At zoom=1 returns full frame; at zoom=2 returns centered 50% width x 50% height.
 */
export function computeZoomCropRect(
  frameWidth: number,
  frameHeight: number,
  zoom: number
): { sx: number; sy: number; sw: number; sh: number } {
  const safeZoom = Math.max(1, Number.isFinite(zoom) ? zoom : 1);
  const sw = Math.max(1, Math.round(frameWidth / safeZoom));
  const sh = Math.max(1, Math.round(frameHeight / safeZoom));
  const sx = Math.max(0, Math.round((frameWidth - sw) / 2));
  const sy = Math.max(0, Math.round((frameHeight - sh) / 2));
  return { sx, sy, sw, sh };
}

/**
 * Reads hardware optical/sensor zoom capabilities from a MediaStreamTrack when supported.
 */
export function getHardwareZoomRange(track: MediaStreamTrack | null | undefined): ZoomRange {
  if (!track || typeof track.getCapabilities !== 'function') {
    return { supported: false, min: 1, max: 3, step: 0.1 };
  }
  try {
    const caps = track.getCapabilities() as MediaTrackCapabilities & {
      zoom?: { min?: number; max?: number; step?: number };
    };
    if (caps?.zoom && typeof caps.zoom.max === 'number' && caps.zoom.max > 1) {
      return {
        supported: true,
        min: Math.max(1, caps.zoom.min ?? 1),
        max: Math.min(8, caps.zoom.max),
        step: caps.zoom.step && caps.zoom.step > 0 ? caps.zoom.step : 0.1,
      };
    }
  } catch {
    // ignore capability errors
  }
  return { supported: false, min: 1, max: 3, step: 0.1 };
}

/**
 * Applies hardware zoom constraint if supported. Returns true if hardware zoom was applied,
 * or false if the caller should use digital CSS + canvas zoom fallback.
 */
export async function applyHardwareZoom(
  track: MediaStreamTrack | null | undefined,
  targetZoom: number
): Promise<boolean> {
  const range = getHardwareZoomRange(track);
  if (!range.supported || !track) return false;
  try {
    const clamped = clampZoom(targetZoom, range.min, range.max);
    await track.applyConstraints({
      advanced: [{ zoom: clamped } as MediaTrackConstraintSet],
    });
    return true;
  } catch {
    return false;
  }
}

/**
 * Clamps a normalized crop box (0..1) so it stays strictly inside the image with a minimum size.
 */
export function clampCropBox(
  box: NormalizedCropBox,
  minSize = 0.12
): NormalizedCropBox {
  const width = Math.max(minSize, Math.min(1, box.width));
  const height = Math.max(minSize, Math.min(1, box.height));
  const x = Math.max(0, Math.min(1 - width, box.x));
  const y = Math.max(0, Math.min(1 - height, box.y));
  return { x, y, width, height };
}

/**
 * Computes the largest centered normalized crop box matching a given aspect ratio preset
 * on an image with dimensions (imgWidth x imgHeight).
 */
export function applyAspectRatioToCropBox(
  preset: CropAspectPreset,
  imgWidth: number,
  imgHeight: number
): NormalizedCropBox {
  if (preset === 'free' || imgWidth <= 0 || imgHeight <= 0) {
    return { x: 0.05, y: 0.05, width: 0.9, height: 0.9 };
  }

  const ratioMap: Record<Exclude<CropAspectPreset, 'free'>, number> = {
    '1:1': 1,
    '3:4': 3 / 4,
    '4:5': 4 / 5,
    '4:3': 4 / 3,
  };
  const targetAspect = ratioMap[preset];
  const imageAspect = imgWidth / imgHeight;

  let width: number;
  let height: number;
  if (imageAspect > targetAspect) {
    // Image is wider than target -> constrain width
    height = 0.92;
    width = (height * targetAspect) / imageAspect;
  } else {
    // Image is taller than target -> constrain height
    width = 0.92;
    height = (width * imageAspect) / targetAspect;
  }

  return clampCropBox({
    x: (1 - width) / 2,
    y: (1 - height) / 2,
    width,
    height,
  });
}

/**
 * Renders a cropped, rotated, optionally brightness-enhanced & watermarked WebP Blob
 * from any source image URL or Blob.
 */
export async function renderCroppedRotatedBlob(
  source: Blob | string,
  options: CropRenderOptions
): Promise<Blob> {
  const {
    crop,
    rotationDeg,
    brightness = 1,
    contrast = 1,
    saturate = 1,
    autoEnhance = false,
    watermarkText = '',
    maxDimension = 1600,
    quality = 0.88,
  } = options;

  let objectUrl: string | null = null;
  let srcUrl: string;

  if (typeof source === 'string') {
    srcUrl = source;
  } else {
    objectUrl = URL.createObjectURL(source);
    srcUrl = objectUrl;
  }

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      if (srcUrl.startsWith('http://') || srcUrl.startsWith('https://')) {
        el.crossOrigin = 'anonymous';
      }
      el.onload = () => resolve(el);
      el.onerror = (e) => reject(e);
      el.src = srcUrl;
    });

    const natW = img.naturalWidth || img.width;
    const natH = img.naturalHeight || img.height;
    const normRot = ((rotationDeg % 360) + 360) % 360;
    const isQuarterTurn = normRot === 90 || normRot === 270;

    // 1. Draw full rotated image onto an intermediate canvas
    const rotW = isQuarterTurn ? natH : natW;
    const rotH = isQuarterTurn ? natW : natH;
    const rotCanvas = document.createElement('canvas');
    rotCanvas.width = rotW;
    rotCanvas.height = rotH;
    const rotCtx = rotCanvas.getContext('2d');
    if (!rotCtx) throw new Error('Canvas 2D context unavailable');

    rotCtx.translate(rotW / 2, rotH / 2);
    rotCtx.rotate((normRot * Math.PI) / 180);
    rotCtx.drawImage(img, -natW / 2, -natH / 2, natW, natH);

    // 2. Crop requested normalized region & scale to maxDimension
    const safeCrop = clampCropBox(crop);
    const sx = Math.round(safeCrop.x * rotW);
    const sy = Math.round(safeCrop.y * rotH);
    const sw = Math.max(1, Math.round(safeCrop.width * rotW));
    const sh = Math.max(1, Math.round(safeCrop.height * rotH));

    let outW = sw;
    let outH = sh;
    if (outW > maxDimension || outH > maxDimension) {
      const ratio = Math.min(maxDimension / outW, maxDimension / outH);
      outW = Math.max(1, Math.round(outW * ratio));
      outH = Math.max(1, Math.round(outH * ratio));
    }

    const outCanvas = document.createElement('canvas');
    outCanvas.width = outW;
    outCanvas.height = outH;
    const outCtx = outCanvas.getContext('2d');
    if (!outCtx) throw new Error('Output canvas context unavailable');

    outCtx.imageSmoothingEnabled = true;
    outCtx.imageSmoothingQuality = 'high';
    const effectiveFilter = autoEnhance
      ? computeAdaptiveEnhancePreset(measureImageLuminance(rotCanvas))
      : { brightness, contrast, saturate };
    if (
      effectiveFilter.brightness !== 1 ||
      effectiveFilter.contrast !== 1 ||
      effectiveFilter.saturate !== 1
    ) {
      outCtx.filter = `brightness(${effectiveFilter.brightness.toFixed(2)}) contrast(${effectiveFilter.contrast.toFixed(2)}) saturate(${effectiveFilter.saturate.toFixed(2)})`;
    }
    outCtx.drawImage(rotCanvas, sx, sy, sw, sh, 0, 0, outW, outH);
    outCtx.filter = 'none';

    // 3. Optional subtle corner watermark stamp (e.g. "Balaji Textiles • 37914")
    const trimmedWatermark = watermarkText.trim();
    if (trimmedWatermark) {
      const fontSize = Math.max(14, Math.round(Math.min(outW, outH) * 0.028));
      outCtx.font = `800 ${fontSize}px system-ui, -apple-system, sans-serif`;
      const textWidth = outCtx.measureText(trimmedWatermark).width;
      const padX = Math.round(fontSize * 0.7);
      const padY = Math.round(fontSize * 0.45);
      const margin = Math.round(fontSize * 0.9);
      const pillW = textWidth + padX * 2;
      const pillH = fontSize + padY * 2;
      const px = Math.max(margin, outW - pillW - margin);
      const py = Math.max(margin, outH - pillH - margin);

      outCtx.fillStyle = 'rgba(0, 0, 0, 0.55)';
      outCtx.beginPath();
      const radius = Math.round(pillH / 2);
      outCtx.roundRect(px, py, pillW, pillH, radius);
      outCtx.fill();

      outCtx.fillStyle = 'rgba(255, 255, 255, 0.92)';
      outCtx.textBaseline = 'middle';
      outCtx.fillText(trimmedWatermark, px + padX, py + pillH / 2 + 1);
    }

    const blob = await new Promise<Blob | null>((resolve) =>
      outCanvas.toBlob((b) => resolve(b), 'image/webp', quality)
    );
    if (blob) return blob;

    // Fallback to JPEG if browser cannot encode WebP
    const jpegBlob = await new Promise<Blob | null>((resolve) =>
      outCanvas.toBlob((b) => resolve(b), 'image/jpeg', quality)
    );
    if (!jpegBlob) throw new Error('Failed to encode cropped image');
    return jpegBlob;
  } finally {
    if (objectUrl) URL.revokeObjectURL(objectUrl);
  }
}
