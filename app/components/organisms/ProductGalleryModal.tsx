import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { 
  ChevronLeft, 
  ChevronRight, 
  X, 
  ZoomIn, 
  ZoomOut, 
  RotateCw, 
  Maximize2,
  Move
} from 'lucide-react';
import { Product } from '../../lib/db';

interface ProductGalleryModalProps {
  isOpen: boolean;
  onClose: () => void;
  product: Product | null;
  initialImageIndex?: number;
}

const ZOOM_PRESETS = [1, 1.5, 2, 3, 4];

export default function ProductGalleryModal({
  isOpen,
  onClose,
  product,
  initialImageIndex = 0
}: ProductGalleryModalProps) {
  const [currentIndex, setCurrentIndex] = useState(initialImageIndex);
  const [zoom, setZoom] = useState<number>(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [rotation, setRotation] = useState<number>(0);
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const [showPresets, setShowPresets] = useState<boolean>(false);

  const containerRef = useRef<HTMLDivElement>(null);
  const dragStartRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const panStartRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });

  useEffect(() => {
    if (isOpen) {
      setCurrentIndex(initialImageIndex);
      setZoom(1);
      setPan({ x: 0, y: 0 });
      setRotation(0);
      setShowPresets(false);
    }
  }, [initialImageIndex, isOpen]);

  // Reset zoom & pan when switching images
  const resetZoom = useCallback(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setRotation(0);
  }, []);

  // Build full list of product images unconditionally
  const allImages = useMemo(() => {
    if (!product) return [];
    return product.images && product.images.length > 0
      ? product.images.map((img, i) => ({ url: img.url, label: img.label || `Photo ${i + 1}` }))
      : product.imageUrl ? [{ url: product.imageUrl, label: 'Main Photo' }] : [];
  }, [product]);

  const handlePrev = useCallback(() => {
    if (allImages.length === 0) return;
    resetZoom();
    setCurrentIndex(prev => (prev === 0 ? allImages.length - 1 : prev - 1));
  }, [allImages.length, resetZoom]);

  const handleNext = useCallback(() => {
    if (allImages.length === 0) return;
    resetZoom();
    setCurrentIndex(prev => (prev === allImages.length - 1 ? 0 : prev + 1));
  }, [allImages.length, resetZoom]);

  const handleZoomIn = useCallback(() => {
    setZoom(prev => Math.min(5, +(prev + 0.25).toFixed(2)));
  }, []);

  const handleZoomOut = useCallback(() => {
    setZoom(prev => {
      const next = Math.max(1, +(prev - 0.25).toFixed(2));
      if (next === 1) setPan({ x: 0, y: 0 });
      return next;
    });
  }, []);

  const handleSetPreset = (level: number) => {
    setZoom(level);
    if (level === 1) setPan({ x: 0, y: 0 });
    setShowPresets(false);
  };

  const handleRotate = () => {
    setRotation(r => (r + 90) % 360);
  };

  const handleDoubleTap = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (zoom > 1) {
      resetZoom();
    } else {
      setZoom(2);
    }
  };

  // Keyboard navigation & zoom shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      } else if (e.key === 'ArrowLeft') {
        if (zoom <= 1) {
          e.preventDefault();
          e.stopPropagation();
          handlePrev();
        } else {
          setPan(p => ({ ...p, x: p.x + 40 }));
        }
      } else if (e.key === 'ArrowRight') {
        if (zoom <= 1) {
          e.preventDefault();
          e.stopPropagation();
          handleNext();
        } else {
          setPan(p => ({ ...p, x: p.x - 40 }));
        }
      } else if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        handleZoomIn();
      } else if (e.key === '-') {
        e.preventDefault();
        handleZoomOut();
      } else if (e.key === '0') {
        e.preventDefault();
        resetZoom();
      } else if (e.key === 'r' || e.key === 'R') {
        e.preventDefault();
        handleRotate();
      }
    };

    if (isOpen) {
      window.addEventListener('keydown', handleKeyDown);
    }
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, zoom, handlePrev, handleNext, handleZoomIn, handleZoomOut, resetZoom, onClose]);

  // Non-passive wheel zoom listener
  useEffect(() => {
    const container = containerRef.current;
    if (!container || !isOpen) return;

    const handleWheel = (e: WheelEvent) => {
      e.preventDefault();
      const delta = e.deltaY < 0 ? 0.25 : -0.25;
      setZoom(prev => {
        const next = Math.min(5, Math.max(1, +(prev + delta).toFixed(2)));
        if (next === 1) setPan({ x: 0, y: 0 });
        return next;
      });
    };

    container.addEventListener('wheel', handleWheel, { passive: false });
    return () => container.removeEventListener('wheel', handleWheel);
  }, [isOpen]);

  // Mouse drag-to-pan handlers
  const handleMouseDown = (e: React.MouseEvent) => {
    if (zoom <= 1) return;
    setIsDragging(true);
    dragStartRef.current = { x: e.clientX, y: e.clientY };
    panStartRef.current = { ...pan };
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    if (!isDragging || zoom <= 1) return;
    const dx = e.clientX - dragStartRef.current.x;
    const dy = e.clientY - dragStartRef.current.y;
    setPan({
      x: panStartRef.current.x + dx,
      y: panStartRef.current.y + dy
    });
  };

  const handleMouseUp = () => {
    setIsDragging(false);
  };

  // Early return after ALL hooks are called
  if (!isOpen || !product || allImages.length === 0) return null;

  const safeIndex = Math.min(Math.max(0, currentIndex), allImages.length - 1);
  const currentImage = allImages[safeIndex] || allImages[0];
  const zoomPct = Math.round(zoom * 100);

  return (
    <div
      className="fixed inset-0 z-[80] bg-black/95 backdrop-blur-md flex items-center justify-center p-3 sm:p-5 animate-in fade-in duration-200 cursor-pointer select-none"
      onClick={onClose}
    >
      <div
        className="relative max-w-5xl w-full max-h-[95vh] flex flex-col items-center justify-between cursor-default"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Header Bar */}
        <div className="w-full flex items-center justify-between p-3 bg-zinc-900/90 backdrop-blur-md rounded-2xl border border-zinc-800 text-white mb-3 shadow-lg">
          <div className="flex items-center gap-2 min-w-0">
            {product.brand && (
              <span className="px-2.5 py-0.5 bg-amber-400 text-slate-950 text-[10px] font-black uppercase rounded-lg flex-shrink-0">
                {product.brand}
              </span>
            )}
            <h3 className="text-sm sm:text-base font-black truncate text-white">{product.nameEn}</h3>
            {product.code && (
              <span className="text-xs font-bold text-slate-400 hidden sm:inline">({product.code})</span>
            )}
          </div>

          <div className="flex items-center gap-2.5 flex-shrink-0">
            <span className="text-xs font-extrabold bg-white/10 px-3 py-1 rounded-xl text-amber-300 border border-white/10">
              {safeIndex + 1} / {allImages.length}
            </span>
            <button
              type="button"
              onClick={onClose}
              className="p-2 bg-white/10 hover:bg-white/20 text-white rounded-full transition-colors cursor-pointer"
              title="Close Preview (or press ESC)"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Main Image Display Stage with Zoom & Pan */}
        <div 
          ref={containerRef}
          className={`relative w-full h-[60vh] sm:h-[68vh] flex items-center justify-center bg-zinc-950/95 rounded-3xl border border-zinc-800/80 overflow-hidden group shadow-2xl ${
            zoom > 1 ? (isDragging ? 'cursor-grabbing' : 'cursor-grab') : 'cursor-zoom-in'
          }`}
          onMouseDown={handleMouseDown}
          onMouseMove={handleMouseMove}
          onMouseUp={handleMouseUp}
          onMouseLeave={handleMouseUp}
          onDoubleClick={handleDoubleTap}
        >
          {/* Zoomable / Pannable Image */}
          <div
            className="w-full h-full flex items-center justify-center transition-transform duration-100 ease-out"
            style={{
              transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom}) rotate(${rotation}deg)`,
              transformOrigin: 'center center'
            }}
          >
            <img
              src={currentImage.url}
              alt={currentImage.label}
              className="max-w-full max-h-full object-contain pointer-events-none select-none"
              draggable={false}
            />
          </div>

          {/* Left Arrow Button */}
          {allImages.length > 1 && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                handlePrev();
              }}
              className="absolute left-3 top-1/2 -translate-y-1/2 p-3 bg-black/60 hover:bg-[#5d51e8] text-white rounded-full transition-all cursor-pointer shadow-lg border border-white/20 hover:scale-110 active:scale-95 group-hover:opacity-100 sm:opacity-90 z-20"
              title="Previous Photo (Left Arrow)"
            >
              <ChevronLeft className="w-6 h-6" />
            </button>
          )}

          {/* Right Arrow Button */}
          {allImages.length > 1 && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                handleNext();
              }}
              className="absolute right-3 top-1/2 -translate-y-1/2 p-3 bg-black/60 hover:bg-[#5d51e8] text-white rounded-full transition-all cursor-pointer shadow-lg border border-white/20 hover:scale-110 active:scale-95 group-hover:opacity-100 sm:opacity-90 z-20"
              title="Next Photo (Right Arrow)"
            >
              <ChevronRight className="w-6 h-6" />
            </button>
          )}

          {/* Top Floating Glassmorphism Zoom Controls Bar */}
          <div 
            className="absolute top-4 left-1/2 -translate-x-1/2 z-30 flex items-center gap-1 sm:gap-2 px-3 py-1.5 bg-black/75 backdrop-blur-md border border-white/15 rounded-2xl shadow-2xl text-white"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Zoom Out Button */}
            <button
              type="button"
              onClick={handleZoomOut}
              disabled={zoom <= 1}
              className="p-1.5 hover:bg-white/20 disabled:opacity-40 disabled:hover:bg-transparent rounded-lg transition-all active:scale-90 cursor-pointer"
              title="Zoom Out (-)"
            >
              <ZoomOut className="w-4 h-4 text-white" />
            </button>

            {/* Percentage Badge & Dropdown */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setShowPresets(!showPresets)}
                className="px-2.5 py-1 text-xs font-black rounded-lg hover:bg-white/20 transition-all cursor-pointer text-amber-300 min-w-[54px] text-center"
                title="Zoom Level (Click for presets)"
              >
                {zoomPct}%
              </button>

              {showPresets && (
                <div className="absolute top-full mt-2 left-1/2 -translate-x-1/2 bg-zinc-900 border border-white/20 rounded-xl shadow-2xl py-1 z-40 min-w-[80px]">
                  {ZOOM_PRESETS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => handleSetPreset(preset)}
                      className={`w-full text-left px-3 py-1.5 text-xs font-extrabold hover:bg-[#5d51e8] transition-colors cursor-pointer ${
                        Math.round(preset * 100) === zoomPct ? 'text-amber-300 font-black' : 'text-zinc-200'
                      }`}
                    >
                      {Math.round(preset * 100)}%
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Zoom In Button */}
            <button
              type="button"
              onClick={handleZoomIn}
              disabled={zoom >= 5}
              className="p-1.5 hover:bg-white/20 disabled:opacity-40 disabled:hover:bg-transparent rounded-lg transition-all active:scale-90 cursor-pointer"
              title="Zoom In (+)"
            >
              <ZoomIn className="w-4 h-4 text-white" />
            </button>

            <span className="w-px h-4 bg-white/20 mx-0.5" />

            {/* Fit / Reset */}
            <button
              type="button"
              onClick={resetZoom}
              className="p-1.5 hover:bg-white/20 rounded-lg transition-all active:scale-90 cursor-pointer flex items-center gap-1 text-[11px] font-bold text-zinc-300 hover:text-white"
              title="Reset Zoom to 100% (0)"
            >
              <Maximize2 className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Fit</span>
            </button>

            {/* Rotate */}
            <button
              type="button"
              onClick={handleRotate}
              className="p-1.5 hover:bg-white/20 rounded-lg transition-all active:scale-90 cursor-pointer text-zinc-300 hover:text-white"
              title="Rotate 90° (R)"
            >
              <RotateCw className="w-3.5 h-3.5" />
            </button>

            {zoom > 1 && (
              <span className="hidden md:flex items-center gap-1 text-[10px] text-zinc-400 pl-1 border-l border-white/10 font-medium">
                <Move className="w-3 h-3" />
                <span>Drag to pan</span>
              </span>
            )}
          </div>

          {/* Bottom Label Overlay */}
          <div className="absolute bottom-3 left-1/2 -translate-x-1/2 px-4 py-1.5 bg-black/80 backdrop-blur-md rounded-full text-white text-xs font-bold border border-white/10 shadow-md pointer-events-none">
            {currentImage.label}
          </div>
        </div>

        {/* Bottom Thumbnails Strip */}
        {allImages.length > 1 && (
          <div className="w-full flex items-center justify-center gap-2 mt-3 overflow-x-auto py-1 scrollbar-none">
            {allImages.map((img, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => {
                  resetZoom();
                  setCurrentIndex(idx);
                }}
                className={`relative w-12 h-12 sm:w-14 sm:h-14 rounded-xl overflow-hidden border-2 transition-all cursor-pointer flex-shrink-0 ${
                  idx === safeIndex
                    ? 'border-[#5d51e8] scale-105 shadow-md shadow-[#5d51e8]/30 ring-2 ring-[#5d51e8]/50'
                    : 'border-white/20 opacity-60 hover:opacity-100'
                }`}
              >
                <img src={img.url} alt="" className="w-full h-full object-cover" />
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
