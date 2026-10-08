'use client';

import React, { useState, useEffect, useRef, useCallback } from 'react';
import { 
  ZoomIn, 
  ZoomOut, 
  RotateCw, 
  RefreshCw, 
  X, 
  Move,
  Maximize2
} from 'lucide-react';

export interface InteractiveImageZoomModalProps {
  isOpen?: boolean;
  onClose: () => void;
  imageUrl: string | null;
  altText?: string;
  title?: string;
  subtitle?: string;
}

export default function InteractiveImageZoomModal({
  isOpen = true,
  onClose,
  imageUrl,
  altText = 'Product Design',
  title,
  subtitle
}: InteractiveImageZoomModalProps) {
  const [scale, setScale] = useState(1);
  const [position, setPosition] = useState({ x: 0, y: 0 });
  const [rotation, setRotation] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const [dragStart, setDragStart] = useState({ x: 0, y: 0 });
  const [showPresets, setShowPresets] = useState(false);

  const containerRef = useRef<HTMLDivElement>(null);
  const lastTouchDistRef = useRef<number | null>(null);
  const lastTapRef = useRef<number>(0);

  // Reset transforms when image opens or changes
  useEffect(() => {
    if (isOpen) {
      setScale(1);
      setPosition({ x: 0, y: 0 });
      setRotation(0);
      setIsDragging(false);
      setShowPresets(false);
    }
  }, [isOpen, imageUrl]);

  // Handle Zoom In
  const handleZoomIn = useCallback(() => {
    setScale((prev) => Math.min(5, Number((prev + 0.25).toFixed(2))));
  }, []);

  // Handle Zoom Out
  const handleZoomOut = useCallback(() => {
    setScale((prev) => {
      const next = Math.max(1, Number((prev - 0.25).toFixed(2)));
      if (next === 1) setPosition({ x: 0, y: 0 });
      return next;
    });
  }, []);

  // Set precise zoom preset
  const handleSetZoomPreset = (targetScale: number) => {
    setScale(targetScale);
    if (targetScale === 1) setPosition({ x: 0, y: 0 });
    setShowPresets(false);
  };

  // Reset Zoom
  const handleReset = useCallback(() => {
    setScale(1);
    setPosition({ x: 0, y: 0 });
    setRotation(0);
    setShowPresets(false);
  }, []);

  // Rotate 90 degrees
  const handleRotate = useCallback(() => {
    setRotation((prev) => (prev + 90) % 360);
  }, []);

  // Keyboard navigation & Shortcuts (ESC, +, -, 0, r, Arrows)
  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      } else if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        handleZoomIn();
      } else if (e.key === '-' || e.key === '_') {
        e.preventDefault();
        handleZoomOut();
      } else if (e.key === '0' || e.key.toLowerCase() === 'r') {
        e.preventDefault();
        handleReset();
      } else if (scale > 1) {
        const step = 40;
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          setPosition(p => ({ ...p, x: p.x + step }));
        } else if (e.key === 'ArrowRight') {
          e.preventDefault();
          setPosition(p => ({ ...p, x: p.x - step }));
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          setPosition(p => ({ ...p, y: p.y + step }));
        } else if (e.key === 'ArrowDown') {
          e.preventDefault();
          setPosition(p => ({ ...p, y: p.y - step }));
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, scale, handleZoomIn, handleZoomOut, handleReset, onClose]);

  // Mouse wheel zoom (scroll up to zoom in, scroll down to zoom out)
  useEffect(() => {
    const container = containerRef.current;
    if (!isOpen || !container) return;

    const handleWheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();

      const delta = e.deltaY < 0 ? 0.25 : -0.25;
      setScale((prevScale) => {
        const newScale = Math.min(5, Math.max(1, Number((prevScale + delta).toFixed(2))));
        if (newScale === 1) {
          setPosition({ x: 0, y: 0 });
        }
        return newScale;
      });
    };

    container.addEventListener('wheel', handleWheel, { passive: false });
    return () => container.removeEventListener('wheel', handleWheel);
  }, [isOpen]);

  // Mouse drag handlers
  const handleMouseDown = (e: React.MouseEvent) => {
    if (scale <= 1 || e.button !== 0) return;
    setIsDragging(true);
    setDragStart({ x: e.clientX - position.x, y: e.clientY - position.y });
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    if (!isDragging || scale <= 1) return;
    setPosition({
      x: e.clientX - dragStart.x,
      y: e.clientY - dragStart.y
    });
  };

  const handleMouseUp = () => {
    setIsDragging(false);
  };

  // Mobile Touch handlers (Pinch-to-zoom & Double tap)
  const handleTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length === 2) {
      // 2 fingers: pinch start
      const t1 = e.touches[0];
      const t2 = e.touches[1];
      const dist = Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
      lastTouchDistRef.current = dist;
    } else if (e.touches.length === 1) {
      // Single touch: double tap detection or pan start
      const now = Date.now();
      if (now - lastTapRef.current < 300) {
        // Double tap toggle: 100% <-> 200%
        setScale((prev) => (prev > 1.2 ? 1 : 2));
        if (scale > 1.2) setPosition({ x: 0, y: 0 });
        lastTapRef.current = 0;
        return;
      }
      lastTapRef.current = now;

      if (scale > 1) {
        setIsDragging(true);
        setDragStart({
          x: e.touches[0].clientX - position.x,
          y: e.touches[0].clientY - position.y
        });
      }
    }
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (e.touches.length === 2 && lastTouchDistRef.current !== null) {
      // Pinching
      const t1 = e.touches[0];
      const t2 = e.touches[1];
      const currentDist = Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
      const ratio = currentDist / lastTouchDistRef.current;
      
      setScale((prevScale) => {
        const newScale = Math.min(5, Math.max(1, Number((prevScale * ratio).toFixed(2))));
        if (newScale === 1) setPosition({ x: 0, y: 0 });
        return newScale;
      });
      lastTouchDistRef.current = currentDist;
    } else if (e.touches.length === 1 && isDragging && scale > 1) {
      // Dragging / Panning
      setPosition({
        x: e.touches[0].clientX - dragStart.x,
        y: e.touches[0].clientY - dragStart.y
      });
    }
  };

  const handleTouchEnd = () => {
    lastTouchDistRef.current = null;
    setIsDragging(false);
  };

  if (!isOpen || !imageUrl) return null;

  const percentage = Math.round(scale * 100);

  return (
    <div 
      className="fixed inset-0 z-[120] flex flex-col items-center justify-center bg-black/95 backdrop-blur-md animate-in fade-in duration-200 select-none overflow-hidden"
      onClick={(e) => {
        // Close if clicking outside the image or when at 100%
        if (e.target === e.currentTarget && scale === 1) {
          onClose();
        }
      }}
    >
      {/* ─── TOP BAR: Header Details & Close Button ─── */}
      <div className="absolute top-0 inset-x-0 z-30 p-4 sm:p-5 flex items-center justify-between bg-gradient-to-b from-black/80 via-black/40 to-transparent pointer-events-none">
        <div className="text-left text-white max-w-[70%] pointer-events-auto">
          {title && (
            <h3 className="text-sm sm:text-base font-black truncate drop-shadow-md">
              {title}
            </h3>
          )}
          {subtitle && (
            <p className="text-[11px] font-bold text-white/70 truncate drop-shadow-sm">
              {subtitle}
            </p>
          )}
          <div className="flex items-center gap-2 mt-1">
            <span className="text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded-full bg-white/10 backdrop-blur-md text-amber-300 border border-white/10">
              🔍 HD Zoom Inspector
            </span>
            {scale > 1 && (
              <span className="text-[10px] font-bold text-emerald-400 bg-emerald-950/60 px-2 py-0.5 rounded-full border border-emerald-500/30 flex items-center gap-1">
                <Move className="w-2.5 h-2.5" />
                Drag to pan
              </span>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2 pointer-events-auto">
          <button 
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onClose();
            }} 
            className="p-3 bg-white/15 hover:bg-white/25 active:scale-95 text-white rounded-full transition-all cursor-pointer border border-white/20 shadow-2xl backdrop-blur-md"
            title="Close Zoom (ESC)"
          >
            <X className="w-5 h-5 sm:w-6 sm:h-6" />
          </button>
        </div>
      </div>

      {/* ─── MAIN INTERACTIVE CANVAS ─── */}
      <div 
        ref={containerRef}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        className={`w-full h-full flex items-center justify-center p-4 sm:p-8 overflow-hidden touch-none ${
          scale > 1 
            ? isDragging 
              ? 'cursor-grabbing' 
              : 'cursor-grab' 
            : 'cursor-zoom-in'
        }`}
        onClick={(e) => {
          // Double-click or single click when 1x zooms in
          if (e.target === containerRef.current && scale === 1) {
            onClose();
          }
        }}
      >
        <div
          style={{
            transform: `translate(${position.x}px, ${position.y}px) scale(${scale}) rotate(${rotation}deg)`,
            transition: isDragging ? 'none' : 'transform 180ms cubic-bezier(0.16, 1, 0.3, 1)',
            transformOrigin: 'center center'
          }}
          className="relative max-w-full max-h-full flex items-center justify-center pointer-events-auto"
        >
          <img 
            src={imageUrl} 
            alt={altText} 
            draggable={false}
            className="max-w-[85vw] max-h-[75vh] sm:max-h-[80vh] object-contain select-none drop-shadow-2xl pointer-events-none rounded-xl"
            loading="eager"
            decoding="async"
          />
        </div>
      </div>

      {/* ─── BOTTOM FLOATING ZOOM TOOLBAR (% Controls, + / -, Reset, Rotate) ─── */}
      <div className="absolute bottom-5 z-30 flex flex-col items-center gap-2">
        
        {/* Preset Percentage Selector (When clicking % pill) */}
        {showPresets && (
          <div className="flex items-center gap-1.5 p-1.5 bg-zinc-900/90 backdrop-blur-xl border border-white/20 rounded-2xl shadow-2xl animate-in zoom-in-95 duration-150 mb-1">
            {[1, 1.5, 2, 3, 4].map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => handleSetZoomPreset(preset)}
                className={`px-3 py-1 rounded-xl text-xs font-black transition-all cursor-pointer ${
                  scale === preset 
                    ? 'bg-[#5d51e8] text-white shadow-md' 
                    : 'text-white/80 hover:bg-white/10 hover:text-white'
                }`}
              >
                {Math.round(preset * 100)}%
              </button>
            ))}
          </div>
        )}

        {/* Main Glassmorphism Toolbar */}
        <div className="flex items-center gap-1 sm:gap-2 px-3 sm:px-4 py-2 bg-zinc-950/85 backdrop-blur-xl border border-white/20 rounded-2xl sm:rounded-full shadow-2xl text-white">
          
          {/* Zoom Out Button */}
          <button
            type="button"
            disabled={scale <= 1}
            onClick={handleZoomOut}
            className="p-2 sm:p-2.5 rounded-full hover:bg-white/15 active:scale-90 disabled:opacity-30 disabled:hover:bg-transparent transition-all cursor-pointer"
            title="Zoom Out (-)"
          >
            <ZoomOut className="w-4 h-4 sm:w-5 sm:h-5" />
          </button>

          {/* Percentage Indicator Badge (Clickable for presets) */}
          <button
            type="button"
            onClick={() => setShowPresets(prev => !prev)}
            className="px-3 py-1 sm:py-1.5 rounded-xl bg-white/10 hover:bg-white/20 border border-white/10 text-xs sm:text-sm font-black text-amber-300 min-w-[62px] sm:min-w-[70px] text-center transition-all cursor-pointer active:scale-95"
            title="Click to select zoom preset"
          >
            {percentage}%
          </button>

          {/* Zoom In Button */}
          <button
            type="button"
            disabled={scale >= 5}
            onClick={handleZoomIn}
            className="p-2 sm:p-2.5 rounded-full hover:bg-white/15 active:scale-90 disabled:opacity-30 disabled:hover:bg-transparent transition-all cursor-pointer"
            title="Zoom In (+)"
          >
            <ZoomIn className="w-4 h-4 sm:w-5 sm:h-5" />
          </button>

          <div className="h-5 w-px bg-white/20 mx-0.5 sm:mx-1" />

          {/* Reset / 100% Fit Button */}
          <button
            type="button"
            onClick={handleReset}
            className={`p-2 sm:p-2.5 rounded-full hover:bg-white/15 active:scale-90 transition-all cursor-pointer ${
              scale === 1 && rotation === 0 ? 'text-white/40' : 'text-indigo-400 hover:text-indigo-300'
            }`}
            title="Reset Zoom & Pan (100% / Key: 0)"
          >
            <RefreshCw className="w-4 h-4 sm:w-4.5 sm:h-4.5" />
          </button>

          {/* Rotate 90° Button */}
          <button
            type="button"
            onClick={handleRotate}
            className="p-2 sm:p-2.5 rounded-full hover:bg-white/15 active:scale-90 text-white/80 hover:text-white transition-all cursor-pointer"
            title="Rotate 90° Clockwise"
          >
            <RotateCw className="w-4 h-4 sm:w-4.5 sm:h-4.5" />
          </button>

        </div>

        {/* Bottom Helpful Micro-guide */}
        <p className="text-[10px] text-white/50 font-bold hidden sm:block">
          Scroll wheel / Pinch to zoom • Drag to pan • ESC or click outside to close
        </p>

      </div>
    </div>
  );
}
