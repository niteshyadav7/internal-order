'use client';

import React, { useState, useEffect, useRef } from 'react';
import {
  X,
  Check,
  RotateCw,
  RotateCcw,
  Crop,
  Sparkles,
  Tag,
  Loader2,
  Sun,
} from 'lucide-react';
import {
  NormalizedCropBox,
  CropAspectPreset,
  EnhanceFilterPreset,
  clampCropBox,
  applyAspectRatioToCropBox,
  computeAdaptiveEnhancePreset,
  measureImageLuminance,
  renderCroppedRotatedBlob,
} from '../../lib/cameraUtils';

interface ImageCropModalProps {
  isOpen: boolean;
  source: Blob | string | null;
  productCode?: string;
  defaultWatermarkEnabled?: boolean;
  defaultAutoEnhance?: boolean;
  onClose: () => void;
  onApply: (croppedBlob: Blob, previewUrl: string, meta?: { autoEnhanced: boolean }) => void;
}

type DragHandle = 'move' | 'nw' | 'ne' | 'sw' | 'se' | null;

const ASPECT_PRESETS: Array<{ key: CropAspectPreset; label: string }> = [
  { key: 'free', label: 'Free' },
  { key: '1:1', label: '1:1 Cover' },
  { key: '3:4', label: '3:4 Saree' },
  { key: '4:5', label: '4:5 Reel' },
  { key: '4:3', label: '4:3 Wide' },
];

export default function ImageCropModal(props: ImageCropModalProps) {
  if (!props.isOpen || !props.source) return null;
  return <ImageCropContent {...props} source={props.source} />;
}

function ImageCropContent({
  source,
  productCode,
  defaultWatermarkEnabled = false,
  defaultAutoEnhance = true,
  onClose,
  onApply,
}: Omit<ImageCropModalProps, 'isOpen' | 'source'> & { source: Blob | string }) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const loadedImageRef = useRef<HTMLImageElement | null>(null);

  const [imgDims, setImgDims] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [rotationDeg, setRotationDeg] = useState(0);
  const [aspectPreset, setAspectPreset] = useState<CropAspectPreset>('free');
  const [crop, setCrop] = useState<NormalizedCropBox>({
    x: 0.04,
    y: 0.04,
    width: 0.92,
    height: 0.92,
  });

  // Smart Adaptive Enhance & Watermark controls (Auto-Enhance ON by default, anti-glare)
  const [adaptivePreset, setAdaptivePreset] = useState<EnhanceFilterPreset>({
    brightness: 1.02,
    contrast: 1.05,
    saturate: 1.1,
  });
  const [brightness, setBrightness] = useState(defaultAutoEnhance ? 1.02 : 1.0);
  const [contrast, setContrast] = useState(defaultAutoEnhance ? 1.05 : 1.0);
  const [saturate, setSaturate] = useState(defaultAutoEnhance ? 1.1 : 1.0);
  const [autoEnhanced, setAutoEnhanced] = useState(defaultAutoEnhance);
  const [watermarkEnabled, setWatermarkEnabled] = useState(defaultWatermarkEnabled);
  const [watermarkText, setWatermarkText] = useState(
    productCode?.trim() ? `Balaji Textiles • ${productCode.trim()}` : 'Balaji Textiles'
  );

  const [applying, setApplying] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Active pointer drag state
  const dragRef = useRef<{
    handle: DragHandle;
    startX: number;
    startY: number;
    startBox: NormalizedCropBox;
  } | null>(null);

  // Load image once into memory
  useEffect(() => {
    let cancelled = false;
    let objectUrl: string | null = null;
    const srcUrl =
      typeof source === 'string'
        ? source
        : ((objectUrl = URL.createObjectURL(source)), objectUrl);

    const img = new Image();
    if (srcUrl.startsWith('http://') || srcUrl.startsWith('https://')) {
      img.crossOrigin = 'anonymous';
    }
    img.onload = () => {
      if (cancelled) return;
      loadedImageRef.current = img;
      const measuredPreset = computeAdaptiveEnhancePreset(measureImageLuminance(img));
      setAdaptivePreset(measuredPreset);
      if (defaultAutoEnhance) {
        setBrightness(measuredPreset.brightness);
        setContrast(measuredPreset.contrast);
        setSaturate(measuredPreset.saturate);
      }
      setImgDims({ w: img.naturalWidth || img.width, h: img.naturalHeight || img.height });
      setLoadError(null);
    };
    img.onerror = () => {
      if (!cancelled) {
        setLoadError('Could not load image for cropping (check CORS or image URL).');
      }
    };
    img.src = srcUrl;

    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [source, defaultAutoEnhance]);

  // Draw rotated + brightness/contrast preview onto the display canvas whenever image/rotation/filters change
  useEffect(() => {
    const img = loadedImageRef.current;
    const canvas = previewCanvasRef.current;
    if (!img || !canvas || imgDims.w === 0 || imgDims.h === 0) return;

    const normRot = ((rotationDeg % 360) + 360) % 360;
    const isQuarter = normRot === 90 || normRot === 270;
    const rotW = isQuarter ? imgDims.h : imgDims.w;
    const rotH = isQuarter ? imgDims.w : imgDims.h;

    // Fit preview canvas nicely (max 900px for crisp fast rendering)
    const scale = Math.min(1, 900 / Math.max(rotW, rotH));
    const cw = Math.max(1, Math.round(rotW * scale));
    const ch = Math.max(1, Math.round(rotH * scale));

    canvas.width = cw;
    canvas.height = ch;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.clearRect(0, 0, cw, ch);
    ctx.save();
    if (brightness !== 1 || contrast !== 1 || saturate !== 1) {
      ctx.filter = `brightness(${brightness.toFixed(2)}) contrast(${contrast.toFixed(2)}) saturate(${saturate.toFixed(2)})`;
    }
    ctx.translate(cw / 2, ch / 2);
    ctx.rotate((normRot * Math.PI) / 180);
    ctx.drawImage(
      img,
      (-imgDims.w * scale) / 2,
      (-imgDims.h * scale) / 2,
      imgDims.w * scale,
      imgDims.h * scale
    );
    ctx.restore();
  }, [imgDims, rotationDeg, brightness, contrast, saturate]);

  // Close on Escape
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !applying) {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, applying]);

  const effectiveDims = () => {
    const normRot = ((rotationDeg % 360) + 360) % 360;
    const isQuarter = normRot === 90 || normRot === 270;
    return {
      w: isQuarter ? imgDims.h : imgDims.w,
      h: isQuarter ? imgDims.w : imgDims.h,
    };
  };

  const handleSelectAspect = (preset: CropAspectPreset) => {
    setAspectPreset(preset);
    const { w, h } = effectiveDims();
    setCrop(applyAspectRatioToCropBox(preset, w, h));
  };

  const handleRotate = () => {
    const nextRot = (rotationDeg + 90) % 360;
    setRotationDeg(nextRot);
    if (aspectPreset !== 'free') {
      const isQuarter = nextRot === 90 || nextRot === 270;
      const w = isQuarter ? imgDims.h : imgDims.w;
      const h = isQuarter ? imgDims.w : imgDims.h;
      setCrop(applyAspectRatioToCropBox(aspectPreset, w, h));
    }
  };

  const handleReset = () => {
    setRotationDeg(0);
    setAspectPreset('free');
    setCrop({ x: 0.04, y: 0.04, width: 0.92, height: 0.92 });
    setBrightness(1.0);
    setContrast(1.0);
    setSaturate(1.0);
    setAutoEnhanced(false);
  };

  const handleToggleEnhance = () => {
    if (autoEnhanced) {
      setAutoEnhanced(false);
      setBrightness(1.0);
      setContrast(1.0);
      setSaturate(1.0);
    } else {
      setAutoEnhanced(true);
      setBrightness(adaptivePreset.brightness);
      setContrast(adaptivePreset.contrast);
      setSaturate(adaptivePreset.saturate);
    }
  };

  const onPointerDownHandle = (handle: DragHandle, e: React.PointerEvent) => {
    e.stopPropagation();
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    dragRef.current = {
      handle,
      startX: e.clientX,
      startY: e.clientY,
      startBox: { ...crop },
    };
  };

  const onPointerMoveStage = (e: React.PointerEvent) => {
    const drag = dragRef.current;
    const stage = stageRef.current;
    if (!drag || !stage) return;

    const rect = stage.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const dx = (e.clientX - drag.startX) / rect.width;
    const dy = (e.clientY - drag.startY) / rect.height;
    const s = drag.startBox;
    const minSize = 0.14;

    if (drag.handle === 'move') {
      setCrop(
        clampCropBox({
          x: s.x + dx,
          y: s.y + dy,
          width: s.width,
          height: s.height,
        })
      );
      return;
    }

    let nextX = s.x;
    let nextY = s.y;
    let nextW = s.width;
    let nextH = s.height;

    if (drag.handle === 'se') {
      nextW = Math.max(minSize, Math.min(1 - s.x, s.width + dx));
      nextH = Math.max(minSize, Math.min(1 - s.y, s.height + dy));
    } else if (drag.handle === 'sw') {
      const clampedDx = Math.max(-s.x, Math.min(s.width - minSize, dx));
      nextX = s.x + clampedDx;
      nextW = s.width - clampedDx;
      nextH = Math.max(minSize, Math.min(1 - s.y, s.height + dy));
    } else if (drag.handle === 'ne') {
      nextW = Math.max(minSize, Math.min(1 - s.x, s.width + dx));
      const clampedDy = Math.max(-s.y, Math.min(s.height - minSize, dy));
      nextY = s.y + clampedDy;
      nextH = s.height - clampedDy;
    } else if (drag.handle === 'nw') {
      const clampedDx = Math.max(-s.x, Math.min(s.width - minSize, dx));
      const clampedDy = Math.max(-s.y, Math.min(s.height - minSize, dy));
      nextX = s.x + clampedDx;
      nextW = s.width - clampedDx;
      nextY = s.y + clampedDy;
      nextH = s.height - clampedDy;
    }

    // If an aspect ratio preset is locked, maintain the ratio cleanly
    if (aspectPreset !== 'free' && rect.width > 0 && rect.height > 0) {
      const ratioMap: Record<Exclude<CropAspectPreset, 'free'>, number> = {
        '1:1': 1,
        '3:4': 3 / 4,
        '4:5': 4 / 5,
        '4:3': 4 / 3,
      };
      const targetAspect = ratioMap[aspectPreset];
      const stageAspect = rect.width / rect.height;
      // width_norm / height_norm = targetAspect / stageAspect
      nextH = Math.max(minSize, Math.min(1 - nextY, (nextW * stageAspect) / targetAspect));
      nextW = Math.max(minSize, Math.min(1 - nextX, (nextH * targetAspect) / stageAspect));
    }

    setCrop(clampCropBox({ x: nextX, y: nextY, width: nextW, height: nextH }, minSize));
  };

  const onPointerUpStage = () => {
    dragRef.current = null;
  };

  const handleApplyCrop = async () => {
    setApplying(true);
    try {
      const croppedBlob = await renderCroppedRotatedBlob(source, {
        crop,
        rotationDeg,
        brightness,
        contrast,
        saturate,
        watermarkText: watermarkEnabled ? watermarkText : '',
        maxDimension: 1600,
        quality: 0.88,
      });
      const previewUrl = URL.createObjectURL(croppedBlob);
      onApply(croppedBlob, previewUrl, { autoEnhanced });
    } catch (err) {
      console.error('Crop apply failed:', err);
      setLoadError(err instanceof Error ? err.message : 'Failed to apply crop.');
    } finally {
      setApplying(false);
    }
  };

  return (
    <div
      onClick={(e) => {
        e.stopPropagation();
        if (e.target === e.currentTarget && !applying) onClose();
      }}
      className="fixed inset-0 z-[98] bg-black/90 backdrop-blur-md flex flex-col text-white select-none animate-in fade-in duration-150"
    >
      {/* Header */}
      <div className="px-4 py-3 bg-zinc-950 border-b border-white/10 flex items-center justify-between gap-2 flex-shrink-0">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-xl bg-[#5d51e8] text-white flex items-center justify-center">
            <Crop className="w-4 h-4" />
          </div>
          <div className="text-left">
            <h3 className="text-xs sm:text-sm font-black leading-tight">
              Crop, Rotate &amp; Enhance
            </h3>
            <p className="text-[10px] font-bold text-white/50">
              Drag corners or move box to frame saree cleanly
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={handleRotate}
            className="px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-black flex items-center gap-1.5 cursor-pointer"
            title="Rotate 90° clockwise"
          >
            <RotateCw className="w-3.5 h-3.5" />
            <span>90°</span>
          </button>
          <button
            type="button"
            onClick={handleReset}
            className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-white/80 cursor-pointer"
            title="Reset crop & edits"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            disabled={applying}
            onClick={onClose}
            className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-white/80 cursor-pointer disabled:opacity-50"
            title="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Interactive Crop Stage */}
      <div
        className="flex-1 overflow-hidden flex items-center justify-center p-4 bg-black touch-none"
        onPointerMove={onPointerMoveStage}
        onPointerUp={onPointerUpStage}
        onPointerCancel={onPointerUpStage}
      >
        {loadError ? (
          <div className="p-6 rounded-2xl bg-rose-950/50 border border-rose-500/40 text-xs font-bold text-rose-200 max-w-xs text-center">
            {loadError}
          </div>
        ) : (
          <div
            ref={stageRef}
            className="relative inline-flex items-center justify-center max-w-full max-h-full overflow-hidden rounded-xl shadow-2xl"
          >
            <canvas
              ref={previewCanvasRef}
              className="block max-w-full max-h-[54dvh] w-auto h-auto object-contain"
            />

            {/* Interactive Crop Box */}
            {imgDims.w > 0 && (
              <div
                onPointerDown={(e) => onPointerDownHandle('move', e)}
                style={{
                  left: `${crop.x * 100}%`,
                  top: `${crop.y * 100}%`,
                  width: `${crop.width * 100}%`,
                  height: `${crop.height * 100}%`,
                }}
                className="absolute border-2 border-white shadow-[0_0_0_9999px_rgba(0,0,0,0.6)] cursor-move touch-none"
              >
                {/* Rule of Thirds Grid inside crop */}
                <div className="absolute inset-0 pointer-events-none">
                  <div className="absolute top-1/3 left-0 right-0 h-px bg-white/35" />
                  <div className="absolute top-2/3 left-0 right-0 h-px bg-white/35" />
                  <div className="absolute left-1/3 top-0 bottom-0 w-px bg-white/35" />
                  <div className="absolute left-2/3 top-0 bottom-0 w-px bg-white/35" />
                </div>

                {/* Watermark live preview inside crop */}
                {watermarkEnabled && watermarkText.trim() && (
                  <div className="absolute bottom-2 right-2 px-2 py-0.5 rounded-full bg-black/60 text-white/95 text-[9px] font-extrabold pointer-events-none truncate max-w-[85%]">
                    {watermarkText}
                  </div>
                )}

                {/* 4 Thumb-Friendly Corner Handles */}
                <div
                  onPointerDown={(e) => onPointerDownHandle('nw', e)}
                  className="absolute -top-2.5 -left-2.5 w-7 h-7 flex items-center justify-center cursor-nwse-resize touch-none"
                >
                  <span className="w-4 h-4 border-t-4 border-l-4 border-emerald-400 rounded-tl-md bg-black/40" />
                </div>
                <div
                  onPointerDown={(e) => onPointerDownHandle('ne', e)}
                  className="absolute -top-2.5 -right-2.5 w-7 h-7 flex items-center justify-center cursor-nesw-resize touch-none"
                >
                  <span className="w-4 h-4 border-t-4 border-r-4 border-emerald-400 rounded-tr-md bg-black/40" />
                </div>
                <div
                  onPointerDown={(e) => onPointerDownHandle('sw', e)}
                  className="absolute -bottom-2.5 -left-2.5 w-7 h-7 flex items-center justify-center cursor-nesw-resize touch-none"
                >
                  <span className="w-4 h-4 border-b-4 border-l-4 border-emerald-400 rounded-bl-md bg-black/40" />
                </div>
                <div
                  onPointerDown={(e) => onPointerDownHandle('se', e)}
                  className="absolute -bottom-2.5 -right-2.5 w-7 h-7 flex items-center justify-center cursor-nwse-resize touch-none"
                >
                  <span className="w-4 h-4 border-b-4 border-r-4 border-emerald-400 rounded-br-md bg-black/40" />
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Bottom Controls: Aspect Presets, Brightness/Auto-Enhance, Watermark, Apply */}
      <div className="bg-zinc-950 border-t border-white/10 p-4 space-y-3 flex-shrink-0">
        {/* Aspect Ratio Presets */}
        <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none pb-0.5">
          {ASPECT_PRESETS.map((p) => (
            <button
              key={p.key}
              type="button"
              onClick={() => handleSelectAspect(p.key)}
              className={`px-3 py-1.5 rounded-xl text-[11px] font-black flex-shrink-0 cursor-pointer transition-all ${
                aspectPreset === p.key
                  ? 'bg-[#5d51e8] text-white shadow-md shadow-[#5d51e8]/30'
                  : 'bg-white/10 text-white/75 hover:bg-white/15'
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>

        {/* Brightness / Auto-Enhance + Watermark Row */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleToggleEnhance}
            className={`px-3 py-1.5 rounded-xl text-[11px] font-black flex items-center gap-1.5 border cursor-pointer transition-all ${
              autoEnhanced
                ? 'bg-amber-400 text-slate-950 border-amber-300'
                : 'bg-white/10 text-white/85 border-white/15 hover:bg-white/15'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>{autoEnhanced ? 'Enhanced ✓' : 'Auto Enhance'}</span>
          </button>

          <div className="flex-1 min-w-[140px] flex items-center gap-2 bg-white/5 border border-white/10 rounded-xl px-2.5 py-1.5">
            <Sun className="w-3.5 h-3.5 text-amber-300 flex-shrink-0" />
            <input
              type="range"
              min={0.8}
              max={1.35}
              step={0.05}
              value={brightness}
              onChange={(e) => {
                setBrightness(parseFloat(e.target.value));
                setAutoEnhanced(false);
              }}
              className="w-full accent-[#5d51e8] cursor-pointer"
              aria-label="Brightness"
            />
            <span className="text-[10px] font-black text-white/70 w-9 text-right">
              {Math.round(brightness * 100)}%
            </span>
          </div>

          <button
            type="button"
            onClick={() => setWatermarkEnabled((prev) => !prev)}
            className={`px-3 py-1.5 rounded-xl text-[11px] font-black flex items-center gap-1.5 border cursor-pointer transition-all ${
              watermarkEnabled
                ? 'bg-emerald-500 text-white border-emerald-400'
                : 'bg-white/10 text-white/85 border-white/15 hover:bg-white/15'
            }`}
          >
            <Tag className="w-3.5 h-3.5" />
            <span>Watermark</span>
          </button>
        </div>

        {/* Editable Watermark Text (when enabled) */}
        {watermarkEnabled && (
          <input
            type="text"
            value={watermarkText}
            onChange={(e) => setWatermarkText(e.target.value)}
            placeholder="Watermark text (e.g. Balaji Textiles • 37914)"
            className="w-full px-3 py-2 rounded-xl bg-zinc-900 border border-white/15 text-xs font-bold text-white outline-none focus:border-emerald-400"
          />
        )}

        {/* Action Buttons */}
        <div className="flex items-center gap-2.5 pt-1">
          <button
            type="button"
            disabled={applying}
            onClick={onClose}
            className="flex-1 py-3 rounded-2xl bg-white/10 hover:bg-white/15 text-white text-xs font-black cursor-pointer disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={applying || Boolean(loadError) || imgDims.w === 0}
            onClick={handleApplyCrop}
            className="flex-1 py-3 rounded-2xl bg-gradient-to-r from-[#25D366] to-emerald-600 hover:from-[#1fbd5b] hover:to-emerald-700 disabled:opacity-50 text-white text-xs font-black flex items-center justify-center gap-1.5 shadow-lg shadow-emerald-500/25 cursor-pointer"
          >
            {applying ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Applying...</span>
              </>
            ) : (
              <>
                <Check className="w-4 h-4 stroke-[3]" />
                <span>Apply Crop</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
