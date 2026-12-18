'use client';

import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  X,
  Camera,
  ScanLine,
  Flashlight,
  FlashlightOff,
  SwitchCamera,
  Check,
  Loader2,
  AlertCircle,
  Plus,
  Image as ImageIcon,
  MapPin,
  Share2,
  Star,
  Trash2,
  RefreshCw,
  Send,
  Copy,
  Sparkles,
  ChevronDown,
  ChevronUp,
  Crop,
  Grid3x3,
  Timer,
} from 'lucide-react';
import { auth } from '../../lib/firebase';
import { Product } from '../../lib/db';
import { uploadProductImageDirect } from '../../lib/directUpload';
import { buildProductShareMessage } from '../../lib/shareProduct';
import {
  clampZoom,
  computeZoomCropRect,
  getHardwareZoomRange,
  applyHardwareZoom,
} from '../../lib/cameraUtils';
import ShareProductModal from './ShareProductModal';
import ImageCropModal from './ImageCropModal';

interface QuickCaptureModalProps {
  isOpen: boolean;
  onClose: () => void;
  performer: { uid: string; name: string; email: string; role?: string };
  isSuperAdmin?: boolean;
  categories?: string[];
  priceRangePct?: number;
  onProductsSaved?: () => void;
}

interface CapturedPhoto {
  id: string;
  previewUrl: string;
  remoteUrl?: string;
  provider?: 'cloudinary' | 'firebase' | 'inline';
  status: 'uploading' | 'done' | 'error';
  errorMsg?: string;
  blob: Blob;
}

interface DraftCaptureItem {
  localId: string;
  barcode: string;
  nameEn: string;
  price: string;
  category: string;
  brand: string;
  design: string;
  unit: string;
  location: string;
  descEn: string;
  photos: CapturedPhoto[];
  matchedFromBusy: boolean;
  existingProduct: Product | null;
  appendToExisting: boolean;
}

interface NativeBarcodeDetector {
  detect: (source: HTMLVideoElement) => Promise<Array<{ rawValue?: string }>>;
}

interface NativeBarcodeDetectorConstructor {
  new (options?: { formats?: string[] }): NativeBarcodeDetector;
  getSupportedFormats?: () => Promise<string[]>;
}

const RECENT_RACKS_KEY = 'balaji_quick_capture_recent_racks';
const SCAN_FORMATS = ['code_128', 'code_39', 'ean_13', 'ean_8', 'upc_a', 'upc_e', 'qr_code'];

function createEmptyDraft(defaultCategory = 'General'): DraftCaptureItem {
  return {
    localId: `draft_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    barcode: '',
    nameEn: '',
    price: '',
    category: defaultCategory,
    brand: '',
    design: '',
    unit: 'Pcs',
    location: '',
    descEn: '',
    photos: [],
    matchedFromBusy: false,
    existingProduct: null,
    appendToExisting: false,
  };
}

async function getAuthHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (typeof window !== 'undefined' && auth?.currentUser) {
    try {
      const token = await auth.currentUser.getIdToken();
      if (token) headers.Authorization = `Bearer ${token}`;
    } catch {
      // Cookie session works for admin
    }
  }
  return headers;
}

function playBeep() {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.frequency.value = 920;
    gain.gain.value = 0.14;
    osc.start();
    osc.stop(ctx.currentTime + 0.1);
  } catch {
    // ignore
  }
}

export default function QuickCaptureModal(props: QuickCaptureModalProps) {
  if (!props.isOpen) return null;
  return <QuickCaptureStudio {...props} />;
}

function QuickCaptureStudio({
  onClose,
  performer,
  isSuperAdmin = false,
  categories = [],
  priceRangePct = 5,
  onProductsSaved,
}: QuickCaptureModalProps) {
  const defaultCat = categories[0] || 'General';

  // Camera refs & state
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const scanTimerRef = useRef<number | null>(null);
  const uploadPromisesRef = useRef<Map<string, Promise<string>>>(new Map());

  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [cameraStarting, setCameraStarting] = useState(true);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [maxZoom, setMaxZoom] = useState(3);
  const [hardwareZoomSupported, setHardwareZoomSupported] = useState(false);
  const [showGrid, setShowGrid] = useState(false);
  const [timerEnabled, setTimerEnabled] = useState(false);
  const [timerCountdown, setTimerCountdown] = useState<number | null>(null);
  const [autoCropEnabled, setAutoCropEnabled] = useState(false);
  const [focusRing, setFocusRing] = useState<{ x: number; y: number } | null>(null);
  const [croppingPhotoId, setCroppingPhotoId] = useState<string | null>(null);
  const [shutterFlash, setShutterFlash] = useState(false);
  const [cameraRetryTick, setCameraRetryTick] = useState(0);
  const pinchStartRef = useRef<{ dist: number; zoom: number } | null>(null);
  const countdownTimerRef = useRef<number | null>(null);

  // Barcode scan mode
  const [scanMode, setScanMode] = useState(false);
  const [lookingUpBarcode, setLookingUpBarcode] = useState(false);
  const [manualCodeInput, setManualCodeInput] = useState('');
  const [lookupBanner, setLookupBanner] = useState<{
    type: 'busy' | 'existing' | 'not_found';
    text: string;
  } | null>(null);

  // Current item + batch queue
  const [draft, setDraft] = useState<DraftCaptureItem>(() => createEmptyDraft(defaultCat));
  const [queuedItems, setQueuedItems] = useState<DraftCaptureItem[]>([]);
  const [showDetailsDrawer, setShowDetailsDrawer] = useState(false);
  const [publishDirect, setPublishDirect] = useState(false);

  // Recent rack locations for 1-tap selection
  const [recentRacks, setRecentRacks] = useState<string[]>(() => {
    if (typeof window === 'undefined') return [];
    try {
      const saved = localStorage.getItem(RECENT_RACKS_KEY);
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });

  // Saving & Result states
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedProducts, setSavedProducts] = useState<Product[]>([]);
  const [shareProduct, setShareProduct] = useState<Product | null>(null);
  const [copiedAll, setCopiedAll] = useState(false);

  const stopCamera = useCallback(() => {
    if (countdownTimerRef.current !== null) {
      window.clearInterval(countdownTimerRef.current);
      countdownTimerRef.current = null;
    }
    if (scanTimerRef.current !== null) {
      window.clearInterval(scanTimerRef.current);
      scanTimerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => {
        try {
          t.stop();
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

  // Open rear camera immediately when studio opens (and stop when showing results)
  useEffect(() => {
    if (savedProducts.length > 0) {
      stopCamera();
      return;
    }

    let cancelled = false;

    async function initCamera() {
      stopCamera();
      setCameraStarting(true);
      setCameraError(null);
      setTorchOn(false);
      setTorchSupported(false);

      if (
        typeof navigator === 'undefined' ||
        !navigator.mediaDevices ||
        !navigator.mediaDevices.getUserMedia
      ) {
        setCameraError(
          'Live camera is unavailable in this browser. Open over HTTPS or tap the Gallery icon below to upload photos directly.'
        );
        setCameraStarting(false);
        return;
      }

      try {
        let stream: MediaStream;
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: {
              facingMode: { ideal: facingMode },
              width: { ideal: 1920 },
              height: { ideal: 1080 },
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

        const videoTrack = stream.getVideoTracks()[0];
        if (videoTrack && typeof videoTrack.getCapabilities === 'function') {
          const caps = videoTrack.getCapabilities() as MediaTrackCapabilities & {
            torch?: boolean;
          };
          if (caps?.torch) setTorchSupported(true);
        }
        const zoomRange = getHardwareZoomRange(videoTrack);
        setHardwareZoomSupported(zoomRange.supported);
        setMaxZoom(zoomRange.supported ? Math.min(4, Math.max(3, Math.floor(zoomRange.max))) : 3);
        setZoom(1);

        const videoEl = videoRef.current;
        if (videoEl) {
          videoEl.srcObject = stream;
          videoEl.setAttribute('playsinline', 'true');
          await videoEl.play();
        }
        if (!cancelled) setCameraStarting(false);
      } catch (err: unknown) {
        if (cancelled) return;
        const errName = err instanceof Error ? err.name : '';
        if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError') {
          setCameraError(
            'Camera permission denied. Allow camera access in browser settings and tap Retry (or use Gallery below).'
          );
        } else if (errName === 'NotFoundError') {
          setCameraError(
            'No camera detected on this device. Use the Gallery button below to pick & upload photos directly.'
          );
        } else {
          setCameraError(
            err instanceof Error
              ? err.message
              : 'Could not start camera. You can still upload photos via Gallery.'
          );
        }
        setCameraStarting(false);
      }
    }

    initCamera();

    return () => {
      cancelled = true;
      stopCamera();
    };
  }, [facingMode, cameraRetryTick, savedProducts.length, stopCamera]);

  // Lookup scanned barcode against existing Products + Busy BarcodeMaster
  const lookupBarcode = useCallback(async (rawCode: string) => {
    const code = rawCode.trim();
    if (!code) return;

    setLookingUpBarcode(true);
    setLookupBanner(null);
    setScanMode(false);
    setManualCodeInput(code);

    try {
      const headers = await getAuthHeaders();
      const res = await fetch(
        `/api/db/barcode-master?code=${encodeURIComponent(code)}`,
        { credentials: 'same-origin', headers }
      );
      const json = await res.json().catch(() => ({}));

      if (res.ok && json.success) {
        if (json.existingProduct) {
          const ex = json.existingProduct as Product;
          setDraft((prev) => ({
            ...prev,
            barcode: code,
            nameEn: ex.nameEn || prev.nameEn,
            price: ex.price ? String(ex.price) : prev.price,
            category: ex.category || prev.category,
            brand: ex.brand || prev.brand,
            design: ex.design || prev.design,
            unit: ex.unit || prev.unit,
            location: ex.location || prev.location,
            descEn: ex.descEn || prev.descEn,
            existingProduct: ex,
            appendToExisting: true,
            matchedFromBusy: false,
          }));
          setLookupBanner({
            type: 'existing',
            text: `Already in Catalog: ${ex.nameEn} (${code}) — new photos will be added as designs, or tap Share now.`,
          });
          return;
        }

        if (json.masterItem) {
          const m = json.masterItem;
          setDraft((prev) => ({
            ...prev,
            barcode: m.barcode || code,
            nameEn: m.nameEn || prev.nameEn,
            price: m.price ? String(m.price) : (m.mainRate ? String(m.mainRate) : prev.price),
            category: m.category || prev.category,
            brand: m.brand || prev.brand,
            design: m.design || prev.design,
            unit: m.unit || prev.unit,
            location: m.location || prev.location,
            descEn: m.descEn || prev.descEn,
            matchedFromBusy: true,
            existingProduct: null,
            appendToExisting: false,
          }));
          setLookupBanner({
            type: 'busy',
            text: `Auto-filled from Busy: ${m.nameEn} • ₹${m.price || m.mainRate || 0} • ${m.category}`,
          });
          return;
        }
      }

      // Not found in either table — still attach barcode so user can keep shooting!
      setDraft((prev) => ({
        ...prev,
        barcode: code,
        matchedFromBusy: false,
        existingProduct: null,
        appendToExisting: false,
      }));
      setLookupBanner({
        type: 'not_found',
        text: `Barcode ${code} attached (not in Busy master yet — click photos & Admin can complete details).`,
      });
    } catch {
      setDraft((prev) => ({ ...prev, barcode: code }));
      setLookupBanner({
        type: 'not_found',
        text: `Barcode ${code} attached (offline lookup skipped).`,
      });
    } finally {
      setLookingUpBarcode(false);
    }
  }, []);

  // Inline Barcode Scanning Loop on the SAME live <video> stream (zero stream conflict!)
  useEffect(() => {
    if (!scanMode || cameraStarting || cameraError || savedProducts.length > 0) {
      if (scanTimerRef.current !== null) {
        window.clearInterval(scanTimerRef.current);
        scanTimerRef.current = null;
      }
      return;
    }

    let cancelled = false;
    let busy = false;

    async function startInlineBarcodeLoop() {
      const DetectorCtor = (
        window as unknown as { BarcodeDetector?: NativeBarcodeDetectorConstructor }
      ).BarcodeDetector;

      let useNative = false;
      if (DetectorCtor) {
        try {
          const supported = DetectorCtor.getSupportedFormats
            ? await DetectorCtor.getSupportedFormats()
            : SCAN_FORMATS;
          if (supported.includes('code_128')) useNative = true;
        } catch {
          useNative = false;
        }
      }

      if (cancelled) return;

      if (useNative && DetectorCtor) {
        const detector = new DetectorCtor({ formats: SCAN_FORMATS });
        scanTimerRef.current = window.setInterval(async () => {
          if (cancelled || busy || !videoRef.current || videoRef.current.readyState < 2) return;
          busy = true;
          try {
            const found = await detector.detect(videoRef.current);
            if (found && found.length > 0 && found[0].rawValue) {
              playBeep();
              navigator.vibrate?.([25, 35, 25]);
              lookupBarcode(found[0].rawValue);
            }
          } catch {
            // ignore transient frame error
          } finally {
            busy = false;
          }
        }, 200);
        return;
      }

      // Universal fallback for iOS Safari / Firefox: snapshot canvas -> ZXing decodeFromCanvas
      try {
        const [{ BrowserMultiFormatReader }, { BarcodeFormat, DecodeHintType }] =
          await Promise.all([import('@zxing/browser'), import('@zxing/library')]);
        if (cancelled) return;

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

        const reader = new BrowserMultiFormatReader(hints);
        const snapCanvas = document.createElement('canvas');

        scanTimerRef.current = window.setInterval(() => {
          if (cancelled || busy || !videoRef.current || videoRef.current.readyState < 2) return;
          busy = true;
          try {
            const v = videoRef.current;
            const w = Math.min(v.videoWidth || 640, 960);
            const h = Math.round(((v.videoHeight || 480) * w) / (v.videoWidth || 640));
            snapCanvas.width = w;
            snapCanvas.height = h;
            const ctx = snapCanvas.getContext('2d');
            if (ctx) {
              ctx.drawImage(v, 0, 0, w, h);
              const res = reader.decodeFromCanvas(snapCanvas);
              if (res && res.getText()) {
                playBeep();
                navigator.vibrate?.([25, 35, 25]);
                lookupBarcode(res.getText());
              }
            }
          } catch {
            // NotFoundException on frames without a barcode is normal
          } finally {
            busy = false;
          }
        }, 260);
      } catch (err) {
        console.warn('ZXing fallback failed to initialize:', err);
      }
    }

    startInlineBarcodeLoop();

    return () => {
      cancelled = true;
      if (scanTimerRef.current !== null) {
        window.clearInterval(scanTimerRef.current);
        scanTimerRef.current = null;
      }
    };
  }, [scanMode, cameraStarting, cameraError, savedProducts.length, lookupBarcode]);

  // Kick off background Direct Upload for a captured Blob
  const enqueueBackgroundUpload = useCallback(
    (photoId: string, blob: Blob, filename: string, targetDraftId: string) => {
      const uploadPromise = uploadProductImageDirect(blob, filename)
        .then((res) => {
          const updatePhotos = (list: CapturedPhoto[]) =>
            list.map((p) =>
              p.id === photoId
                ? { ...p, status: 'done' as const, remoteUrl: res.url, provider: res.provider }
                : p
            );

          setDraft((prev) =>
            prev.localId === targetDraftId
              ? { ...prev, photos: updatePhotos(prev.photos) }
              : prev
          );
          setQueuedItems((prev) =>
            prev.map((item) =>
              item.localId === targetDraftId
                ? { ...item, photos: updatePhotos(item.photos) }
                : item
            )
          );
          return res.url;
        })
        .catch((err) => {
          const errMsg = err instanceof Error ? err.message : 'Upload failed';
          const markErr = (list: CapturedPhoto[]) =>
            list.map((p) =>
              p.id === photoId ? { ...p, status: 'error' as const, errorMsg: errMsg } : p
            );
          setDraft((prev) =>
            prev.localId === targetDraftId
              ? { ...prev, photos: markErr(prev.photos) }
              : prev
          );
          setQueuedItems((prev) =>
            prev.map((item) =>
              item.localId === targetDraftId
                ? { ...item, photos: markErr(item.photos) }
                : item
            )
          );
          throw err;
        });

      uploadPromisesRef.current.set(photoId, uploadPromise);
    },
    []
  );

  // Capture crisp HD photo directly from live camera (hardware zoom -> ImageCapture, digital zoom -> center-cropped canvas)
  const executeImmediateCapture = async () => {
    const videoEl = videoRef.current;
    if (!videoEl || cameraStarting || cameraError) return;

    setShutterFlash(true);
    navigator.vibrate?.(15);
    setTimeout(() => setShutterFlash(false), 140);

    try {
      let capturedBlob: Blob | null = null;
      const track = streamRef.current?.getVideoTracks()[0];
      const useDigitalZoomCrop = !hardwareZoomSupported && zoom > 1;
      const ImageCaptureCtor = (
        window as unknown as {
          ImageCapture?: new (t: MediaStreamTrack) => { takePhoto: () => Promise<Blob> };
        }
      ).ImageCapture;

      // Use native takePhoto() when hardware zoom is active or at 1x (full autofocus + HDR!)
      if (!useDigitalZoomCrop && track && ImageCaptureCtor) {
        try {
          const ic = new ImageCaptureCtor(track);
          capturedBlob = await ic.takePhoto();
        } catch {
          capturedBlob = null;
        }
      }

      if (!capturedBlob) {
        const vw = videoEl.videoWidth || 1280;
        const vh = videoEl.videoHeight || 720;
        const { sx, sy, sw, sh } = useDigitalZoomCrop
          ? computeZoomCropRect(vw, vh, zoom)
          : { sx: 0, sy: 0, sw: vw, sh: vh };
        const canvas = document.createElement('canvas');
        canvas.width = sw;
        canvas.height = sh;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.drawImage(videoEl, sx, sy, sw, sh, 0, 0, sw, sh);
        capturedBlob = await new Promise<Blob | null>((resolve) =>
          canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.92)
        );
      }

      if (!capturedBlob) return;

      const photoId = `qc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const previewUrl = URL.createObjectURL(capturedBlob);
      const newPhoto: CapturedPhoto = {
        id: photoId,
        previewUrl,
        status: 'uploading',
        blob: capturedBlob,
      };

      const targetDraftId = draft.localId;
      setDraft((prev) => ({
        ...prev,
        photos: [...prev.photos, newPhoto],
      }));

      const filename = `${draft.barcode || draft.nameEn || 'saree'}_${draft.photos.length + 1}.webp`;
      enqueueBackgroundUpload(photoId, capturedBlob, filename, targetDraftId);

      if (autoCropEnabled) {
        setCroppingPhotoId(photoId);
      }
    } catch (err) {
      console.error('Camera capture error:', err);
    }
  };

  // Shutter click handler: immediate or 2-second self-timer countdown
  const handleCapturePhoto = () => {
    if (cameraStarting || cameraError || saving) return;
    if (timerCountdown !== null) return;

    if (!timerEnabled) {
      executeImmediateCapture();
      return;
    }

    let remaining = 2;
    setTimerCountdown(remaining);
    playBeep();
    countdownTimerRef.current = window.setInterval(() => {
      remaining -= 1;
      if (remaining <= 0) {
        if (countdownTimerRef.current !== null) {
          window.clearInterval(countdownTimerRef.current);
          countdownTimerRef.current = null;
        }
        setTimerCountdown(null);
        executeImmediateCapture();
      } else {
        setTimerCountdown(remaining);
        playBeep();
      }
    }, 1000);
  };

  const handleChangeZoom = async (target: number) => {
    const next = clampZoom(target, 1, maxZoom);
    setZoom(next);
    const track = streamRef.current?.getVideoTracks()[0];
    if (hardwareZoomSupported && track) {
      await applyHardwareZoom(track, next);
    }
  };

  const handleViewfinderTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length === 2) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      pinchStartRef.current = { dist: Math.hypot(dx, dy), zoom };
    }
  };

  const handleViewfinderTouchMove = (e: React.TouchEvent) => {
    if (e.touches.length === 2 && pinchStartRef.current && pinchStartRef.current.dist > 0) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      const ratio = Math.hypot(dx, dy) / pinchStartRef.current.dist;
      handleChangeZoom(pinchStartRef.current.zoom * ratio);
    }
  };

  const handleViewfinderTouchEnd = () => {
    pinchStartRef.current = null;
  };

  const handleTapToFocus = async (e: React.MouseEvent<HTMLDivElement>) => {
    if (cameraStarting || cameraError) return;
    const rect = e.currentTarget.getBoundingClientRect();
    setFocusRing({ x: e.clientX - rect.left, y: e.clientY - rect.top });
    setTimeout(() => setFocusRing(null), 650);

    const track = streamRef.current?.getVideoTracks()[0];
    if (track && typeof track.applyConstraints === 'function') {
      try {
        await track.applyConstraints({
          advanced: [{ focusMode: 'continuous' } as MediaTrackConstraintSet],
        });
      } catch {
        // ignore if unsupported
      }
    }
  };

  // Apply edited crop/rotate/enhance/watermark blob and re-upload in background
  const handleApplyPhotoCrop = (croppedBlob: Blob, newPreviewUrl: string) => {
    if (!croppingPhotoId) return;
    const targetPhotoId = croppingPhotoId;
    const targetDraftId = draft.localId;

    setDraft((prev) => ({
      ...prev,
      photos: prev.photos.map((p) =>
        p.id === targetPhotoId
          ? {
              ...p,
              blob: croppedBlob,
              previewUrl: newPreviewUrl,
              remoteUrl: undefined,
              status: 'uploading',
              errorMsg: undefined,
            }
          : p
      ),
    }));

    setCroppingPhotoId(null);
    const filename = `${draft.barcode || draft.nameEn || 'saree'}_cropped.webp`;
    enqueueBackgroundUpload(targetPhotoId, croppedBlob, filename, targetDraftId);
  };

  // Gallery multi-photo direct upload fallback
  const handleGalleryFiles = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;
    const targetDraftId = draft.localId;

    const added: CapturedPhoto[] = files.map((file, idx) => {
      const photoId = `gal_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 5)}`;
      return {
        id: photoId,
        previewUrl: URL.createObjectURL(file),
        status: 'uploading',
        blob: file,
      };
    });

    setDraft((prev) => ({
      ...prev,
      photos: [...prev.photos, ...added],
    }));

    added.forEach((p, idx) => {
      enqueueBackgroundUpload(
        p.id,
        p.blob,
        files[idx]?.name || `gallery_${idx + 1}.webp`,
        targetDraftId
      );
    });

    e.target.value = '';
  };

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
      // ignore
    }
  };

  const rememberRack = (rack: string) => {
    const trimmed = rack.trim();
    if (!trimmed) return;
    setRecentRacks((prev) => {
      const next = [trimmed, ...prev.filter((r) => r.toLowerCase() !== trimmed.toLowerCase())].slice(0, 6);
      try {
        localStorage.setItem(RECENT_RACKS_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  const handleSetCover = (idx: number) => {
    if (idx <= 0) return;
    setDraft((prev) => {
      const next = [...prev.photos];
      const [chosen] = next.splice(idx, 1);
      next.unshift(chosen);
      return { ...prev, photos: next };
    });
  };

  const handleRemovePhoto = (photoId: string) => {
    setDraft((prev) => ({
      ...prev,
      photos: prev.photos.filter((p) => p.id !== photoId),
    }));
  };

  // Queue current item and immediately start shooting the next saree!
  const handleQueueNextItem = () => {
    if (draft.photos.length === 0) {
      setSaveError('Click at least 1 photo before moving to the next item.');
      return;
    }
    setSaveError(null);
    if (draft.location.trim()) rememberRack(draft.location);
    setQueuedItems((prev) => [...prev, draft]);
    setDraft(createEmptyDraft(defaultCat));
    setManualCodeInput('');
    setLookupBanner(null);
    setShowDetailsDrawer(false);
  };

  // Commit all captured items (current draft + queued batch) to Portal + generate Instant Temp Links
  const handleSaveAndGetLinks = async () => {
    const allItems: DraftCaptureItem[] = [
      ...queuedItems,
      ...(draft.photos.length > 0 ? [draft] : []),
    ];

    if (allItems.length === 0) {
      setSaveError('Please click at least 1 photo first.');
      return;
    }

    setSaving(true);
    setSaveError(null);

    try {
      const authHeaders = await getAuthHeaders();
      const createdOrUpdated: Product[] = [];

      for (const item of allItems) {
        if (item.location.trim()) rememberRack(item.location);

        // Wait for any in-flight background uploads for this item
        const uploadedUrls: string[] = [];
        for (const photo of item.photos) {
          if (photo.remoteUrl) {
            uploadedUrls.push(photo.remoteUrl);
            continue;
          }
          const inflight = uploadPromisesRef.current.get(photo.id);
          if (inflight) {
            const url = await inflight;
            uploadedUrls.push(url);
          } else {
            const res = await uploadProductImageDirect(photo.blob, `${item.barcode || 'saree'}.webp`);
            uploadedUrls.push(res.url);
          }
        }

        if (uploadedUrls.length === 0) continue;

        const now = new Date().toISOString();
        const images = uploadedUrls.map((url, idx) => ({
          url,
          label: `Image ${idx + 1}`,
        }));

        // Case 1: Appending new design photos to an existing catalog product
        if (item.existingProduct?.id && item.appendToExisting) {
          const res = await fetch('/api/db/products', {
            method: 'POST',
            credentials: 'same-origin',
            headers: authHeaders,
            body: JSON.stringify({
              action: 'appendImages',
              productId: item.existingProduct.id,
              newImages: images,
              location: item.location.trim() || undefined,
              performer: {
                uid: performer.uid,
                name: performer.name,
                email: performer.email,
                role: performer.role || 'salesman',
              },
            }),
          });
          const json = await res.json().catch(() => ({}));
          if (!res.ok || !json.success || !json.product) {
            throw new Error(json.error || 'Failed to append photos to existing product.');
          }
          createdOrUpdated.push(json.product as Product);
          continue;
        }

        // Case 2: New product (enters pending_review for 2-way approval + generates 7-day tempShareToken)
        const fallbackTitle = item.barcode
          ? `Saree ${item.barcode}`
          : `Quick Shoot ${new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}`;
        const finalName = item.nameEn.trim() || fallbackTitle;
        const parsedPrice = parseFloat(item.price) || 0;

        const variants = images.map((_, idx) => ({
          id: `v_qc_${Date.now()}_${idx}`,
          name: `Model ${idx + 1}`,
          imageIndex: idx,
          location: item.location.trim() || '',
          designNo: item.design.trim()
            ? images.length > 1
              ? `${item.design.trim()}-${idx + 1}`
              : item.design.trim()
            : `Model ${idx + 1}`,
          inStock: true,
        }));

        const approvalStatus = isSuperAdmin && publishDirect ? 'approved' : 'pending_review';
        const auditRef = {
          uid: performer.uid,
          name: performer.name,
          email: performer.email,
          role: performer.role || 'salesman',
          at: now,
        };

        const res = await fetch('/api/db/products', {
          method: 'POST',
          credentials: 'same-origin',
          headers: authHeaders,
          body: JSON.stringify({
            action: 'create',
            generateTempShare: true,
            product: {
              nameEn: finalName,
              nameHi: '',
              descEn: item.descEn.trim(),
              descHi: '',
              price: parsedPrice,
              unit: item.unit.trim() || 'Pcs',
              imageUrl: images[0].url,
              images,
              variants,
              category: item.category.trim() || defaultCat,
              code: item.barcode.trim() || null,
              design: item.design.trim() || null,
              location: item.location.trim() || null,
              brand: item.brand.trim() || null,
              inStock: true,
              approvalStatus,
              createdBy: auditRef,
              lastModifiedBy: auditRef,
              approvalHistory: [
                {
                  action: approvalStatus === 'approved' ? 'DIRECT_PUBLISHED' : 'SUBMITTED',
                  userUid: performer.uid,
                  userName: performer.name,
                  userEmail: performer.email,
                  timestamp: now,
                  note: item.matchedFromBusy
                    ? 'Quick Shoot capture (auto-filled from Busy Barcode Master)'
                    : 'Quick Shoot in-app camera capture',
                },
              ],
            },
          }),
        });

        const json = await res.json().catch(() => ({}));
        if (!res.ok || !json.success || !json.product) {
          throw new Error(json.error || `Failed to save "${finalName}".`);
        }
        createdOrUpdated.push(json.product as Product);
      }

      setSavedProducts(createdOrUpdated);
      setQueuedItems([]);
      setDraft(createEmptyDraft(defaultCat));
      onProductsSaved?.();

      // If single item captured, open ShareProductModal immediately for 1-tap WhatsApp Vyapari sharing!
      if (createdOrUpdated.length === 1) {
        setShareProduct(createdOrUpdated[0]);
      }
    } catch (err: unknown) {
      setSaveError(err instanceof Error ? err.message : 'Failed to save captured items.');
    } finally {
      setSaving(false);
    }
  };

  const handleCopyAllSaved = async () => {
    if (savedProducts.length === 0) return;
    const text = savedProducts
      .map((p) => buildProductShareMessage(p, { priceRangePct }))
      .join('\n\n──────────────────\n\n');
    try {
      await navigator.clipboard.writeText(text);
      setCopiedAll(true);
      setTimeout(() => setCopiedAll(false), 2500);
    } catch {
      // ignore
    }
  };

  const uploadingCount = draft.photos.filter((p) => p.status === 'uploading').length;
  const totalItemsReady = queuedItems.length + (draft.photos.length > 0 ? 1 : 0);
  const photoBeingCropped = draft.photos.find((p) => p.id === croppingPhotoId) || null;
  const zoomPresets = [1, 2, 3].filter((z) => z <= Math.max(3, maxZoom));

  return (
    <div className="fixed inset-0 z-[92] bg-black flex flex-col text-white select-none">
      {/* ── Top Control Bar ── */}
      <div className="px-4 py-3 bg-black/80 backdrop-blur-md border-b border-white/10 flex items-center justify-between gap-2 z-20 flex-shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-xl bg-gradient-to-tr from-[#5d51e8] to-purple-600 flex items-center justify-center flex-shrink-0">
            <Camera className="w-4 h-4 text-white" />
          </div>
          <div className="text-left min-w-0">
            <h3 className="text-xs sm:text-sm font-black leading-tight truncate">
              Quick Shoot Studio
            </h3>
            <p className="text-[10px] font-bold text-white/55 truncate">
              {savedProducts.length > 0
                ? `${savedProducts.length} item(s) uploaded & ready to share`
                : queuedItems.length > 0
                  ? `${queuedItems.length} queued • Shooting item #${queuedItems.length + 1}`
                  : 'Scan barcode (optional) & click photos'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1 sm:gap-1.5 flex-shrink-0">
          {savedProducts.length === 0 && !cameraError && (
            <>
              <button
                type="button"
                onClick={() => setShowGrid((prev) => !prev)}
                className={`w-8 h-8 sm:w-9 sm:h-9 rounded-full flex items-center justify-center border transition-all cursor-pointer ${
                  showGrid
                    ? 'bg-[#5d51e8] text-white border-[#8176ff]'
                    : 'bg-white/10 text-white border-white/15 hover:bg-white/20'
                }`}
                title="Toggle 3×3 Grid"
              >
                <Grid3x3 className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setTimerEnabled((prev) => !prev)}
                className={`h-8 sm:h-9 px-2 rounded-full flex items-center justify-center gap-0.5 border text-[10px] font-black transition-all cursor-pointer ${
                  timerEnabled
                    ? 'bg-amber-400 text-slate-950 border-amber-300'
                    : 'bg-white/10 text-white border-white/15 hover:bg-white/20'
                }`}
                title="2-Second Self-Timer (Steady Shot)"
              >
                <Timer className="w-3.5 h-3.5" />
                <span>2s</span>
              </button>
              <button
                type="button"
                onClick={() => setAutoCropEnabled((prev) => !prev)}
                className={`w-8 h-8 sm:w-9 sm:h-9 rounded-full flex items-center justify-center border transition-all cursor-pointer ${
                  autoCropEnabled
                    ? 'bg-emerald-500 text-white border-emerald-400'
                    : 'bg-white/10 text-white border-white/15 hover:bg-white/20'
                }`}
                title={autoCropEnabled ? 'Auto-Crop After Click: ON' : 'Auto-Crop After Click: OFF'}
              >
                <Crop className="w-4 h-4" />
              </button>
            </>
          )}
          {savedProducts.length === 0 && torchSupported && !cameraError && (
            <button
              type="button"
              onClick={handleToggleTorch}
              className={`w-8 h-8 sm:w-9 sm:h-9 rounded-full flex items-center justify-center border transition-all cursor-pointer ${
                torchOn
                  ? 'bg-amber-400 text-slate-950 border-amber-300'
                  : 'bg-white/10 text-white border-white/15'
              }`}
              title="Toggle Flashlight"
            >
              {torchOn ? <FlashlightOff className="w-4 h-4" /> : <Flashlight className="w-4 h-4" />}
            </button>
          )}
          {savedProducts.length === 0 && !cameraError && (
            <button
              type="button"
              onClick={() =>
                setFacingMode((prev) => (prev === 'environment' ? 'user' : 'environment'))
              }
              className="w-8 h-8 sm:w-9 sm:h-9 rounded-full bg-white/10 hover:bg-white/20 text-white border border-white/15 flex items-center justify-center cursor-pointer"
              title="Flip Camera"
            >
              <SwitchCamera className="w-4 h-4" />
            </button>
          )}
          <button
            type="button"
            disabled={saving}
            onClick={() => {
              stopCamera();
              onClose();
            }}
            className="w-8 h-8 sm:w-9 sm:h-9 rounded-full bg-white/10 hover:bg-white/20 text-white border border-white/15 flex items-center justify-center cursor-pointer disabled:opacity-50"
            title="Close Quick Shoot"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* ── RESULT SCREEN (After Saving) ── */}
      {savedProducts.length > 0 ? (
        <div className="flex-1 overflow-y-auto p-5 bg-zinc-950 flex flex-col items-center">
          <div className="w-full max-w-lg space-y-5">
            <div className="p-5 rounded-3xl bg-emerald-950/40 border border-emerald-500/30 text-center space-y-2">
              <div className="w-12 h-12 rounded-2xl bg-emerald-500 text-white flex items-center justify-center mx-auto shadow-lg shadow-emerald-500/25">
                <Check className="w-6 h-6 stroke-[3]" />
              </div>
              <h4 className="text-lg font-black text-white">
                {savedProducts.length} Item{savedProducts.length > 1 ? 's' : ''} Uploaded!
              </h4>
              <p className="text-xs font-semibold text-emerald-200/80 leading-relaxed">
                Sent to Admin Approval Queue &amp; instant temporary Vyapari share link(s) are ready right now.
              </p>
            </div>

            {savedProducts.length > 1 && (
              <button
                type="button"
                onClick={handleCopyAllSaved}
                className="w-full py-3 px-4 rounded-2xl bg-[#25D366] hover:bg-[#1fbd5b] text-white text-xs font-black flex items-center justify-center gap-2 shadow-lg cursor-pointer"
              >
                {copiedAll ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                <span>{copiedAll ? 'All Links & Details Copied!' : `Copy All ${savedProducts.length} Links & Details`}</span>
              </button>
            )}

            <div className="space-y-2.5">
              {savedProducts.map((prod) => (
                <div
                  key={prod.id}
                  className="p-3 rounded-2xl bg-zinc-900 border border-white/10 flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    {prod.imageUrl && (
                      <img
                        src={prod.imageUrl}
                        alt={prod.nameEn}
                        className="w-12 h-12 rounded-xl object-cover flex-shrink-0 border border-white/10"
                      />
                    )}
                    <div className="text-left min-w-0">
                      <p className="text-xs font-black text-white truncate">{prod.nameEn}</p>
                      <p className="text-[10px] font-bold text-white/50 truncate">
                        {prod.code ? `Code: ${prod.code} • ` : ''}
                        {prod.category} • {prod.images?.length || 1} photo(s)
                      </p>
                      <span className="inline-block mt-0.5 text-[9px] font-black uppercase px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300">
                        {prod.approvalStatus === 'approved' ? 'Live in Catalog' : 'Pending Approval • Temp Link Active'}
                      </span>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => setShareProduct(prod)}
                    className="px-3.5 py-2 rounded-xl bg-[#25D366] hover:bg-[#1fbd5b] text-white text-xs font-black flex items-center gap-1.5 cursor-pointer flex-shrink-0"
                  >
                    <Share2 className="w-3.5 h-3.5" />
                    <span>Share</span>
                  </button>
                </div>
              ))}
            </div>

            <div className="flex items-center gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => {
                  setSavedProducts([]);
                  setDraft(createEmptyDraft(defaultCat));
                  setLookupBanner(null);
                  setManualCodeInput('');
                }}
                className="flex-1 py-3 rounded-2xl bg-[#5d51e8] hover:bg-[#4b3fd3] text-white text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Camera className="w-4 h-4" />
                <span>Shoot More</span>
              </button>
              <button
                type="button"
                onClick={onClose}
                className="flex-1 py-3 rounded-2xl bg-white/10 hover:bg-white/15 text-white text-xs font-black cursor-pointer"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      ) : (
        <>
          {/* ── LIVE CAMERA VIEWFINDER ── */}
          <div
            onTouchStart={handleViewfinderTouchStart}
            onTouchMove={handleViewfinderTouchMove}
            onTouchEnd={handleViewfinderTouchEnd}
            onClick={handleTapToFocus}
            style={{ touchAction: 'none' }}
            className="relative flex-1 bg-black overflow-hidden flex items-center justify-center min-h-[260px]"
          >
            <video
              ref={videoRef}
              muted
              playsInline
              autoPlay
              style={
                !hardwareZoomSupported && zoom > 1
                  ? {
                      transform: `scale(${zoom})`,
                      transformOrigin: 'center center',
                      transition: 'transform 120ms ease-out',
                    }
                  : undefined
              }
              className={`w-full h-full object-cover ${cameraError ? 'hidden' : 'block'}`}
            />

            {/* 3×3 Rule-of-Thirds Grid Overlay */}
            {showGrid && !cameraError && !cameraStarting && (
              <div className="absolute inset-0 pointer-events-none z-10">
                <div className="absolute top-0 bottom-0 left-1/3 w-px bg-white/25" />
                <div className="absolute top-0 bottom-0 left-2/3 w-px bg-white/25" />
                <div className="absolute left-0 right-0 top-1/3 h-px bg-white/25" />
                <div className="absolute left-0 right-0 top-2/3 h-px bg-white/25" />
              </div>
            )}

            {/* Tap-to-Focus Visual Ring */}
            {focusRing && (
              <div
                style={{ left: focusRing.x - 28, top: focusRing.y - 28 }}
                className="absolute w-14 h-14 rounded-full border-2 border-emerald-400 shadow-[0_0_12px_rgba(52,211,153,0.75)] pointer-events-none z-20 animate-ping"
              />
            )}

            {/* 2-Second Self-Timer Countdown Overlay */}
            {timerCountdown !== null && (
              <div className="absolute inset-0 bg-black/35 flex items-center justify-center pointer-events-none z-30">
                <div className="w-24 h-24 rounded-full bg-black/75 border-4 border-amber-400 flex items-center justify-center shadow-2xl">
                  <span className="text-5xl font-black text-amber-300 tabular-nums">
                    {timerCountdown}
                  </span>
                </div>
              </div>
            )}

            {/* Shutter Flash Feedback */}
            {shutterFlash && (
              <div className="absolute inset-0 bg-white/75 pointer-events-none z-30" />
            )}

            {/* Loading Camera */}
            {cameraStarting && !cameraError && (
              <div className="absolute inset-0 bg-black/80 flex flex-col items-center justify-center gap-2 z-10">
                <Loader2 className="w-8 h-8 animate-spin text-[#8176ff]" />
                <p className="text-xs font-bold text-white/75">Starting camera...</p>
              </div>
            )}

            {/* Camera Error State */}
            {cameraError && (
              <div className="p-6 text-center space-y-3 max-w-xs z-10">
                <AlertCircle className="w-10 h-10 text-rose-400 mx-auto" />
                <p className="text-xs font-bold text-white/80 leading-relaxed">{cameraError}</p>
                <button
                  type="button"
                  onClick={() => setCameraRetryTick((n) => n + 1)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#5d51e8] text-white text-xs font-black cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Retry Camera</span>
                </button>
              </div>
            )}

            {/* Top Floating Barcode Bar over Viewfinder */}
            <div
              onClick={(e) => e.stopPropagation()}
              className="absolute top-3 left-3 right-3 z-20 space-y-2"
            >
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={Boolean(cameraError) || cameraStarting}
                  onClick={() => setScanMode((prev) => !prev)}
                  className={`px-3 py-2 rounded-2xl text-xs font-black flex items-center gap-1.5 backdrop-blur-xl border shadow-lg transition-all cursor-pointer flex-shrink-0 ${
                    scanMode
                      ? 'bg-emerald-500 text-white border-emerald-400 animate-pulse'
                      : 'bg-black/70 text-white border-white/20 hover:bg-black/85'
                  }`}
                >
                  <ScanLine className="w-4 h-4" />
                  <span>{scanMode ? 'Scanning...' : 'Scan Barcode'}</span>
                </button>

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (manualCodeInput.trim()) lookupBarcode(manualCodeInput);
                  }}
                  className="flex-1 flex items-center bg-black/70 backdrop-blur-xl border border-white/20 rounded-2xl px-3 py-1.5 shadow-lg"
                >
                  <input
                    type="text"
                    value={manualCodeInput}
                    onChange={(e) => setManualCodeInput(e.target.value)}
                    placeholder="Or type barcode (optional)..."
                    className="w-full bg-transparent text-white text-xs font-bold placeholder-white/45 outline-none"
                  />
                  {lookingUpBarcode ? (
                    <Loader2 className="w-4 h-4 animate-spin text-indigo-300 flex-shrink-0" />
                  ) : manualCodeInput.trim() ? (
                    <button
                      type="submit"
                      className="text-[10px] font-black uppercase px-2 py-1 rounded-lg bg-[#5d51e8] text-white cursor-pointer flex-shrink-0"
                    >
                      Fetch
                    </button>
                  ) : null}
                </form>
              </div>

              {/* Busy Auto-Fill / Existing Product Banner */}
              {lookupBanner && (
                <div
                  className={`px-3 py-2 rounded-2xl backdrop-blur-xl border text-[11px] font-bold flex items-center justify-between gap-2 shadow-lg ${
                    lookupBanner.type === 'busy'
                      ? 'bg-emerald-950/85 border-emerald-400/50 text-emerald-200'
                      : lookupBanner.type === 'existing'
                        ? 'bg-amber-950/85 border-amber-400/50 text-amber-200'
                        : 'bg-zinc-900/85 border-white/20 text-white/85'
                  }`}
                >
                  <div className="flex items-center gap-1.5 min-w-0">
                    <Sparkles className="w-3.5 h-3.5 flex-shrink-0" />
                    <span className="truncate">{lookupBanner.text}</span>
                  </div>
                  {draft.existingProduct && (
                    <button
                      type="button"
                      onClick={() => setShareProduct(draft.existingProduct)}
                      className="px-2.5 py-1 rounded-lg bg-[#25D366] text-white text-[10px] font-black flex-shrink-0 cursor-pointer"
                    >
                      Share Link
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Barcode Alignment Frame (when scanMode is active) */}
            {scanMode && !cameraError && !cameraStarting && (
              <div className="absolute inset-0 pointer-events-none flex items-center justify-center p-6 z-10">
                <div className="relative w-full max-w-[280px] h-28 rounded-2xl border-2 border-emerald-400 shadow-[0_0_0_9999px_rgba(0,0,0,0.45)]">
                  <div className="absolute left-2 right-2 top-1/2 -translate-y-1/2 h-0.5 bg-emerald-400 shadow-[0_0_12px_rgba(52,211,153,0.95)] animate-pulse" />
                </div>
              </div>
            )}

            {/* Floating 1x / 2x / 3x Zoom Controls */}
            {!cameraError && !cameraStarting && (
              <div
                onClick={(e) => e.stopPropagation()}
                className="absolute bottom-3 left-1/2 -translate-x-1/2 z-20 flex items-center gap-1 bg-black/65 backdrop-blur-xl border border-white/15 rounded-full p-1 shadow-xl"
              >
                {zoomPresets.map((preset) => {
                  const isActive = Math.abs(zoom - preset) < 0.15;
                  return (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => handleChangeZoom(preset)}
                      className={`px-3 py-1 rounded-full text-[11px] font-black transition-all cursor-pointer ${
                        isActive
                          ? 'bg-amber-400 text-slate-950 shadow'
                          : 'text-white/80 hover:text-white'
                      }`}
                    >
                      {preset}x
                    </button>
                  );
                })}
                {!zoomPresets.some((p) => Math.abs(zoom - p) < 0.15) && (
                  <span className="px-2.5 py-1 rounded-full bg-amber-400/20 text-amber-300 text-[10px] font-black tabular-nums">
                    {zoom.toFixed(1)}x
                  </span>
                )}
              </div>
            )}
          </div>

          {/* ── BOTTOM CAPTURE CONTROLS & OPTIONAL RACK/DETAILS STRIP ── */}
          <div className="bg-zinc-950 border-t border-white/10 p-3.5 space-y-3 flex-shrink-0 max-h-[52dvh] overflow-y-auto">
            {saveError && (
              <div className="px-3 py-2 rounded-xl bg-rose-950/60 border border-rose-500/40 text-rose-200 text-xs font-bold flex items-center gap-2">
                <AlertCircle className="w-4 h-4 flex-shrink-0" />
                <span>{saveError}</span>
              </div>
            )}

            {/* Filmstrip of Captured Photos (tap to ⭐ Set Cover) */}
            {draft.photos.length > 0 && (
              <div className="flex items-center gap-2 overflow-x-auto pb-1 scrollbar-none">
                {draft.photos.map((photo, idx) => (
                  <div
                    key={photo.id}
                    className={`relative w-14 h-14 rounded-xl overflow-hidden flex-shrink-0 border-2 ${
                      idx === 0 ? 'border-emerald-400' : 'border-white/15'
                    }`}
                  >
                    <img
                      src={photo.previewUrl}
                      alt={`Shot ${idx + 1}`}
                      onClick={() => handleSetCover(idx)}
                      className="w-full h-full object-cover cursor-pointer"
                    />
                    {idx === 0 ? (
                      <span className="absolute bottom-0.5 left-0.5 bg-emerald-500 text-white text-[8px] font-black px-1 rounded flex items-center gap-0.5">
                        <Star className="w-2 h-2 fill-current" />
                        Cover
                      </span>
                    ) : null}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setCroppingPhotoId(photo.id);
                      }}
                      className="absolute bottom-0.5 right-0.5 w-5 h-5 rounded-md bg-indigo-600/90 hover:bg-indigo-500 text-white flex items-center justify-center cursor-pointer shadow"
                      title="Crop, Rotate & Enhance photo"
                    >
                      <Crop className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRemovePhoto(photo.id)}
                      className="absolute top-0.5 right-0.5 w-4 h-4 rounded-full bg-black/75 text-white flex items-center justify-center cursor-pointer"
                      title="Remove photo"
                    >
                      <Trash2 className="w-2.5 h-2.5" />
                    </button>
                    {photo.status === 'uploading' && (
                      <div className="absolute inset-0 bg-black/45 flex items-center justify-center pointer-events-none">
                        <Loader2 className="w-4 h-4 animate-spin text-white" />
                      </div>
                    )}
                    {photo.status === 'done' && (
                      <span className="absolute top-0.5 left-0.5 w-3.5 h-3.5 rounded-full bg-emerald-500 text-white flex items-center justify-center">
                        <Check className="w-2.5 h-2.5 stroke-[3]" />
                      </span>
                    )}
                    {photo.status === 'error' && (
                      <div className="absolute inset-0 bg-rose-900/70 flex items-center justify-center">
                        <AlertCircle className="w-4 h-4 text-rose-200" />
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}

            {/* Optional Rack / Location Quick-Prompt */}
            <div className="flex items-center gap-2 flex-wrap">
              <div className="flex-1 min-w-[160px] flex items-center gap-2 bg-zinc-900 border border-white/15 rounded-xl px-3 py-2">
                <MapPin className="w-3.5 h-3.5 text-amber-400 flex-shrink-0" />
                <input
                  type="text"
                  value={draft.location}
                  onChange={(e) => setDraft((prev) => ({ ...prev, location: e.target.value }))}
                  placeholder="Rack / Location (Optional)..."
                  className="w-full bg-transparent text-white text-xs font-bold placeholder-white/40 outline-none"
                />
              </div>

              <button
                type="button"
                onClick={() => setShowDetailsDrawer((prev) => !prev)}
                className="px-3 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-white/15 text-[11px] font-extrabold text-white/80 flex items-center gap-1 cursor-pointer"
              >
                <span>{showDetailsDrawer ? 'Hide' : 'Details'}</span>
                {showDetailsDrawer ? (
                  <ChevronDown className="w-3.5 h-3.5" />
                ) : (
                  <ChevronUp className="w-3.5 h-3.5" />
                )}
              </button>
            </div>

            {/* 1-Tap Recent Rack Chips */}
            {recentRacks.length > 0 && (
              <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none">
                <span className="text-[9px] font-black uppercase text-white/40 flex-shrink-0">
                  Recent Racks:
                </span>
                {recentRacks.map((rack) => (
                  <button
                    key={rack}
                    type="button"
                    onClick={() => setDraft((prev) => ({ ...prev, location: rack }))}
                    className={`px-2.5 py-1 rounded-lg text-[10px] font-black flex-shrink-0 cursor-pointer transition-all ${
                      draft.location === rack
                        ? 'bg-amber-400 text-slate-950'
                        : 'bg-white/10 text-white/75 hover:bg-white/15'
                    }`}
                  >
                    {rack}
                  </button>
                ))}
              </div>
            )}

            {/* Collapsible Optional Product Details (Auto-Filled from Busy) */}
            {showDetailsDrawer && (
              <div className="grid grid-cols-2 gap-2 p-3 rounded-2xl bg-zinc-900 border border-white/10">
                <input
                  type="text"
                  value={draft.nameEn}
                  onChange={(e) => setDraft((prev) => ({ ...prev, nameEn: e.target.value }))}
                  placeholder="Item Name (optional)"
                  className="col-span-2 px-3 py-2 rounded-xl bg-zinc-950 border border-white/10 text-xs font-bold text-white outline-none focus:border-[#5d51e8]"
                />
                <input
                  type="number"
                  value={draft.price}
                  onChange={(e) => setDraft((prev) => ({ ...prev, price: e.target.value }))}
                  placeholder="Rate ₹ (optional)"
                  className="px-3 py-2 rounded-xl bg-zinc-950 border border-white/10 text-xs font-bold text-white outline-none focus:border-[#5d51e8]"
                />
                <select
                  value={draft.category}
                  onChange={(e) => setDraft((prev) => ({ ...prev, category: e.target.value }))}
                  className="px-3 py-2 rounded-xl bg-zinc-950 border border-white/10 text-xs font-bold text-white outline-none focus:border-[#5d51e8]"
                >
                  {Array.from(new Set([draft.category || 'General', ...categories, 'General'])).map(
                    (cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    )
                  )}
                </select>
                <input
                  type="text"
                  value={draft.brand}
                  onChange={(e) => setDraft((prev) => ({ ...prev, brand: e.target.value }))}
                  placeholder="Brand (optional)"
                  className="px-3 py-2 rounded-xl bg-zinc-950 border border-white/10 text-xs font-bold text-white outline-none focus:border-[#5d51e8]"
                />
                <input
                  type="text"
                  value={draft.design}
                  onChange={(e) => setDraft((prev) => ({ ...prev, design: e.target.value }))}
                  placeholder="Design No. (optional)"
                  className="px-3 py-2 rounded-xl bg-zinc-950 border border-white/10 text-xs font-bold text-white outline-none focus:border-[#5d51e8]"
                />
                {isSuperAdmin && (
                  <label className="col-span-2 flex items-center gap-2 pt-1 text-[11px] font-bold text-white/80 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={publishDirect}
                      onChange={(e) => setPublishDirect(e.target.checked)}
                      className="accent-[#5d51e8]"
                    />
                    <span>Direct Publish Live (skip Pending Approval)</span>
                  </label>
                )}
              </div>
            )}

            {/* Main Shutter + Gallery + Next Item + Save & Share Bar */}
            <div className="flex items-center justify-between gap-2 pt-1">
              {/* Gallery Direct Picker */}
              <label
                className="w-12 h-12 rounded-2xl bg-white/10 hover:bg-white/15 border border-white/15 flex flex-col items-center justify-center cursor-pointer flex-shrink-0"
                title="Pick photos from Gallery"
              >
                <ImageIcon className="w-5 h-5 text-white/85" />
                <span className="text-[8px] font-black text-white/60">Gallery</span>
                <input
                  type="file"
                  accept="image/*"
                  multiple
                  onChange={handleGalleryFiles}
                  className="hidden"
                />
              </label>

              {/* Rapid + Next Item Queue Button */}
              <button
                type="button"
                disabled={draft.photos.length === 0 || saving}
                onClick={handleQueueNextItem}
                className="px-3 py-3 rounded-2xl bg-white/10 hover:bg-white/15 disabled:opacity-40 border border-white/15 text-xs font-black flex items-center gap-1 cursor-pointer flex-shrink-0"
                title="Save to session batch and shoot next saree"
              >
                <Plus className="w-4 h-4" />
                <span>Next</span>
              </button>

              {/* Primary Shutter Button */}
              <button
                type="button"
                disabled={cameraStarting || Boolean(cameraError) || saving}
                onClick={handleCapturePhoto}
                className="w-16 h-16 rounded-full bg-white p-1 shadow-xl active:scale-90 transition-transform disabled:opacity-40 cursor-pointer flex-shrink-0"
                title="Click Photo (+)"
              >
                <div className="w-full h-full rounded-full border-4 border-zinc-950 bg-white flex items-center justify-center">
                  <span className="text-xs font-black text-zinc-950">
                    {draft.photos.length > 0 ? `+${draft.photos.length}` : '+'}
                  </span>
                </div>
              </button>

              {/* Primary Save & Instant Link Button */}
              <button
                type="button"
                disabled={totalItemsReady === 0 || saving}
                onClick={handleSaveAndGetLinks}
                className="flex-1 py-3.5 px-4 rounded-2xl bg-gradient-to-r from-[#25D366] to-emerald-600 hover:from-[#1fbd5b] hover:to-emerald-700 disabled:opacity-40 text-white text-xs font-black shadow-lg shadow-emerald-500/25 flex items-center justify-center gap-1.5 cursor-pointer active:scale-95 transition-all"
              >
                {saving ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Saving...</span>
                  </>
                ) : (
                  <>
                    <Send className="w-3.5 h-3.5" />
                    <span>
                      Save &amp; Link ({totalItemsReady})
                      {uploadingCount > 0 ? ' • ↑' : ''}
                    </span>
                  </>
                )}
              </button>
            </div>
          </div>
        </>
      )}

      {/* Instant Cover Photo + Temp Link WhatsApp Share Modal */}
      <ShareProductModal
        product={shareProduct}
        isOpen={Boolean(shareProduct)}
        onClose={() => setShareProduct(null)}
        priceRangePct={priceRangePct}
      />

      {/* Photo Crop, Rotate, Enhance & Watermark Modal */}
      <ImageCropModal
        isOpen={Boolean(photoBeingCropped)}
        source={photoBeingCropped?.blob ?? null}
        productCode={draft.barcode || draft.design || ''}
        onClose={() => setCroppingPhotoId(null)}
        onApply={handleApplyPhotoCrop}
      />
    </div>
  );
}
