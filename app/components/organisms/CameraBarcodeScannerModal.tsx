'use client';

import React, { useEffect, useRef, useState, useCallback } from 'react';
import {
  X,
  Camera,
  Flashlight,
  FlashlightOff,
  SwitchCamera,
  Loader2,
  AlertCircle,
  RefreshCw,
  ScanLine,
} from 'lucide-react';
import {
  clampZoom,
  getHardwareZoomRange,
  applyHardwareZoom,
} from '../../lib/cameraUtils';
import { normalizeBarcode } from '../../lib/busyParser';

interface CameraBarcodeScannerModalProps {
  isOpen: boolean;
  onClose: () => void;
  onDetected: (code: string) => void;
  /** When true, keeps the camera open for rapid multi-barcode scanning (used by Stock Count). */
  continuous?: boolean;
  /** Optional status banner text shown inside continuous scanner (e.g. last scanned item name). */
  continuousStatus?: string | null;
}

interface NativeBarcodeDetector {
  detect: (source: HTMLVideoElement) => Promise<Array<{ rawValue?: string }>>;
}

interface NativeBarcodeDetectorConstructor {
  new (options?: { formats?: string[] }): NativeBarcodeDetector;
  getSupportedFormats?: () => Promise<string[]>;
}

const TARGET_FORMATS = [
  'code_128',
  'code_39',
  'ean_13',
  'ean_8',
  'upc_a',
  'upc_e',
  'qr_code',
];

export default function CameraBarcodeScannerModal({
  isOpen,
  onClose,
  onDetected,
  continuous = false,
  continuousStatus = null,
}: CameraBarcodeScannerModalProps) {
  if (!isOpen) return null;

  return (
    <CameraBarcodeScannerContent
      onClose={onClose}
      onDetected={onDetected}
      continuous={continuous}
      continuousStatus={continuousStatus}
    />
  );
}

function CameraBarcodeScannerContent({
  onClose,
  onDetected,
  continuous,
  continuousStatus,
}: {
  onClose: () => void;
  onDetected: (code: string) => void;
  continuous: boolean;
  continuousStatus: string | null;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const zxingControlsRef = useRef<{ stop: () => void } | null>(null);
  const timerRef = useRef<number | null>(null);
  const detectedOnceRef = useRef(false);
  const lastScanRef = useRef<{ code: string; at: number } | null>(null);
  const [scanCount, setScanCount] = useState(0);
  const [lastScannedCode, setLastScannedCode] = useState<string | null>(null);

  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [starting, setStarting] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [maxZoom, setMaxZoom] = useState(3);
  const [hardwareZoomSupported, setHardwareZoomSupported] = useState(false);
  const [engineLabel, setEngineLabel] = useState<string>('Initializing...');
  const [retryTick, setRetryTick] = useState(0);
  const pinchStartRef = useRef<{ dist: number; zoom: number } | null>(null);

  const stopCamera = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (zxingControlsRef.current) {
      try {
        zxingControlsRef.current.stop();
      } catch {
        // ignore stop errors
      }
      zxingControlsRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          // ignore
        }
      });
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  const handleSuccess = useCallback(
    (rawValue: string) => {
      const cleaned = normalizeBarcode(rawValue);
      if (!cleaned) return;

      if (continuous) {
        const now = Date.now();
        const prev = lastScanRef.current;
        if (prev) {
          const sameCode = prev.code.toLowerCase() === cleaned.toLowerCase();
          const cooldownMs = sameCode ? 1300 : 550;
          if (now - prev.at < cooldownMs) return;
        }
        lastScanRef.current = { code: cleaned, at: now };
        setScanCount((n) => n + 1);
        setLastScannedCode(cleaned);
        if (typeof navigator !== 'undefined' && navigator.vibrate) {
          try {
            navigator.vibrate(40);
          } catch {
            // ignore
          }
        }
        onDetected(cleaned);
        return;
      }

      if (detectedOnceRef.current) return;
      detectedOnceRef.current = true;
      if (typeof navigator !== 'undefined' && navigator.vibrate) {
        try {
          navigator.vibrate([30, 40, 30]);
        } catch {
          // ignore
        }
      }
      stopCamera();
      onDetected(cleaned);
      onClose();
    },
    [continuous, onDetected, onClose, stopCamera]
  );

  // Close on Escape
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        stopCamera();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, stopCamera]);

  // Start camera & barcode decoder
  useEffect(() => {
    let cancelled = false;
    detectedOnceRef.current = false;

    async function startScanner() {
      stopCamera();
      setStarting(true);
      setError(null);
      setTorchOn(false);
      setTorchSupported(false);

      if (
        typeof navigator === 'undefined' ||
        !navigator.mediaDevices ||
        !navigator.mediaDevices.getUserMedia
      ) {
        setError(
          'Camera access is unavailable in this browser. Make sure the site is opened over HTTPS (Chrome or Safari).'
        );
        setStarting(false);
        return;
      }

      try {
        // Request rear camera first (falls back to any available camera)
        let stream: MediaStream;
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: {
              facingMode: { ideal: facingMode },
              width: { ideal: 1280 },
              height: { ideal: 720 },
            },
            audio: false,
          });
        } catch {
          stream = await navigator.mediaDevices.getUserMedia({
            video: true,
            audio: false,
          });
        }

        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }

        streamRef.current = stream;

        // Check flashlight / torch & hardware zoom capability on active video track
        const videoTrack = stream.getVideoTracks()[0];
        if (videoTrack && typeof videoTrack.getCapabilities === 'function') {
          const caps = videoTrack.getCapabilities() as MediaTrackCapabilities & {
            torch?: boolean;
          };
          if (caps?.torch) {
            setTorchSupported(true);
          }
        }
        const zoomRange = getHardwareZoomRange(videoTrack);
        setHardwareZoomSupported(zoomRange.supported);
        setMaxZoom(zoomRange.supported ? Math.min(4, Math.max(3, Math.floor(zoomRange.max))) : 3);
        setZoom(1);

        const videoEl = videoRef.current;
        if (!videoEl) return;

        videoEl.srcObject = stream;
        videoEl.setAttribute('playsinline', 'true');
        await videoEl.play();

        if (cancelled) return;
        setStarting(false);

        // Engine 1: Native Hardware-Accelerated BarcodeDetector (Android Chrome / Edge)
        const DetectorCtor = (
          window as unknown as { BarcodeDetector?: NativeBarcodeDetectorConstructor }
        ).BarcodeDetector;

        let useNative = false;
        if (DetectorCtor) {
          try {
            const supported = DetectorCtor.getSupportedFormats
              ? await DetectorCtor.getSupportedFormats()
              : TARGET_FORMATS;
            if (supported.includes('code_128')) {
              useNative = true;
            }
          } catch {
            useNative = false;
          }
        }

        if (useNative && DetectorCtor) {
          setEngineLabel('HD Native Scanner');
          const detector = new DetectorCtor({ formats: TARGET_FORMATS });
          let busy = false;
          timerRef.current = window.setInterval(async () => {
            if (cancelled || busy || detectedOnceRef.current) return;
            if (!videoRef.current || videoRef.current.readyState < 2) return;
            busy = true;
            try {
              const barcodes = await detector.detect(videoRef.current);
              if (barcodes && barcodes.length > 0 && barcodes[0].rawValue) {
                handleSuccess(barcodes[0].rawValue);
              }
            } catch {
              // Ignore transient frame errors
            } finally {
              busy = false;
            }
          }, 180);
          return;
        }

        // Engine 2: Universal ZXing Decoder (iOS Safari, Firefox, WebViews)
        setEngineLabel('Universal Camera Scanner');
        const [{ BrowserMultiFormatReader }, { BarcodeFormat, DecodeHintType }] =
          await Promise.all([
            import('@zxing/browser'),
            import('@zxing/library'),
          ]);

        if (cancelled || !videoRef.current) return;

        const hints = new Map();
        hints.set(DecodeHintType.POSSIBLE_FORMATS, [
          BarcodeFormat.CODE_128,
          BarcodeFormat.CODE_39,
          BarcodeFormat.EAN_13,
          BarcodeFormat.EAN_8,
          BarcodeFormat.UPC_A,
          BarcodeFormat.UPC_E,
          BarcodeFormat.QR_CODE,
        ]);
        hints.set(DecodeHintType.TRY_HARDER, true);

        const reader = new BrowserMultiFormatReader(hints, {
          delayBetweenScanAttempts: 180,
        });

        const controls = await reader.decodeFromStream(
          stream,
          videoRef.current,
          (result) => {
            if (result && result.getText()) {
              handleSuccess(result.getText());
            }
          }
        );

        if (cancelled) {
          controls.stop();
          return;
        }
        zxingControlsRef.current = controls;
      } catch (err: unknown) {
        if (cancelled) return;
        const name = err instanceof Error ? err.name : '';
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
          setError(
            'Camera permission was denied. Please allow camera access for this site in your browser settings and tap Retry.'
          );
        } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
          setError(
            'No camera was detected on this device. You can still use a hardware scanner gun or type the code.'
          );
        } else if (name === 'NotReadableError') {
          setError(
            'Camera is currently being used by another app. Close the other app and tap Retry.'
          );
        } else {
          setError(
            err instanceof Error
              ? err.message
              : 'Could not open camera. Please check browser permissions.'
          );
        }
        setStarting(false);
      }
    }

    startScanner();

    return () => {
      cancelled = true;
      stopCamera();
    };
  }, [facingMode, retryTick, handleSuccess, stopCamera]);

  const handleToggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track) return;
    const next = !torchOn;
    try {
      await track.applyConstraints({
        advanced: [{ torch: next } as MediaTrackConstraintSet],
      });
      setTorchOn(next);
    } catch {
      // Torch constraint not supported on this track
    }
  };

  const handleChangeZoom = async (target: number) => {
    const next = clampZoom(target, 1, maxZoom);
    setZoom(next);
    const track = streamRef.current?.getVideoTracks()[0];
    if (hardwareZoomSupported && track) {
      await applyHardwareZoom(track, next);
    }
  };

  const handleTouchStartZoom = (e: React.TouchEvent) => {
    if (e.touches.length === 2) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      pinchStartRef.current = { dist: Math.hypot(dx, dy), zoom };
    }
  };

  const handleTouchMoveZoom = (e: React.TouchEvent) => {
    if (e.touches.length === 2 && pinchStartRef.current && pinchStartRef.current.dist > 0) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      const ratio = Math.hypot(dx, dy) / pinchStartRef.current.dist;
      handleChangeZoom(pinchStartRef.current.zoom * ratio);
    }
  };

  const handleTouchEndZoom = () => {
    pinchStartRef.current = null;
  };

  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          stopCamera();
          onClose();
        }
      }}
      className="fixed inset-0 z-[95] bg-black/85 backdrop-blur-md flex items-end sm:items-center justify-center p-0 sm:p-4 animate-in fade-in duration-200"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md bg-zinc-950 border border-white/10 rounded-t-[2rem] sm:rounded-[2rem] shadow-2xl overflow-hidden flex flex-col animate-in slide-in-from-bottom sm:zoom-in-95 duration-200"
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-white/10 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-2xl bg-[#5d51e8] text-white flex items-center justify-center flex-shrink-0 shadow-md shadow-[#5d51e8]/30">
              <Camera className="w-4 h-4" />
            </div>
            <div className="text-left min-w-0">
              <h3 className="text-sm font-black text-white leading-tight truncate">
                Camera Barcode Scanner
              </h3>
              <p className="text-[11px] font-semibold text-white/50 truncate">
                {error ? 'Camera unavailable' : engineLabel}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              stopCamera();
              onClose();
            }}
            className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 text-white/80 hover:text-white flex items-center justify-center transition-colors cursor-pointer flex-shrink-0"
            title="Close scanner"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Camera Viewport */}
        <div
          className="relative w-full aspect-[4/3] bg-black overflow-hidden flex items-center justify-center touch-none"
          onTouchStart={handleTouchStartZoom}
          onTouchMove={handleTouchMoveZoom}
          onTouchEnd={handleTouchEndZoom}
        >
          <video
            ref={videoRef}
            muted
            playsInline
            autoPlay
            style={
              !hardwareZoomSupported && zoom > 1
                ? { transform: `scale(${zoom})`, transformOrigin: 'center center' }
                : undefined
            }
            className={`w-full h-full object-cover transition-transform duration-150 ${error ? 'hidden' : 'block'}`}
          />

          {/* Loading Spinner */}
          {starting && !error && (
            <div className="absolute inset-0 bg-black/75 flex flex-col items-center justify-center gap-2.5 text-white">
              <Loader2 className="w-8 h-8 animate-spin text-[#8176ff]" />
              <p className="text-xs font-bold text-white/80">Opening rear camera...</p>
            </div>
          )}

          {/* Error State */}
          {error && (
            <div className="p-6 text-center space-y-4 max-w-xs">
              <div className="w-12 h-12 rounded-2xl bg-rose-500/15 border border-rose-500/30 text-rose-400 flex items-center justify-center mx-auto">
                <AlertCircle className="w-6 h-6" />
              </div>
              <p className="text-xs font-bold text-white/80 leading-relaxed">{error}</p>
              <button
                type="button"
                onClick={() => setRetryTick((prev) => prev + 1)}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-full bg-[#5d51e8] hover:bg-[#4b3fd3] text-white text-xs font-black active:scale-95 transition-all cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Retry Camera</span>
              </button>
            </div>
          )}

          {/* Barcode Aim Frame Overlay */}
          {!starting && !error && (
            <div className="absolute inset-0 pointer-events-none flex flex-col items-center justify-center p-6">
              <div className="relative w-full max-w-[280px] h-32 rounded-2xl border-2 border-white/75 shadow-[0_0_0_9999px_rgba(0,0,0,0.45)] overflow-hidden">
                {/* Corner accents */}
                <span className="absolute top-0 left-0 w-5 h-5 border-t-4 border-l-4 border-emerald-400 rounded-tl-xl" />
                <span className="absolute top-0 right-0 w-5 h-5 border-t-4 border-r-4 border-emerald-400 rounded-tr-xl" />
                <span className="absolute bottom-0 left-0 w-5 h-5 border-b-4 border-l-4 border-emerald-400 rounded-bl-xl" />
                <span className="absolute bottom-0 right-0 w-5 h-5 border-b-4 border-r-4 border-emerald-400 rounded-br-xl" />

                {/* Animated scan line */}
                <div className="absolute left-2 right-2 top-1/2 -translate-y-1/2 h-0.5 bg-emerald-400 shadow-[0_0_12px_rgba(52,211,153,0.95)] animate-pulse" />
              </div>
              <span className="mt-4 inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-black/70 border border-white/15 text-[11px] font-bold text-white/90">
                <ScanLine className="w-3.5 h-3.5 text-emerald-400" />
                <span>Align saree barcode inside frame</span>
              </span>
            </div>
          )}

          {/* 1x / 2x / 3x Zoom Pills */}
          {!starting && !error && (
            <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-20 flex items-center gap-1 bg-black/65 backdrop-blur-md border border-white/15 rounded-full p-1">
              {[1, 2, 3].filter((z) => z <= maxZoom).map((preset) => {
                const isActive = Math.abs(zoom - preset) < 0.25;
                return (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => handleChangeZoom(preset)}
                    className={`px-2.5 py-1 rounded-full text-[11px] font-black transition-all cursor-pointer ${
                      isActive
                        ? 'bg-amber-400 text-slate-950 shadow-sm'
                        : 'text-white/80 hover:text-white'
                    }`}
                  >
                    {preset}x
                  </button>
                );
              })}
            </div>
          )}
          {/* Continuous Mode Live Scan Toast */}
          {continuous && (lastScannedCode || continuousStatus) && (
            <div className="absolute top-3 left-3 right-3 z-20 pointer-events-none flex justify-center">
              <div className="px-3.5 py-2 rounded-2xl bg-emerald-600/95 text-white text-xs font-black shadow-xl border border-emerald-300/40 max-w-full truncate">
                {continuousStatus || `Scanned: ${lastScannedCode} (Total: ${scanCount})`}
              </div>
            </div>
          )}
        </div>

        {/* Footer Controls */}
        <div className="p-4 bg-zinc-900/90 border-t border-white/10 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            {torchSupported && !error && (
              <button
                type="button"
                onClick={handleToggleTorch}
                className={`px-3.5 py-2.5 rounded-xl text-xs font-black flex items-center gap-1.5 border transition-all active:scale-95 cursor-pointer ${
                  torchOn
                    ? 'bg-amber-400 text-slate-950 border-amber-300'
                    : 'bg-white/10 hover:bg-white/15 text-white border-white/15'
                }`}
              >
                {torchOn ? (
                  <FlashlightOff className="w-4 h-4" />
                ) : (
                  <Flashlight className="w-4 h-4" />
                )}
                <span>{torchOn ? 'Flash Off' : 'Flash'}</span>
              </button>
            )}

            {!error && (
              <button
                type="button"
                onClick={() =>
                  setFacingMode((prev) =>
                    prev === 'environment' ? 'user' : 'environment'
                  )
                }
                className="px-3.5 py-2.5 rounded-xl bg-white/10 hover:bg-white/15 text-white border border-white/15 text-xs font-black flex items-center gap-1.5 transition-all active:scale-95 cursor-pointer"
                title="Switch front/back camera"
              >
                <SwitchCamera className="w-4 h-4" />
                <span>Flip</span>
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={() => {
              stopCamera();
              onClose();
            }}
            className={`px-5 py-2.5 rounded-xl text-xs font-black transition-all active:scale-95 cursor-pointer ${
              continuous
                ? 'bg-emerald-500 hover:bg-emerald-600 text-white shadow-lg shadow-emerald-500/25'
                : 'bg-white/10 hover:bg-white/20 text-white'
            }`}
          >
            {continuous ? `Done (${scanCount})` : 'Cancel'}
          </button>
        </div>
      </div>
    </div>
  );
}
