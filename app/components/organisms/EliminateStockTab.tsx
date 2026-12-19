'use client';

import React, { useState, useMemo, useRef, useEffect, useCallback } from 'react';
import {
  ScanLine,
  Camera,
  PackageX,
  Check,
  X,
  Trash2,
  Send,
  Loader2,
  AlertCircle,
  Clock,
  CheckCircle2,
  XCircle,
  MessageSquare,
  MapPin,
  RefreshCw,
  ShieldCheck,
  Zap,
} from 'lucide-react';
import { Product } from '../../lib/db';
import { auth } from '../../lib/firebase';
import { normalizeBarcode } from '../../lib/busyParser';
import {
  buildProductCodeIndex,
  lookupProductLocally,
  type StockEliminationItem,
  type StockEliminationRecord,
} from '../../lib/stockOpsHelpers';
import { getSizedImageUrl } from '../../lib/image';
import CameraBarcodeScannerModal from './CameraBarcodeScannerModal';

interface EliminateStockTabProps {
  products: Product[];
  performer: { uid: string; name: string; email: string; role?: string };
  isSuperAdmin: boolean;
  onProductsUpdated?: () => void;
  onPendingCountChange?: (count: number) => void;
  onToast?: (message: string, type?: 'success' | 'error' | 'warning' | 'info') => void;
}

const DRAFT_STORAGE_KEY = 'balaji_eliminate_stock_draft_v1';
const QUICK_REMARKS = ['Sold Out', 'Damaged Piece', 'Discontinued', 'Not on Rack'];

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

function playFeedbackBeep(ok = true) {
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
    osc.frequency.value = ok ? 920 : 280;
    gain.gain.value = 0.14;
    osc.start();
    osc.stop(ctx.currentTime + (ok ? 0.09 : 0.18));
  } catch {
    // ignore audio errors
  }
}

export default function EliminateStockTab({
  products,
  performer,
  isSuperAdmin,
  onProductsUpdated,
  onPendingCountChange,
  onToast,
}: EliminateStockTabProps) {
  const [subTab, setSubTab] = useState<'scan' | 'pending' | 'history'>('scan');

  // Local-first O(1) product lookup index (0ms per scan!)
  const codeIndex = useMemo(() => buildProductCodeIndex(products), [products]);

  // Scanner & active selection state
  const [scanInput, setScanInput] = useState('');
  const [isCameraOpen, setIsCameraOpen] = useState(false);
  const [scanMessage, setScanMessage] = useState<{
    type: 'ok' | 'error';
    text: string;
  } | null>(null);
  const [activeProduct, setActiveProduct] = useState<Product | null>(null);
  const [selectedDesigns, setSelectedDesigns] = useState<string[]>([]);
  const [selectFullProduct, setSelectFullProduct] = useState(false);
  const [activeItemRemark, setActiveItemRemark] = useState('');
  const scannerInputRef = useRef<HTMLInputElement | null>(null);

  // Local staged elimination queue (auto-saved in localStorage)
  const [stagedItems, setStagedItems] = useState<StockEliminationItem[]>(() => {
    if (typeof window === 'undefined') return [];
    try {
      const raw = localStorage.getItem(DRAFT_STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed?.items) ? parsed.items : [];
    } catch {
      return [];
    }
  });
  const [batchRemark, setBatchRemark] = useState<string>(() => {
    if (typeof window === 'undefined') return '';
    try {
      const raw = localStorage.getItem(DRAFT_STORAGE_KEY);
      if (!raw) return '';
      const parsed = JSON.parse(raw);
      return typeof parsed?.remark === 'string' ? parsed.remark : '';
    } catch {
      return '';
    }
  });
  const [submitting, setSubmitting] = useState(false);

  // Server requests (Pending Approvals + History)
  const [requests, setRequests] = useState<StockEliminationRecord[]>([]);
  const [loadingRequests, setLoadingRequests] = useState(false);
  const [adminComments, setAdminComments] = useState<Record<string, string>>({});
  const [excludedKeysByReq, setExcludedKeysByReq] = useState<Record<string, string[]>>({});
  const [processingReqId, setProcessingReqId] = useState<string | null>(null);

  // Persist local draft on every change (survives refresh / phone lock)
  useEffect(() => {
    try {
      localStorage.setItem(
        DRAFT_STORAGE_KEY,
        JSON.stringify({ items: stagedItems, remark: batchRemark })
      );
    } catch {
      // ignore storage quota
    }
  }, [stagedItems, batchRemark]);

  const fetchRequests = useCallback(async () => {
    setLoadingRequests(true);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/db/stock-eliminations?status=all', {
        credentials: 'same-origin',
        headers,
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok && json.success) {
        setRequests(Array.isArray(json.requests) ? json.requests : []);
        onPendingCountChange?.(Number(json.pendingCount) || 0);
      }
    } catch {
      // ignore offline fetch failure
    } finally {
      setLoadingRequests(false);
    }
  }, [onPendingCountChange]);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const headers = await getAuthHeaders();
        const res = await fetch('/api/db/stock-eliminations?status=all', {
          credentials: 'same-origin',
          headers,
        });
        const json = await res.json().catch(() => ({}));
        if (active && res.ok && json.success) {
          setRequests(Array.isArray(json.requests) ? json.requests : []);
          onPendingCountChange?.(Number(json.pendingCount) || 0);
        }
      } catch {
        // ignore
      }
    })();
    return () => {
      active = false;
    };
  }, [onPendingCountChange]);

  const pendingRequests = useMemo(
    () => requests.filter((r) => r.status === 'pending'),
    [requests]
  );
  const historyRequests = useMemo(
    () => requests.filter((r) => r.status !== 'pending'),
    [requests]
  );

  // Instant autocomplete matches when typing manually
  const quickSuggestions = useMemo(() => {
    const q = normalizeBarcode(scanInput).toLowerCase();
    if (!q || q.length < 2) return [];
    const results: Product[] = [];
    for (const p of products) {
      if (p.isAbandoned && p.inStock === false) continue;
      const code = normalizeBarcode(p.code || '').toLowerCase();
      const name = (p.nameEn || '').toLowerCase();
      if (code.includes(q) || name.includes(q)) {
        results.push(p);
        if (results.length >= 6) break;
      }
    }
    return results;
  }, [scanInput, products]);

  const selectProductForElimination = useCallback(
    (prod: Product, scannedHint?: string) => {
      setActiveProduct(prod);
      setActiveItemRemark('');
      const activeVariants = (prod.variants || []).filter(
        (v) => v.inStock !== false && !v.isAbandoned
      );

      // If scanned code had a "-designNo" suffix (e.g. "37914-101"), auto-preselect that design!
      let preselected: string[] = [];
      if (scannedHint && scannedHint.includes('-')) {
        const suffix = scannedHint.slice(scannedHint.indexOf('-') + 1).trim().toLowerCase();
        const matched = activeVariants.find(
          (v) =>
            (v.designNo || '').trim().toLowerCase() === suffix ||
            (v.name || '').trim().toLowerCase() === suffix
        );
        if (matched) {
          preselected = [(matched.designNo || matched.name || '').trim()];
        }
      }

      if (activeVariants.length === 0) {
        setSelectFullProduct(true);
        setSelectedDesigns([]);
      } else {
        setSelectFullProduct(false);
        setSelectedDesigns(preselected);
      }

      setScanMessage({
        type: 'ok',
        text: `Matched: ${prod.nameEn} (${normalizeBarcode(prod.code || '') || prod.id})`,
      });
      playFeedbackBeep(true);
    },
    []
  );

  const handleScanCode = useCallback(
    (raw: string) => {
      const clean = normalizeBarcode(raw);
      if (!clean) return;

      const matched = lookupProductLocally(clean, codeIndex);
      if (matched) {
        selectProductForElimination(matched, clean);
        setScanInput('');
        return;
      }

      // Fallback: search by product name exact/partial if user typed a name
      const lower = clean.toLowerCase();
      const byName = products.find((p) => (p.nameEn || '').toLowerCase().includes(lower));
      if (byName) {
        selectProductForElimination(byName);
        setScanInput('');
        return;
      }

      playFeedbackBeep(false);
      setScanMessage({
        type: 'error',
        text: `No catalog product found for "${clean}". Check barcode or sync products.`,
      });
      setScanInput('');
      scannerInputRef.current?.focus();
    },
    [codeIndex, products, selectProductForElimination]
  );

  const activeProductVariants = useMemo(() => {
    if (!activeProduct) return [];
    return (activeProduct.variants || []).map((v, idx) => {
      const label = (v.designNo || v.name || `Model ${idx + 1}`).trim();
      const isAlreadyOut = v.inStock === false || Boolean(v.isAbandoned);
      const img =
        (v.imageIndex !== undefined && activeProduct.images?.[v.imageIndex]?.url) ||
        activeProduct.images?.[0]?.url ||
        activeProduct.imageUrl ||
        '';
      return {
        id: v.id || `${idx}`,
        label,
        location: v.location || activeProduct.location || '',
        isAlreadyOut,
        imageUrl: img,
      };
    });
  }, [activeProduct]);

  const toggleDesignSelection = (designLabel: string) => {
    setSelectFullProduct(false);
    setSelectedDesigns((prev) =>
      prev.includes(designLabel)
        ? prev.filter((d) => d !== designLabel)
        : [...prev, designLabel]
    );
  };

  const handleSelectAllActiveDesigns = () => {
    const activeLabels = activeProductVariants
      .filter((v) => !v.isAlreadyOut)
      .map((v) => v.label);
    if (activeLabels.length === 0) {
      setSelectFullProduct(true);
      setSelectedDesigns([]);
      return;
    }
    if (selectFullProduct || selectedDesigns.length === activeLabels.length) {
      setSelectFullProduct(false);
      setSelectedDesigns([]);
    } else {
      setSelectFullProduct(true);
      setSelectedDesigns(activeLabels);
    }
  };

  const handleAddActiveToQueue = () => {
    if (!activeProduct || !activeProduct.id) return;
    if (!selectFullProduct && selectedDesigns.length === 0) {
      onToast?.('Select at least 1 Design No. or Full Product first.', 'warning');
      return;
    }

    const activeVariantsCount = activeProductVariants.filter((v) => !v.isAlreadyOut).length;
    const isFull =
      selectFullProduct ||
      activeVariantsCount === 0 ||
      (activeVariantsCount > 0 && selectedDesigns.length >= activeVariantsCount);

    const newItem: StockEliminationItem = {
      key: `${activeProduct.id}_${Date.now()}`,
      productId: activeProduct.id,
      code: normalizeBarcode(activeProduct.code || '') || activeProduct.id,
      productName: activeProduct.nameEn,
      imageUrl: activeProduct.images?.[0]?.url || activeProduct.imageUrl || undefined,
      category: activeProduct.category,
      location: activeProduct.location || undefined,
      scope: isFull ? 'product' : 'variants',
      variantDesignNos: isFull ? selectedDesigns : selectedDesigns,
      itemRemark: activeItemRemark.trim(),
    };

    setStagedItems((prev) => {
      const existingIdx = prev.findIndex((it) => it.productId === activeProduct.id);
      if (existingIdx >= 0) {
        const cur = prev[existingIdx];
        const mergedScope: 'product' | 'variants' =
          cur.scope === 'product' || newItem.scope === 'product' ? 'product' : 'variants';
        const mergedDesigns = Array.from(
          new Set([...cur.variantDesignNos, ...newItem.variantDesignNos])
        );
        const mergedRemark = [cur.itemRemark, newItem.itemRemark]
          .filter(Boolean)
          .filter((v, i, arr) => arr.indexOf(v) === i)
          .join(' • ');
        const updated: StockEliminationItem = {
          ...cur,
          scope: mergedScope,
          variantDesignNos: mergedDesigns,
          itemRemark: mergedRemark,
        };
        return [updated, ...prev.filter((_, i) => i !== existingIdx)];
      }
      return [newItem, ...prev];
    });

    setActiveProduct(null);
    setSelectedDesigns([]);
    setSelectFullProduct(false);
    setActiveItemRemark('');
    setScanMessage({
      type: 'ok',
      text: `Added "${newItem.productName}" to local elimination queue. Ready for next scan!`,
    });
    setTimeout(() => scannerInputRef.current?.focus(), 40);
  };

  const handleRemoveDesignFromStaged = (itemKey: string, designLabel: string) => {
    setStagedItems((prev) =>
      prev
        .map((it) => {
          if (it.key !== itemKey) return it;
          const nextDesigns = it.variantDesignNos.filter((d) => d !== designLabel);
          if (nextDesigns.length === 0 && it.scope === 'variants') return null;
          return { ...it, scope: 'variants' as const, variantDesignNos: nextDesigns };
        })
        .filter((x): x is StockEliminationItem => x !== null)
    );
  };

  const handleSubmitBatch = async (autoApprove = false) => {
    if (stagedItems.length === 0) return;
    setSubmitting(true);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/db/stock-eliminations', {
        method: 'POST',
        credentials: 'same-origin',
        headers,
        body: JSON.stringify({
          items: stagedItems,
          remark: batchRemark.trim(),
          autoApprove,
          performer,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Failed to submit elimination batch.');
      }

      setStagedItems([]);
      setBatchRemark('');
      setActiveProduct(null);
      localStorage.removeItem(DRAFT_STORAGE_KEY);

      if (autoApprove) {
        onToast?.(
          `Eliminated ${json.eliminatedSummary?.updatedProducts ?? 0} product(s), ${json.eliminatedSummary?.eliminatedVariants ?? 0} design(s)!`,
          'success'
        );
        onProductsUpdated?.();
      } else {
        onToast?.(
          `Submitted ${stagedItems.length} item(s) for Admin Approval!`,
          'success'
        );
      }
      await fetchRequests();
      if (!autoApprove && isSuperAdmin) {
        setSubTab('pending');
      }
    } catch (err: unknown) {
      onToast?.(
        err instanceof Error ? err.message : 'Failed to submit elimination request.',
        'error'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleReviewRequest = async (req: StockEliminationRecord, action: 'approve' | 'reject') => {
    setProcessingReqId(req.id);
    try {
      const excluded = excludedKeysByReq[req.id] || [];
      const approvedItemKeys = req.items
        .map((it) => it.key)
        .filter((k) => !excluded.includes(k));

      if (action === 'approve' && approvedItemKeys.length === 0) {
        onToast?.('Select at least 1 item to approve, or click Reject.', 'warning');
        setProcessingReqId(null);
        return;
      }

      const headers = await getAuthHeaders();
      const res = await fetch('/api/db/stock-eliminations', {
        method: 'PATCH',
        credentials: 'same-origin',
        headers,
        body: JSON.stringify({
          id: req.id,
          action,
          adminComment: (adminComments[req.id] || '').trim(),
          approvedItemKeys: action === 'approve' ? approvedItemKeys : undefined,
          reviewer: performer,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        throw new Error(json.error || `Failed to ${action} request.`);
      }

      if (action === 'approve') {
        onToast?.(
          `Approved & Eliminated: ${json.eliminatedSummary?.updatedProducts ?? 0} product(s), ${json.eliminatedSummary?.eliminatedVariants ?? 0} design(s).`,
          'success'
        );
        onProductsUpdated?.();
      } else {
        onToast?.('Elimination request rejected.', 'info');
      }
      await fetchRequests();
    } catch (err: unknown) {
      onToast?.(err instanceof Error ? err.message : 'Action failed.', 'error');
    } finally {
      setProcessingReqId(null);
    }
  };

  const totalStagedDesigns = stagedItems.reduce(
    (sum, it) => sum + (it.scope === 'product' ? Math.max(1, it.variantDesignNos.length) : it.variantDesignNos.length),
    0
  );

  return (
    <div className="space-y-5 text-left">
      {/* Top Hero Header & Sub-Tabs */}
      <div className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-3xl p-5 shadow-xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/20 flex items-center justify-center flex-shrink-0">
              <PackageX className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-base sm:text-lg font-black text-slate-900 dark:text-white leading-tight">
                  Eliminate Stock
                </h2>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 text-[10px] font-black">
                  <Zap className="w-3 h-3" />
                  Local-First Fast
                </span>
              </div>
              <p className="text-xs font-semibold text-slate-500 dark:text-zinc-400 mt-0.5">
                Scan barcode → tap Design No(s) → queue locally → submit batch for Admin approval
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 bg-slate-100 dark:bg-zinc-950 p-1 rounded-2xl border border-slate-200 dark:border-zinc-800">
            <button
              type="button"
              onClick={() => setSubTab('scan')}
              className={`px-3 py-2 rounded-xl text-xs font-black transition-all cursor-pointer flex items-center gap-1.5 ${
                subTab === 'scan'
                  ? 'bg-white dark:bg-zinc-800 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-500 hover:text-slate-800 dark:text-zinc-400'
              }`}
            >
              <ScanLine className="w-3.5 h-3.5" />
              <span>Scan &amp; Stage</span>
              {stagedItems.length > 0 && (
                <span className="px-1.5 py-0.5 rounded-full bg-rose-500 text-white text-[10px]">
                  {stagedItems.length}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                setSubTab('pending');
                fetchRequests();
              }}
              className={`px-3 py-2 rounded-xl text-xs font-black transition-all cursor-pointer flex items-center gap-1.5 ${
                subTab === 'pending'
                  ? 'bg-white dark:bg-zinc-800 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-500 hover:text-slate-800 dark:text-zinc-400'
              }`}
            >
              <Clock className="w-3.5 h-3.5" />
              <span>Approvals</span>
              {pendingRequests.length > 0 && (
                <span className="px-1.5 py-0.5 rounded-full bg-amber-500 text-white text-[10px]">
                  {pendingRequests.length}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                setSubTab('history');
                fetchRequests();
              }}
              className={`px-3 py-2 rounded-xl text-xs font-black transition-all cursor-pointer flex items-center gap-1.5 ${
                subTab === 'history'
                  ? 'bg-white dark:bg-zinc-800 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-500 hover:text-slate-800 dark:text-zinc-400'
              }`}
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>History</span>
            </button>
          </div>
        </div>
      </div>

      {/* ── SUB-TAB 1: LOCAL-FIRST SCANNER & STAGING QUEUE ── */}
      {subTab === 'scan' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Left: Scanner + Active Product Design Selector */}
          <div className="lg:col-span-7 space-y-4">
            <div className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-3xl p-4 sm:p-5 space-y-3 shadow-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-black uppercase tracking-wider text-slate-500 dark:text-zinc-400">
                  1. Scan or Enter Barcode ({products.length} indexed locally)
                </span>
                <button
                  type="button"
                  onClick={() => setIsCameraOpen(true)}
                  className="px-3.5 py-2 rounded-xl bg-gradient-to-r from-[#5d51e8] to-indigo-600 hover:from-[#4b3fd3] hover:to-indigo-700 text-white text-xs font-black flex items-center gap-1.5 shadow-md shadow-[#5d51e8]/20 cursor-pointer active:scale-95 transition-all"
                >
                  <Camera className="w-4 h-4" />
                  <span>Phone Camera</span>
                </button>
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  handleScanCode(scanInput);
                }}
                className="flex items-center gap-2"
              >
                <div className="flex-1 flex items-center gap-2 bg-slate-50 dark:bg-zinc-950 border-2 border-slate-200 dark:border-zinc-800 focus-within:border-[#5d51e8] rounded-2xl px-3.5 py-2.5 transition-colors">
                  <ScanLine className="w-4 h-4 text-[#5d51e8] flex-shrink-0" />
                  <input
                    ref={scannerInputRef}
                    type="text"
                    autoFocus
                    value={scanInput}
                    onChange={(e) => setScanInput(e.target.value)}
                    placeholder="Scan with gun or type barcode / name (auto-strips B)..."
                    className="w-full bg-transparent text-sm font-bold text-slate-900 dark:text-white placeholder-slate-400 outline-none"
                  />
                  {scanInput && (
                    <button
                      type="button"
                      onClick={() => setScanInput('')}
                      className="p-1 text-slate-400 hover:text-slate-600 cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>
                <button
                  type="submit"
                  className="px-4 py-3 rounded-2xl bg-slate-900 dark:bg-white text-white dark:text-slate-950 text-xs font-black cursor-pointer active:scale-95 transition-all"
                >
                  Find
                </button>
              </form>

              {/* Instant Local Type-Ahead Suggestions */}
              {quickSuggestions.length > 0 && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-1">
                  {quickSuggestions.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => {
                        selectProductForElimination(p);
                        setScanInput('');
                      }}
                      className="flex items-center gap-2.5 p-2 rounded-xl bg-slate-50 hover:bg-indigo-50 dark:bg-zinc-950 dark:hover:bg-indigo-950/30 border border-slate-200 dark:border-zinc-800 text-left cursor-pointer transition-all"
                    >
                      {p.imageUrl && (
                        <img
                          src={getSizedImageUrl(p.images?.[0]?.url || p.imageUrl, 'thumb')}
                          alt={p.nameEn}
                          className="w-9 h-9 rounded-lg object-cover flex-shrink-0"
                        />
                      )}
                      <div className="min-w-0">
                        <p className="text-xs font-black text-slate-800 dark:text-white truncate">
                          {p.nameEn}
                        </p>
                        <p className="text-[10px] font-bold text-slate-500 truncate">
                          Code: {normalizeBarcode(p.code || '') || '—'} • {(p.variants || []).length} design(s)
                        </p>
                      </div>
                    </button>
                  ))}
                </div>
              )}

              {scanMessage && (
                <div
                  className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-2 ${
                    scanMessage.type === 'ok'
                      ? 'bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/40'
                      : 'bg-rose-50 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800/40'
                  }`}
                >
                  {scanMessage.type === 'ok' ? (
                    <Check className="w-4 h-4 flex-shrink-0" />
                  ) : (
                    <AlertCircle className="w-4 h-4 flex-shrink-0" />
                  )}
                  <span className="truncate">{scanMessage.text}</span>
                </div>
              )}
            </div>

            {/* Active Scanned Product — Visual Design No. Selector */}
            {activeProduct ? (
              <div className="bg-white dark:bg-zinc-900 border-2 border-[#5d51e8]/40 rounded-3xl p-4 sm:p-5 space-y-4 shadow-md animate-in fade-in duration-150">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    {(activeProduct.images?.[0]?.url || activeProduct.imageUrl) && (
                      <img
                        src={getSizedImageUrl(
                          activeProduct.images?.[0]?.url || activeProduct.imageUrl,
                          'thumb'
                        )}
                        alt={activeProduct.nameEn}
                        className="w-14 h-14 rounded-2xl object-cover border border-slate-200 dark:border-zinc-800 flex-shrink-0"
                      />
                    )}
                    <div className="min-w-0">
                      <h3 className="text-sm sm:text-base font-black text-slate-900 dark:text-white truncate">
                        {activeProduct.nameEn}
                      </h3>
                      <p className="text-xs font-bold text-slate-500 dark:text-zinc-400">
                        Code: <span className="text-[#5d51e8] font-black">{normalizeBarcode(activeProduct.code || '') || activeProduct.id}</span>
                        {activeProduct.category ? ` • ${activeProduct.category}` : ''}
                        {activeProduct.location ? ` • Rack: ${activeProduct.location}` : ''}
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => setActiveProduct(null)}
                    className="p-1.5 rounded-xl bg-slate-100 dark:bg-zinc-800 text-slate-500 hover:text-slate-800 cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {/* Design No. Chips Grid */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-black uppercase tracking-wider text-slate-500">
                      2. Select Design No(s) to Eliminate
                    </span>
                    <button
                      type="button"
                      onClick={handleSelectAllActiveDesigns}
                      className={`px-3 py-1 rounded-lg text-[11px] font-black cursor-pointer transition-all ${
                        selectFullProduct
                          ? 'bg-rose-600 text-white'
                          : 'bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/30 text-rose-600 dark:text-rose-300'
                      }`}
                    >
                      {selectFullProduct ? '✓ Full Product Selected' : 'Select All / Full Product'}
                    </button>
                  </div>

                  {activeProductVariants.length > 0 ? (
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                      {activeProductVariants.map((v) => {
                        const isPicked = selectFullProduct || selectedDesigns.includes(v.label);
                        return (
                          <button
                            key={v.id}
                            type="button"
                            disabled={v.isAlreadyOut}
                            onClick={() => toggleDesignSelection(v.label)}
                            className={`relative p-2 rounded-2xl border-2 text-left flex items-center gap-2.5 transition-all cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                              v.isAlreadyOut
                                ? 'bg-slate-50 dark:bg-zinc-950 border-slate-200 dark:border-zinc-800'
                                : isPicked
                                  ? 'bg-rose-50 dark:bg-rose-950/35 border-rose-500 shadow-sm'
                                  : 'bg-white dark:bg-zinc-950 border-slate-200 dark:border-zinc-800 hover:border-rose-300'
                            }`}
                          >
                            {v.imageUrl && (
                              <img
                                src={getSizedImageUrl(v.imageUrl, 'thumb')}
                                alt={v.label}
                                className="w-11 h-11 rounded-xl object-cover flex-shrink-0 border border-slate-200 dark:border-zinc-800"
                              />
                            )}
                            <div className="min-w-0 flex-1">
                              <p className="text-xs font-black text-slate-900 dark:text-white truncate">
                                {v.label}
                              </p>
                              {v.isAlreadyOut ? (
                                <span className="text-[9px] font-black uppercase text-slate-400">
                                  Already Out
                                </span>
                              ) : v.location ? (
                                <p className="text-[10px] font-bold text-slate-500 flex items-center gap-0.5 truncate">
                                  <MapPin className="w-2.5 h-2.5 text-amber-500 flex-shrink-0" />
                                  {v.location}
                                </p>
                              ) : (
                                <span className="text-[10px] font-bold text-emerald-600">
                                  In Stock
                                </span>
                              )}
                            </div>
                            {isPicked && !v.isAlreadyOut && (
                              <span className="w-5 h-5 rounded-full bg-rose-600 text-white flex items-center justify-center flex-shrink-0">
                                <Check className="w-3 h-3 stroke-[3]" />
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="p-3 rounded-2xl bg-amber-50 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800/40 text-xs font-bold text-amber-800 dark:text-amber-300">
                      This product has no individual design variants — Full Product will be marked
                      Out of Stock.
                    </div>
                  )}
                </div>

                {/* Per-Item Optional Remark + Quick Chips */}
                <div className="space-y-2">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {QUICK_REMARKS.map((chip) => (
                      <button
                        key={chip}
                        type="button"
                        onClick={() => setActiveItemRemark(chip)}
                        className={`px-2.5 py-1 rounded-lg text-[10px] font-black cursor-pointer transition-all ${
                          activeItemRemark === chip
                            ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-950'
                            : 'bg-slate-100 dark:bg-zinc-800 text-slate-600 dark:text-zinc-300 hover:bg-slate-200'
                        }`}
                      >
                        {chip}
                      </button>
                    ))}
                  </div>
                  <input
                    type="text"
                    value={activeItemRemark}
                    onChange={(e) => setActiveItemRemark(e.target.value)}
                    placeholder="Item remark (optional, e.g. Sold out in showroom)..."
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 text-xs font-bold text-slate-900 dark:text-white outline-none focus:border-[#5d51e8]"
                  />
                </div>

                <button
                  type="button"
                  disabled={!selectFullProduct && selectedDesigns.length === 0}
                  onClick={handleAddActiveToQueue}
                  className="w-full py-3 rounded-2xl bg-rose-600 hover:bg-rose-700 disabled:opacity-40 text-white text-xs font-black flex items-center justify-center gap-2 shadow-lg shadow-rose-600/20 cursor-pointer active:scale-[0.99] transition-all"
                >
                  <PackageX className="w-4 h-4" />
                  <span>
                    Add to Elimination Queue (
                    {selectFullProduct
                      ? 'Full Product'
                      : `${selectedDesigns.length} Design${selectedDesigns.length === 1 ? '' : 's'}`}
                    )
                  </span>
                </button>
              </div>
            ) : (
              <div className="bg-slate-50/70 dark:bg-zinc-900/50 border-2 border-dashed border-slate-200 dark:border-zinc-800 rounded-3xl p-8 text-center space-y-2">
                <ScanLine className="w-8 h-8 text-slate-300 dark:text-zinc-700 mx-auto" />
                <p className="text-sm font-black text-slate-600 dark:text-zinc-300">
                  Ready for Instant Local Scan
                </p>
                <p className="text-xs font-semibold text-slate-400 max-w-sm mx-auto">
                  Scan any saree barcode with a scanner gun or Phone Camera. Its Design Nos. will
                  pop up immediately with zero loading delay.
                </p>
              </div>
            )}
          </div>

          {/* Right: Local Staged Elimination Queue & Submit */}
          <div className="lg:col-span-5">
            <div className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-3xl p-4 sm:p-5 space-y-4 shadow-xs">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-black text-slate-900 dark:text-white">
                    Staged Queue ({stagedItems.length})
                  </h3>
                  <p className="text-[11px] font-bold text-slate-400">
                    {totalStagedDesigns} design(s) • Auto-saved locally on this device
                  </p>
                </div>
                {stagedItems.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setStagedItems([]);
                      setBatchRemark('');
                    }}
                    className="text-[11px] font-black text-rose-500 hover:text-rose-600 cursor-pointer"
                  >
                    Clear All
                  </button>
                )}
              </div>

              {stagedItems.length === 0 ? (
                <div className="py-10 text-center text-xs font-bold text-slate-400">
                  No items queued yet. Scan barcodes on the left to build your batch.
                </div>
              ) : (
                <div className="space-y-2.5 max-h-[380px] overflow-y-auto pr-1">
                  {stagedItems.map((item) => (
                    <div
                      key={item.key}
                      className="p-3 rounded-2xl bg-slate-50 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 space-y-2"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          {item.imageUrl && (
                            <img
                              src={getSizedImageUrl(item.imageUrl, 'thumb')}
                              alt={item.productName}
                              className="w-10 h-10 rounded-xl object-cover flex-shrink-0"
                            />
                          )}
                          <div className="min-w-0">
                            <p className="text-xs font-black text-slate-900 dark:text-white truncate">
                              {item.productName}
                            </p>
                            <p className="text-[10px] font-bold text-slate-500">
                              Code: {item.code}
                            </p>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setStagedItems((prev) => prev.filter((x) => x.key !== item.key))
                          }
                          className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                          title="Remove from queue"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      <div className="flex items-center gap-1.5 flex-wrap">
                        {item.scope === 'product' ? (
                          <span className="px-2 py-0.5 rounded-lg bg-rose-500/15 text-rose-600 dark:text-rose-300 text-[10px] font-black">
                            Full Product Out-of-Stock
                          </span>
                        ) : (
                          item.variantDesignNos.map((d) => (
                            <span
                              key={d}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-rose-500/15 text-rose-600 dark:text-rose-300 text-[10px] font-black"
                            >
                              <span>{d}</span>
                              <button
                                type="button"
                                onClick={() => handleRemoveDesignFromStaged(item.key, d)}
                                className="hover:text-rose-800 cursor-pointer"
                              >
                                <X className="w-2.5 h-2.5" />
                              </button>
                            </span>
                          ))
                        )}
                      </div>

                      {item.itemRemark && (
                        <p className="text-[10px] font-bold text-slate-500 italic">
                          Remark: {item.itemRemark}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {/* Batch Remark & Submit Buttons */}
              <div className="space-y-2.5 pt-2 border-t border-slate-100 dark:border-zinc-800">
                <label className="block text-[10px] font-black uppercase tracking-wider text-slate-500">
                  Batch Comment / Remark (visible to Admin)
                </label>
                <textarea
                  rows={2}
                  value={batchRemark}
                  onChange={(e) => setBatchRemark(e.target.value)}
                  placeholder="e.g. Rack R-12 morning physical check — sold out designs..."
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 text-xs font-bold text-slate-900 dark:text-white outline-none focus:border-[#5d51e8] resize-none"
                />

                <button
                  type="button"
                  disabled={stagedItems.length === 0 || submitting}
                  onClick={() => handleSubmitBatch(false)}
                  className="w-full py-3.5 rounded-2xl bg-gradient-to-r from-[#5d51e8] to-indigo-600 hover:from-[#4b3fd3] hover:to-indigo-700 disabled:opacity-40 text-white text-xs font-black flex items-center justify-center gap-2 shadow-lg shadow-[#5d51e8]/25 cursor-pointer active:scale-[0.99] transition-all"
                >
                  {submitting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Submitting Batch...</span>
                    </>
                  ) : (
                    <>
                      <Send className="w-4 h-4" />
                      <span>Submit for Admin Approval ({stagedItems.length})</span>
                    </>
                  )}
                </button>

                {isSuperAdmin && stagedItems.length > 0 && (
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => handleSubmitBatch(true)}
                    className="w-full py-2.5 rounded-2xl bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/30 dark:hover:bg-rose-950/50 border border-rose-200 dark:border-rose-800/40 text-rose-600 dark:text-rose-300 text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer transition-all"
                  >
                    <ShieldCheck className="w-4 h-4" />
                    <span>Admin Direct Eliminate Now</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── SUB-TAB 2: PENDING ADMIN APPROVALS ── */}
      {subTab === 'pending' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <p className="text-xs font-black text-slate-500">
              {pendingRequests.length} batch(es) waiting for Admin approval
            </p>
            <button
              type="button"
              onClick={fetchRequests}
              className="px-3 py-1.5 rounded-xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 text-xs font-black text-slate-600 dark:text-zinc-300 flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingRequests ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          </div>

          {pendingRequests.length === 0 ? (
            <div className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-3xl p-10 text-center space-y-2">
              <CheckCircle2 className="w-9 h-9 text-emerald-500 mx-auto" />
              <p className="text-sm font-black text-slate-800 dark:text-white">
                All Clear — No Pending Elimination Requests
              </p>
              <p className="text-xs font-semibold text-slate-400">
                When staff submit scanned stock eliminations, they appear here for review.
              </p>
            </div>
          ) : (
            pendingRequests.map((req) => {
              const excluded = excludedKeysByReq[req.id] || [];
              const isBusy = processingReqId === req.id;
              return (
                <div
                  key={req.id}
                  className="bg-white dark:bg-zinc-900 border border-amber-300/60 dark:border-amber-700/40 rounded-3xl p-4 sm:p-5 space-y-4 shadow-xs"
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-100 dark:border-zinc-800">
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="px-2.5 py-0.5 rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300 text-[10px] font-black uppercase">
                          Pending Approval
                        </span>
                        <span className="text-xs font-black text-slate-900 dark:text-white">
                          Submitted by {req.submittedByName}
                        </span>
                        <span className="text-[11px] font-bold text-slate-400">
                          • {new Date(req.createdAt).toLocaleString('en-IN')}
                        </span>
                      </div>
                      {req.remark && (
                        <p className="text-xs font-bold text-slate-600 dark:text-zinc-300 mt-1.5 flex items-center gap-1.5">
                          <MessageSquare className="w-3.5 h-3.5 text-[#5d51e8] flex-shrink-0" />
                          <span>Staff Remark: &ldquo;{req.remark}&rdquo;</span>
                        </p>
                      )}
                    </div>
                    <span className="text-xs font-black text-slate-500">
                      {req.items.length} Product(s)
                    </span>
                  </div>

                  {/* Items Checklist (Admin can uncheck any item before approving) */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {req.items.map((it) => {
                      const isChecked = !excluded.includes(it.key);
                      return (
                        <div
                          key={it.key}
                          onClick={() => {
                            if (!isSuperAdmin) return;
                            setExcludedKeysByReq((prev) => {
                              const cur = prev[req.id] || [];
                              return {
                                ...prev,
                                [req.id]: cur.includes(it.key)
                                  ? cur.filter((k) => k !== it.key)
                                  : [...cur, it.key],
                              };
                            });
                          }}
                          className={`p-3 rounded-2xl border flex items-start gap-2.5 transition-all ${
                            isSuperAdmin ? 'cursor-pointer' : ''
                          } ${
                            isChecked
                              ? 'bg-slate-50 dark:bg-zinc-950 border-slate-200 dark:border-zinc-800'
                              : 'bg-slate-100/50 dark:bg-zinc-950/40 border-dashed border-slate-300 dark:border-zinc-800 opacity-55'
                          }`}
                        >
                          {isSuperAdmin && (
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={() => {}}
                              className="mt-1 accent-rose-600"
                            />
                          )}
                          {it.imageUrl && (
                            <img
                              src={getSizedImageUrl(it.imageUrl, 'thumb')}
                              alt={it.productName}
                              className="w-11 h-11 rounded-xl object-cover flex-shrink-0"
                            />
                          )}
                          <div className="min-w-0 flex-1 space-y-1">
                            <p className="text-xs font-black text-slate-900 dark:text-white truncate">
                              {it.productName}
                            </p>
                            <p className="text-[10px] font-bold text-slate-500">
                              Code: {it.code}
                            </p>
                            <div className="flex items-center gap-1 flex-wrap">
                              {it.scope === 'product' ? (
                                <span className="px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-600 dark:text-rose-300 text-[9px] font-black">
                                  Full Product
                                </span>
                              ) : (
                                it.variantDesignNos.map((d) => (
                                  <span
                                    key={d}
                                    className="px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-600 dark:text-rose-300 text-[9px] font-black"
                                  >
                                    {d}
                                  </span>
                                ))
                              )}
                            </div>
                            {it.itemRemark && (
                              <p className="text-[10px] font-bold text-slate-500 italic">
                                &ldquo;{it.itemRemark}&rdquo;
                              </p>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Admin Review Controls */}
                  {isSuperAdmin ? (
                    <div className="pt-2 border-t border-slate-100 dark:border-zinc-800 flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
                      <input
                        type="text"
                        value={adminComments[req.id] || ''}
                        onChange={(e) =>
                          setAdminComments((prev) => ({ ...prev, [req.id]: e.target.value }))
                        }
                        placeholder="Add Admin remark / comment (optional)..."
                        className="flex-1 px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 text-xs font-bold text-slate-900 dark:text-white outline-none focus:border-[#5d51e8]"
                      />
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleReviewRequest(req, 'reject')}
                          className="px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-rose-50 dark:bg-zinc-800 text-slate-700 hover:text-rose-600 dark:text-zinc-200 text-xs font-black flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                        >
                          <XCircle className="w-4 h-4" />
                          <span>Reject</span>
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleReviewRequest(req, 'approve')}
                          className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black flex items-center gap-1.5 shadow-md shadow-emerald-600/20 cursor-pointer disabled:opacity-50"
                        >
                          {isBusy ? (
                            <Loader2 className="w-4 h-4 animate-spin" />
                          ) : (
                            <CheckCircle2 className="w-4 h-4" />
                          )}
                          <span>Approve &amp; Eliminate</span>
                        </button>
                      </div>
                    </div>
                  ) : (
                    <p className="text-[11px] font-bold text-amber-600 dark:text-amber-400">
                      Waiting for Super Admin to review and approve this batch.
                    </p>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}

      {/* ── SUB-TAB 3: HISTORY ── */}
      {subTab === 'history' && (
        <div className="space-y-3">
          {historyRequests.length === 0 ? (
            <div className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-3xl p-10 text-center text-xs font-bold text-slate-400">
              No completed elimination batches yet.
            </div>
          ) : (
            historyRequests.map((req) => (
              <div
                key={req.id}
                className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl p-4 space-y-2"
              >
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2">
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-black uppercase ${
                        req.status === 'approved'
                          ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                          : 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                      }`}
                    >
                      {req.status}
                    </span>
                    <span className="text-xs font-black text-slate-900 dark:text-white">
                      {req.submittedByName}
                    </span>
                    <span className="text-[11px] font-bold text-slate-400">
                      • {new Date(req.createdAt).toLocaleString('en-IN')}
                    </span>
                  </div>
                  {req.eliminatedSummary && (
                    <span className="text-[11px] font-black text-emerald-600 dark:text-emerald-400">
                      {req.eliminatedSummary.updatedProducts} product(s) •{' '}
                      {req.eliminatedSummary.eliminatedVariants} design(s) eliminated
                    </span>
                  )}
                </div>
                {req.remark && (
                  <p className="text-xs font-semibold text-slate-600 dark:text-zinc-300">
                    Staff Remark: {req.remark}
                  </p>
                )}
                {req.adminComment && (
                  <p className="text-xs font-semibold text-indigo-600 dark:text-indigo-300">
                    Admin Comment ({req.reviewedByName || 'Admin'}): {req.adminComment}
                  </p>
                )}
                <div className="flex items-center gap-1.5 flex-wrap pt-1">
                  {req.items.map((it) => (
                    <span
                      key={it.key}
                      className="px-2 py-0.5 rounded-lg bg-slate-100 dark:bg-zinc-800 text-[10px] font-bold text-slate-700 dark:text-zinc-300"
                    >
                      {it.code} ({it.scope === 'product' ? 'Full' : it.variantDesignNos.join(', ')})
                    </span>
                  ))}
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* Camera Barcode Scanner Modal */}
      <CameraBarcodeScannerModal
        isOpen={isCameraOpen}
        onClose={() => setIsCameraOpen(false)}
        onDetected={(code) => handleScanCode(code)}
      />
    </div>
  );
}
