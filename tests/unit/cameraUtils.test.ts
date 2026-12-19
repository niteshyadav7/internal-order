import { describe, it, expect, vi } from 'vitest';
import {
  clampZoom,
  computeZoomCropRect,
  getHardwareZoomRange,
  applyHardwareZoom,
  clampCropBox,
  applyAspectRatioToCropBox,
  computeAdaptiveEnhancePreset,
} from '../../app/lib/cameraUtils';

describe('cameraUtils', () => {
  describe('clampZoom', () => {
    it('clamps values within [min, max] and rounds to 1 decimal', () => {
      expect(clampZoom(2)).toBe(2);
      expect(clampZoom(0.5, 1, 3)).toBe(1);
      expect(clampZoom(5.2, 1, 3)).toBe(3);
      expect(clampZoom(1.66, 1, 3)).toBe(1.7);
      expect(clampZoom(Number.NaN, 1, 3)).toBe(1);
      expect(clampZoom(Number.POSITIVE_INFINITY, 1, 3)).toBe(1);
    });
  });

  describe('computeZoomCropRect', () => {
    it('returns full frame at 1x zoom', () => {
      expect(computeZoomCropRect(1920, 1080, 1)).toEqual({
        sx: 0,
        sy: 0,
        sw: 1920,
        sh: 1080,
      });
    });

    it('returns centered 50% crop at 2x zoom', () => {
      expect(computeZoomCropRect(1920, 1080, 2)).toEqual({
        sx: 480,
        sy: 270,
        sw: 960,
        sh: 540,
      });
    });

    it('returns centered 33% crop at 3x zoom', () => {
      expect(computeZoomCropRect(1200, 900, 3)).toEqual({
        sx: 400,
        sy: 300,
        sw: 400,
        sh: 300,
      });
    });

    it('treats invalid or sub-1x zoom safely as 1x', () => {
      expect(computeZoomCropRect(1000, 800, 0.2)).toEqual({
        sx: 0,
        sy: 0,
        sw: 1000,
        sh: 800,
      });
      expect(computeZoomCropRect(1000, 800, Number.NaN)).toEqual({
        sx: 0,
        sy: 0,
        sw: 1000,
        sh: 800,
      });
    });
  });

  describe('getHardwareZoomRange & applyHardwareZoom', () => {
    it('returns unsupported fallback when track is missing or lacks zoom capability', () => {
      expect(getHardwareZoomRange(null)).toEqual({
        supported: false,
        min: 1,
        max: 3,
        step: 0.1,
      });

      const trackWithoutZoom = {
        getCapabilities: () => ({}),
      } as unknown as MediaStreamTrack;
      expect(getHardwareZoomRange(trackWithoutZoom).supported).toBe(false);
    });

    it('reads hardware zoom capabilities and caps max at 8x', () => {
      const track = {
        getCapabilities: () => ({ zoom: { min: 1, max: 12, step: 0.2 } }),
      } as unknown as MediaStreamTrack;

      expect(getHardwareZoomRange(track)).toEqual({
        supported: true,
        min: 1,
        max: 8,
        step: 0.2,
      });
    });

    it('applies clamped hardware zoom constraint and returns true', async () => {
      const applyConstraints = vi.fn().mockResolvedValue(undefined);
      const track = {
        getCapabilities: () => ({ zoom: { min: 1, max: 4, step: 0.1 } }),
        applyConstraints,
      } as unknown as MediaStreamTrack;

      const applied = await applyHardwareZoom(track, 2.5);
      expect(applied).toBe(true);
      expect(applyConstraints).toHaveBeenCalledWith({
        advanced: [{ zoom: 2.5 }],
      });
    });

    it('returns false when applyConstraints rejects', async () => {
      const track = {
        getCapabilities: () => ({ zoom: { min: 1, max: 4, step: 0.1 } }),
        applyConstraints: vi.fn().mockRejectedValue(new Error('Unsupported')),
      } as unknown as MediaStreamTrack;

      const applied = await applyHardwareZoom(track, 2);
      expect(applied).toBe(false);
    });
  });

  describe('clampCropBox', () => {
    it('keeps valid crop box unchanged', () => {
      expect(clampCropBox({ x: 0.1, y: 0.2, width: 0.5, height: 0.6 })).toEqual({
        x: 0.1,
        y: 0.2,
        width: 0.5,
        height: 0.6,
      });
    });

    it('enforces minSize and keeps box inside [0..1]', () => {
      const clamped = clampCropBox({ x: 0.95, y: -0.2, width: 0.05, height: 1.5 }, 0.15);
      expect(clamped.width).toBeCloseTo(0.15, 5);
      expect(clamped.height).toBeCloseTo(1, 5);
      expect(clamped.x).toBeCloseTo(0.85, 5);
      expect(clamped.y).toBeCloseTo(0, 5);
    });
  });

  describe('applyAspectRatioToCropBox', () => {
    it('returns centered 90% inset box for free preset or invalid dimensions', () => {
      expect(applyAspectRatioToCropBox('free', 1000, 800)).toEqual({
        x: 0.05,
        y: 0.05,
        width: 0.9,
        height: 0.9,
      });
      expect(applyAspectRatioToCropBox('1:1', 0, 800)).toEqual({
        x: 0.05,
        y: 0.05,
        width: 0.9,
        height: 0.9,
      });
    });

    it('computes centered 1:1 square on landscape 1600x800 image', () => {
      const box = applyAspectRatioToCropBox('1:1', 1600, 800);
      expect(box.height).toBeCloseTo(0.92, 5);
      expect(box.width).toBeCloseTo(0.46, 5);
      expect(box.x).toBeCloseTo(0.27, 5);
      expect(box.y).toBeCloseTo(0.04, 5);
      // Verify resulting pixel aspect ratio is exact 1:1
      expect((box.width * 1600) / (box.height * 800)).toBeCloseTo(1, 5);
    });

    it('computes centered 3:4 portrait crop on square 1000x1000 image', () => {
      const box = applyAspectRatioToCropBox('3:4', 1000, 1000);
      expect(box.height).toBeCloseTo(0.92, 5);
      expect(box.width).toBeCloseTo(0.69, 5);
      expect(box.x).toBeCloseTo(0.155, 5);
      expect(box.y).toBeCloseTo(0.04, 5);
      expect((box.width * 1000) / (box.height * 1000)).toBeCloseTo(3 / 4, 5);
    });

    it('computes centered 4:3 wide crop on portrait 800x1600 image', () => {
      const box = applyAspectRatioToCropBox('4:3', 800, 1600);
      expect(box.width).toBeCloseTo(0.92, 5);
      expect(box.height).toBeCloseTo(0.345, 5);
      expect(box.x).toBeCloseTo(0.04, 5);
      expect(box.y).toBeCloseTo(0.3275, 5);
      expect((box.width * 800) / (box.height * 1600)).toBeCloseTo(4 / 3, 5);
    });
  });

  describe('computeAdaptiveEnhancePreset', () => {
    it('gently lifts dim godown photos (< 105 luminance)', () => {
      expect(computeAdaptiveEnhancePreset(70)).toEqual({
        brightness: 1.08,
        contrast: 1.06,
        saturate: 1.08,
      });
    });

    it('keeps balanced photos natural with crisp saree color vibrancy (105..165)', () => {
      expect(computeAdaptiveEnhancePreset(135)).toEqual({
        brightness: 1.02,
        contrast: 1.05,
        saturate: 1.1,
      });
    });

    it('reduces glare on already-bright white-table photos (> 165) instead of blowing out whites', () => {
      const bright = computeAdaptiveEnhancePreset(205);
      expect(bright.brightness).toBeLessThan(1.0);
      expect(bright.contrast).toBeGreaterThan(1.0);
      expect(bright.saturate).toBeGreaterThan(1.0);
    });
  });
});
