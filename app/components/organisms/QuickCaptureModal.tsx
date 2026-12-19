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
  Tag,
  ListChecks,
  AlertTriangle,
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
  renderCroppedRotatedBlob,
} from '../../lib/cameraUtils';
import {
  suggestNextDesignNo,
  findDuplicateDesignNos,
  buildQuickCaptureMediaAndVariants,
} from '../../lib/quickCaptureHelpers';
import { normalizeBarcode } from '../../lib/busyParser';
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
  /** Raw un-enhanced camera/gallery photo so Edit/Crop can toggle Auto-Enhance non-destructively */
  originalBlob?: Blob;
  designNo: string;
  location: string;
  autoEnhanced?: boolean;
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
  priceRangePct = 0,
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
  const [autoEnhanceEnabled, setAutoEnhanceEnabled] = useState(true);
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
  const [selectedPhotoId, setSelectedPhotoId] = useState<string | null>(null);
  const [showTagAllSheet, setShowTagAllSheet] = useState(false);
  const [showMissingDesignConfirm, setShowMissingDesignConfirm] = useState(false);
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
    const code = normalizeBarcode(rawCode);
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
      // 1. Capture raw un-enhanced originalBlob first (so Edit/Crop stays 100% non-destructive!)
      let rawBlob: Blob | null = null;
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
          rawBlob = await ic.takePhoto();
        } catch {
          rawBlob = null;
        }
      }

      if (!rawBlob) {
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
        rawBlob = await new Promise<Blob | null>((resolve) =>
          canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.92)
        );
      }

      if (!rawBlob) return;

      // 2. Apply Smart Adaptive Auto-Enhance (anti-glare: never blows out bright white tables!)
      let capturedBlob: Blob = rawBlob;
      if (autoEnhanceEnabled) {
        try {
          capturedBlob = await renderCroppedRotatedBlob(rawBlob, {
            crop: { x: 0, y: 0, width: 1, height: 1 },
            rotationDeg: 0,
            autoEnhance: true,
            maxDimension: 1600,
            quality: 0.9,
          });
        } catch {
          capturedBlob = rawBlob;
        }
      }

      const photoId = `qc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const previewUrl = URL.createObjectURL(capturedBlob);
      const activeLoc =
        draft.photos.find((p) => p.id === selectedPhotoId)?.location?.trim() ||
        draft.location.trim();
      const newPhoto: CapturedPhoto = {
        id: photoId,
        previewUrl,
        status: 'uploading',
        blob: capturedBlob,
        originalBlob: rawBlob,
        designNo: '',
        location: activeLoc,
        autoEnhanced: autoEnhanceEnabled,
      };

      const targetDraftId = draft.localId;
      setDraft((prev) => ({
        ...prev,
        photos: [...prev.photos, newPhoto],
      }));
      setSelectedPhotoId(photoId);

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
  const handleApplyPhotoCrop = (
    croppedBlob: Blob,
    newPreviewUrl: string,
    meta?: { autoEnhanced: boolean }
  ) => {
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
              autoEnhanced: meta ? meta.autoEnhanced : p.autoEnhanced,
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

    const activeLoc =
      draft.photos.find((p) => p.id === selectedPhotoId)?.location?.trim() ||
      draft.location.trim();
    const added: CapturedPhoto[] = files.map((file, idx) => {
      const photoId = `gal_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 5)}`;
      return {
        id: photoId,
        previewUrl: URL.createObjectURL(file),
        status: 'uploading',
        blob: file,
        originalBlob: file,
        designNo: '',
        location: activeLoc,
        autoEnhanced: false,
      };
    });

    setDraft((prev) => ({
      ...prev,
      photos: [...prev.photos, ...added],
    }));
    if (added.length > 0) {
      setSelectedPhotoId(added[added.length - 1].id);
    }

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
    if (selectedPhotoId === photoId) {
      setSelectedPhotoId(null);
    }
  };

  const handleUpdatePhotoMeta = (
    photoId: string,
    patch: { designNo?: string; location?: string }
  ) => {
    setDraft((prev) => ({
      ...prev,
      ...(patch.location !== undefined ? { location: patch.location } : {}),
      photos: prev.photos.map((p) => (p.id === photoId ? { ...p, ...patch } : p)),
    }));
  };

  const handleApplyRackToEmpty = () => {
    const activeLoc =
      draft.photos.find((p) => p.id === selectedPhotoId)?.location?.trim() ||
      draft.location.trim();
    if (!activeLoc) return;
    setDraft((prev) => ({
      ...prev,
      photos: prev.photos.map((p) => (p.location.trim() ? p : { ...p, location: activeLoc })),
    }));
  };

  const handleAutoSequenceDesigns = () => {
    setDraft((prev) => {
      const seed = prev.photos.find((p) => p.designNo.trim())?.designNo.trim() || prev.design.trim();
      if (!seed) return prev;
      let cursor = seed;
      const nextPhotos = prev.photos.map((p, idx) => {
        if (p.designNo.trim()) {
          cursor = p.designNo.trim();
          return p;
        }
        if (idx === 0) {
          return { ...p, designNo: seed };
        }
        const suggested = suggestNextDesignNo(cursor);
        if (suggested) {
          cursor = suggested;
          return { ...p, designNo: suggested };
        }
        return p;
      });
      return { ...prev, photos: nextPhotos };
    });
  };

  // Queue current item and immediately start shooting the next saree!
  const handleQueueNextItem = () => {
    if (draft.photos.length === 0) {
      setSaveError('Click at least 1 photo before moving to the next item.');
      return;
    }
    const dups = findDuplicateDesignNos(draft.photos);
    if (dups.size > 0) {
      setSaveError('Duplicate Design No. found in this item. Please make each pic unique first.');
      setShowTagAllSheet(true);
      return;
    }
    setSaveError(null);
    if (draft.location.trim()) rememberRack(draft.location);
    draft.photos.forEach((p) => {
      if (p.location.trim()) rememberRack(p.location);
    });
    setQueuedItems((prev) => [...prev, draft]);
    setDraft(createEmptyDraft(defaultCat));
    setSelectedPhotoId(null);
    setShowTagAllSheet(false);
    setManualCodeInput('');
    setLookupBanner(null);
    setShowDetailsDrawer(false);
  };

  // Commit all captured items (current draft + queued batch) to Portal + generate Instant Temp Links
  const handleSaveAndGetLinks = async (skipMissingCheck = false) => {
    const allItems: DraftCaptureItem[] = [
      ...queuedItems,
      ...(draft.photos.length > 0 ? [draft] : []),
    ];

    if (allItems.length === 0) {
      setSaveError('Please click at least 1 photo first.');
      return;
    }

    // Block saving if any item has duplicate per-photo Design Nos.
    for (const item of allItems) {
      const dups = findDuplicateDesignNos(item.photos);
      if (dups.size > 0) {
        setSaveError(
          'Duplicate Design No. detected on two photos. Please give each piece a unique Design No.'
        );
        setShowTagAllSheet(true);
        return;
      }
    }

    // Gentle non-blocking prompt if current item has multiple photos with missing Design No.
    if (!skipMissingCheck && draft.photos.length > 0) {
      const missingCount = draft.photos.filter((p) => !p.designNo.trim()).length;
      if (missingCount > 0) {
        setShowMissingDesignConfirm(true);
        return;
      }
    }

    setShowMissingDesignConfirm(false);
    setShowTagAllSheet(false);
    setSaving(true);
    setSaveError(null);

    try {
      const authHeaders = await getAuthHeaders();
      const createdOrUpdated: Product[] = [];

      for (const item of allItems) {
        if (item.location.trim()) rememberRack(item.location);
        item.photos.forEach((p) => {
          if (p.location.trim()) rememberRack(p.location);
        });

        // Wait for any in-flight background uploads for this item
        const uploadedPhotos: Array<{
          id: string;
          url: string;
          designNo: string;
          location: string;
        }> = [];
        for (const photo of item.photos) {
          let url = photo.remoteUrl;
          if (!url) {
            const inflight = uploadPromisesRef.current.get(photo.id);
            if (inflight) {
              url = await inflight;
            } else {
              const res = await uploadProductImageDirect(
                photo.blob,
                `${item.barcode || photo.designNo || 'saree'}.webp`
              );
              url = res.url;
            }
          }
          uploadedPhotos.push({
            id: photo.id,
            url,
            designNo: photo.designNo.trim(),
            location: photo.location.trim(),
          });
        }

        if (uploadedPhotos.length === 0) continue;

        const now = new Date().toISOString();

        // Case 1: Appending new design photos to an existing catalog product
        if (item.existingProduct?.id && item.appendToExisting) {
          const appendPayload = uploadedPhotos.map((p, idx) => ({
            url: p.url,
            label: p.designNo ? `Design ${p.designNo}` : `Image ${idx + 1}`,
            designNo: p.designNo || undefined,
            location: p.location || undefined,
          }));
          const res = await fetch('/api/db/products', {
            method: 'POST',
            credentials: 'same-origin',
            headers: authHeaders,
            body: JSON.stringify({
              action: 'appendImages',
              productId: item.existingProduct.id,
              newImages: appendPayload,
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

        const { images, variants, summaryDesign, summaryLocation } =
          buildQuickCaptureMediaAndVariants(uploadedPhotos, {
            fallbackDesign: item.design,
            fallbackLocation: item.location,
            idPrefix: `v_qc_${Date.now()}`,
          });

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
              code: normalizeBarcode(item.barcode) || null,
              design: summaryDesign,
              location: summaryLocation,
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
      setSelectedPhotoId(null);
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

  const duplicatePhotoIds = findDuplicateDesignNos(draft.photos);
  const resolvedSelectedIdx = draft.photos.findIndex((p) => p.id === selectedPhotoId);
  const selectedPhotoIndex =
    draft.photos.length === 0
      ? -1
      : resolvedSelectedIdx >= 0
        ? resolvedSelectedIdx
        : draft.photos.length - 1;
  const selectedPhoto = selectedPhotoIndex >= 0 ? draft.photos[selectedPhotoIndex] : null;
  const missingDesignCount = draft.photos.filter((p) => !p.designNo.trim()).length;

  // Suggest +1 next design number based on previous tagged photo
  const suggestedNextDesign = (() => {
    if (!selectedPhoto || selectedPhoto.designNo.trim()) return null;
    for (let i = selectedPhotoIndex - 1; i >= 0; i -= 1) {
      const prevDesign = draft.photos[i]?.designNo?.trim();
      if (prevDesign) {
        const next = suggestNextDesignNo(prevDesign);
        if (next) return next;
      }
    }
    return null;
  })();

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
                onClick={() => setAutoEnhanceEnabled((prev) => !prev)}
                className={`w-8 h-8 sm:w-9 sm:h-9 rounded-full flex items-center justify-center border transition-all cursor-pointer ${
                  autoEnhanceEnabled
                    ? 'bg-amber-400 text-slate-950 border-amber-300'
                    : 'bg-white/10 text-white border-white/15 hover:bg-white/20'
                }`}
                title={autoEnhanceEnabled ? 'Auto-Enhance Photos: ON' : 'Auto-Enhance Photos: OFF'}
              >
                <Sparkles className="w-4 h-4" />
              </button>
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

            {/* Filmstrip of Captured Photos (tap pic to tag its unique Design No. & Rack) */}
            {draft.photos.length > 0 && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="text-[10px] font-black uppercase tracking-wider text-white/60">
                      Pics ({draft.photos.length})
                    </span>
                    {duplicatePhotoIds.size > 0 ? (
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-rose-500/20 border border-rose-400/40 text-rose-300 text-[9px] font-black">
                        <AlertTriangle className="w-2.5 h-2.5" />
                        Duplicate Design No.
                      </span>
                    ) : missingDesignCount > 0 ? (
                      <span className="text-[9px] font-bold text-amber-300/85 truncate">
                        • {missingDesignCount} without Design No.
                      </span>
                    ) : (
                      <span className="text-[9px] font-bold text-emerald-300">
                        • All tagged ✓
                      </span>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => setShowTagAllSheet(true)}
                    className="px-2.5 py-1 rounded-lg bg-[#5d51e8]/25 hover:bg-[#5d51e8]/40 border border-[#8176ff]/40 text-indigo-200 text-[10px] font-black flex items-center gap-1 cursor-pointer flex-shrink-0"
                  >
                    <ListChecks className="w-3 h-3" />
                    <span>Tag All ({draft.photos.length})</span>
                  </button>
                </div>

                <div className="flex items-center gap-2 overflow-x-auto pb-1 scrollbar-none">
                  {draft.photos.map((photo, idx) => {
                    const isSelected = selectedPhoto?.id === photo.id;
                    const isDuplicate = duplicatePhotoIds.has(photo.id);
                    return (
                      <div
                        key={photo.id}
                        onClick={() => setSelectedPhotoId(photo.id)}
                        className={`relative w-16 h-16 rounded-xl overflow-hidden flex-shrink-0 border-2 cursor-pointer transition-all ${
                          isDuplicate
                            ? 'border-rose-500 ring-2 ring-rose-500/40'
                            : isSelected
                              ? 'border-[#8176ff] ring-2 ring-[#5d51e8]/45 scale-[1.03]'
                              : idx === 0
                                ? 'border-emerald-400/80'
                                : 'border-white/15'
                        }`}
                      >
                        <img
                          src={photo.previewUrl}
                          alt={`Shot ${idx + 1}`}
                          className="w-full h-full object-cover"
                        />

                        {/* Top-left: # index + status */}
                        <span className="absolute top-0.5 left-0.5 bg-black/75 text-white text-[8px] font-black px-1 rounded flex items-center gap-0.5">
                          #{idx + 1}
                          {idx === 0 && <Star className="w-2 h-2 text-emerald-400 fill-current" />}
                        </span>

                        {/* Duplicate warning badge */}
                        {isDuplicate && (
                          <span
                            className="absolute top-0.5 left-1/2 -translate-x-1/2 bg-rose-600 text-white text-[8px] font-black px-1 rounded"
                            title="Duplicate Design No."
                          >
                            !
                          </span>
                        )}

                        {/* Bottom-left: Design No. / Rack mini-pill */}
                        {photo.designNo.trim() ? (
                          <span className="absolute bottom-0.5 left-0.5 max-w-[38px] truncate bg-[#5d51e8] text-white text-[8px] font-black px-1 rounded shadow">
                            {photo.designNo.trim()}
                          </span>
                        ) : (
                          <span
                            className="absolute bottom-0.5 left-0.5 w-2 h-2 rounded-full bg-amber-400 shadow"
                            title="Design No. not tagged yet"
                          />
                        )}

                        {/* Bottom-right: Crop button */}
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

                        {/* Top-right: Remove button */}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleRemovePhoto(photo.id);
                          }}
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
                        {photo.status === 'error' && (
                          <div className="absolute inset-0 bg-rose-900/70 flex items-center justify-center pointer-events-none">
                            <AlertCircle className="w-4 h-4 text-rose-200" />
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Per-Photo Unique Design No. & Rack/Location Bar */}
            {selectedPhoto ? (
              <div className="space-y-1.5 bg-zinc-900/80 border border-white/10 rounded-2xl p-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-black uppercase tracking-wider text-indigo-300">
                    Pic #{selectedPhotoIndex + 1} Tag
                    {selectedPhotoIndex === 0 ? ' (Cover)' : ''}
                  </span>
                  <div className="flex items-center gap-1.5">
                    {suggestedNextDesign && (
                      <button
                        type="button"
                        onClick={() =>
                          handleUpdatePhotoMeta(selectedPhoto.id, {
                            designNo: suggestedNextDesign,
                          })
                        }
                        className="px-2 py-0.5 rounded-md bg-[#5d51e8]/30 hover:bg-[#5d51e8]/50 border border-[#8176ff]/40 text-indigo-200 text-[10px] font-black cursor-pointer"
                        title="Use next sequential Design No."
                      >
                        +1 → {suggestedNextDesign}
                      </button>
                    )}
                    {selectedPhotoIndex > 0 && (
                      <button
                        type="button"
                        onClick={() => handleSetCover(selectedPhotoIndex)}
                        className="px-2 py-0.5 rounded-md bg-emerald-500/20 hover:bg-emerald-500/35 border border-emerald-400/35 text-emerald-300 text-[10px] font-black flex items-center gap-0.5 cursor-pointer"
                      >
                        <Star className="w-2.5 h-2.5" />
                        <span>Set Cover</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setShowDetailsDrawer((prev) => !prev)}
                      className="px-2 py-0.5 rounded-md bg-white/10 hover:bg-white/15 text-[10px] font-black text-white/80 flex items-center gap-0.5 cursor-pointer"
                    >
                      <span>{showDetailsDrawer ? 'Hide' : 'Details'}</span>
                      {showDetailsDrawer ? (
                        <ChevronDown className="w-3 h-3" />
                      ) : (
                        <ChevronUp className="w-3 h-3" />
                      )}
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div
                    className={`flex items-center gap-1.5 bg-zinc-950 border rounded-xl px-2.5 py-2 ${
                      duplicatePhotoIds.has(selectedPhoto.id)
                        ? 'border-rose-500'
                        : 'border-white/15 focus-within:border-[#8176ff]'
                    }`}
                  >
                    <Tag className="w-3.5 h-3.5 text-[#8176ff] flex-shrink-0" />
                    <input
                      type="text"
                      value={selectedPhoto.designNo}
                      onChange={(e) =>
                        handleUpdatePhotoMeta(selectedPhoto.id, { designNo: e.target.value })
                      }
                      placeholder={`Design No. (#${selectedPhotoIndex + 1})`}
                      className="w-full bg-transparent text-white text-xs font-bold placeholder-white/40 outline-none"
                    />
                  </div>
                  <div className="flex items-center gap-1.5 bg-zinc-950 border border-white/15 focus-within:border-amber-400 rounded-xl px-2.5 py-2">
                    <MapPin className="w-3.5 h-3.5 text-amber-400 flex-shrink-0" />
                    <input
                      type="text"
                      value={selectedPhoto.location}
                      onChange={(e) =>
                        handleUpdatePhotoMeta(selectedPhoto.id, { location: e.target.value })
                      }
                      placeholder={`Rack / Loc (#${selectedPhotoIndex + 1})`}
                      className="w-full bg-transparent text-white text-xs font-bold placeholder-white/40 outline-none"
                    />
                  </div>
                </div>
              </div>
            ) : (
              /* Pre-Capture Default Rack / Location Quick-Prompt */
              <div className="flex items-center gap-2 flex-wrap">
                <div className="flex-1 min-w-[160px] flex items-center gap-2 bg-zinc-900 border border-white/15 rounded-xl px-3 py-2">
                  <MapPin className="w-3.5 h-3.5 text-amber-400 flex-shrink-0" />
                  <input
                    type="text"
                    value={draft.location}
                    onChange={(e) => setDraft((prev) => ({ ...prev, location: e.target.value }))}
                    placeholder="Default Rack / Location (carries to pics)..."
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
            )}

            {/* 1-Tap Recent Rack Chips */}
            {recentRacks.length > 0 && (
              <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none">
                <span className="text-[9px] font-black uppercase text-white/40 flex-shrink-0">
                  Recent Racks:
                </span>
                {recentRacks.map((rack) => {
                  const activeRackValue = selectedPhoto ? selectedPhoto.location : draft.location;
                  return (
                    <button
                      key={rack}
                      type="button"
                      onClick={() => {
                        if (selectedPhoto) {
                          handleUpdatePhotoMeta(selectedPhoto.id, { location: rack });
                        } else {
                          setDraft((prev) => ({ ...prev, location: rack }));
                        }
                      }}
                      className={`px-2.5 py-1 rounded-lg text-[10px] font-black flex-shrink-0 cursor-pointer transition-all ${
                        activeRackValue === rack
                          ? 'bg-amber-400 text-slate-950'
                          : 'bg-white/10 text-white/75 hover:bg-white/15'
                      }`}
                    >
                      {rack}
                    </button>
                  );
                })}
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
                onClick={() => handleSaveAndGetLinks(false)}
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

      {/* Tag All Pics Batch Review Sheet */}
      {showTagAllSheet && (
        <div className="fixed inset-0 z-[94] bg-black/90 backdrop-blur-md flex flex-col text-white">
          <div className="px-4 py-3 bg-zinc-950 border-b border-white/10 flex items-center justify-between gap-2 flex-shrink-0">
            <div className="text-left min-w-0">
              <h4 className="text-sm font-black truncate">
                Tag Design No. &amp; Rack ({draft.photos.length} Pics)
              </h4>
              <p className="text-[10px] font-bold text-white/55">
                Each pic saves its own unique Design No. &amp; Rack/Location
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowTagAllSheet(false)}
              className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer"
              title="Close"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Quick Bulk Helpers */}
          <div className="px-4 py-2.5 bg-zinc-900/70 border-b border-white/10 flex items-center gap-2 flex-wrap flex-shrink-0">
            <button
              type="button"
              onClick={handleAutoSequenceDesigns}
              className="px-3 py-1.5 rounded-xl bg-[#5d51e8]/30 hover:bg-[#5d51e8]/45 border border-[#8176ff]/40 text-indigo-200 text-[11px] font-black cursor-pointer"
            >
              Auto-Sequence (+1)
            </button>
            <button
              type="button"
              onClick={handleApplyRackToEmpty}
              className="px-3 py-1.5 rounded-xl bg-amber-400/20 hover:bg-amber-400/30 border border-amber-400/40 text-amber-200 text-[11px] font-black cursor-pointer"
            >
              Apply Rack to Empty
            </button>
            {duplicatePhotoIds.size > 0 && (
              <span className="ml-auto inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-rose-500/20 border border-rose-400/40 text-rose-200 text-[10px] font-black">
                <AlertTriangle className="w-3 h-3" />
                Fix duplicate Design Nos.
              </span>
            )}
          </div>

          {/* Per-Photo Rows */}
          <div className="flex-1 overflow-y-auto p-4 space-y-3">
            {draft.photos.map((photo, idx) => {
              const isDup = duplicatePhotoIds.has(photo.id);
              return (
                <div
                  key={photo.id}
                  className={`p-3 rounded-2xl bg-zinc-900 border flex items-start gap-3 ${
                    isDup ? 'border-rose-500' : 'border-white/10'
                  }`}
                >
                  <div className="relative w-20 h-20 rounded-xl overflow-hidden flex-shrink-0 border border-white/15">
                    <img
                      src={photo.previewUrl}
                      alt={`Pic ${idx + 1}`}
                      className="w-full h-full object-cover"
                    />
                    <span className="absolute top-1 left-1 bg-black/75 text-white text-[9px] font-black px-1.5 py-0.5 rounded">
                      #{idx + 1}
                    </span>
                    {idx === 0 && (
                      <span className="absolute bottom-1 left-1 bg-emerald-500 text-white text-[8px] font-black px-1 rounded">
                        ★ Cover
                      </span>
                    )}
                  </div>

                  <div className="flex-1 min-w-0 space-y-2">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[9px] font-black uppercase text-white/50 mb-1">
                          Design No. (Unique)
                        </label>
                        <input
                          type="text"
                          value={photo.designNo}
                          onChange={(e) =>
                            handleUpdatePhotoMeta(photo.id, { designNo: e.target.value })
                          }
                          placeholder={`e.g. 10${idx + 1}`}
                          className={`w-full px-3 py-2 rounded-xl bg-zinc-950 border text-xs font-bold text-white outline-none ${
                            isDup
                              ? 'border-rose-500 text-rose-200'
                              : 'border-white/15 focus:border-[#8176ff]'
                          }`}
                        />
                        {isDup && (
                          <p className="text-[9px] font-black text-rose-400 mt-0.5">
                            Duplicate Design No. — must be unique
                          </p>
                        )}
                      </div>

                      <div>
                        <label className="block text-[9px] font-black uppercase text-white/50 mb-1">
                          Rack / Location
                        </label>
                        <input
                          type="text"
                          value={photo.location}
                          onChange={(e) =>
                            handleUpdatePhotoMeta(photo.id, { location: e.target.value })
                          }
                          placeholder="e.g. R-12"
                          className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-white/15 focus:border-amber-400 text-xs font-bold text-white outline-none"
                        />
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      {idx > 0 && (
                        <button
                          type="button"
                          onClick={() => handleSetCover(idx)}
                          className="px-2.5 py-1 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 text-[10px] font-black flex items-center gap-1 cursor-pointer"
                        >
                          <Star className="w-3 h-3" />
                          <span>Set Cover</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setCroppingPhotoId(photo.id)}
                        className="px-2.5 py-1 rounded-lg bg-indigo-500/20 hover:bg-indigo-500/35 text-indigo-200 text-[10px] font-black flex items-center gap-1 cursor-pointer"
                      >
                        <Crop className="w-3 h-3" />
                        <span>Crop</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRemovePhoto(photo.id)}
                        className="ml-auto px-2.5 py-1 rounded-lg bg-rose-500/15 hover:bg-rose-500/30 text-rose-300 text-[10px] font-black flex items-center gap-1 cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>Delete</span>
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="p-4 bg-zinc-950 border-t border-white/10 flex items-center gap-2 flex-shrink-0">
            <button
              type="button"
              onClick={() => setShowTagAllSheet(false)}
              className="flex-1 py-3 rounded-2xl bg-white/10 hover:bg-white/15 text-white text-xs font-black cursor-pointer"
            >
              Back to Camera
            </button>
            <button
              type="button"
              disabled={duplicatePhotoIds.size > 0 || saving}
              onClick={() => handleSaveAndGetLinks(true)}
              className="flex-1 py-3 rounded-2xl bg-[#25D366] hover:bg-[#1fbd5b] disabled:opacity-40 text-white text-xs font-black cursor-pointer"
            >
              Save &amp; Link ({totalItemsReady})
            </button>
          </div>
        </div>
      )}

      {/* Non-Blocking Reminder when Pics are Missing Design No. */}
      {showMissingDesignConfirm && (
        <div className="fixed inset-0 z-[95] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-sm rounded-3xl bg-zinc-900 border border-white/15 p-5 space-y-4 text-left shadow-2xl">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-2xl bg-amber-500/20 border border-amber-400/40 text-amber-300 flex items-center justify-center flex-shrink-0">
                <Tag className="w-5 h-5" />
              </div>
              <div>
                <h4 className="text-sm font-black text-white">
                  {missingDesignCount} pic{missingDesignCount > 1 ? 's' : ''} without Design No.
                </h4>
                <p className="text-xs font-semibold text-white/65 mt-1 leading-relaxed">
                  Add Design No. &amp; Rack now so nobody has to check these pieces again later — or
                  save immediately if urgent.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setShowMissingDesignConfirm(false);
                  setShowTagAllSheet(true);
                }}
                className="flex-1 py-2.5 rounded-xl bg-[#5d51e8] hover:bg-[#4b3fd3] text-white text-xs font-black cursor-pointer"
              >
                Tag Now
              </button>
              <button
                type="button"
                onClick={() => handleSaveAndGetLinks(true)}
                className="flex-1 py-2.5 rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs font-black cursor-pointer"
              >
                Save Anyway
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Instant Cover Photo + Temp Link WhatsApp Share Modal */}
      <ShareProductModal
        product={shareProduct}
        isOpen={Boolean(shareProduct)}
        onClose={() => setShareProduct(null)}
        priceRangePct={priceRangePct}
      />

      {/* Photo Crop, Rotate, Enhance & Watermark Modal (Non-destructive using originalBlob!) */}
      <ImageCropModal
        isOpen={Boolean(photoBeingCropped)}
        source={photoBeingCropped?.originalBlob ?? photoBeingCropped?.blob ?? null}
        productCode={draft.barcode || draft.design || ''}
        defaultAutoEnhance={photoBeingCropped?.autoEnhanced ?? true}
        onClose={() => setCroppingPhotoId(null)}
        onApply={handleApplyPhotoCrop}
      />
    </div>
  );
}
