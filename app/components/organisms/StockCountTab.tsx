'use client';

import React, { useState, useMemo, useRef, useEffect, useCallback } from 'react';
import {
  ScanLine,
  Camera,
  ClipboardCheck,
  Download,
  FileSpreadsheet,
  Plus,
  Minus,
  Trash2,
  Save,
  Loader2,
  Search,
  RefreshCw,
  Zap,
  Layers,
  Check,
  X,
  History,
  Database,
} from 'lucide-react';
import * as XLSX from 'xlsx';
import { Product } from '../../lib/db';
import { auth } from '../../lib/firebase';
import { normalizeBarcode } from '../../lib/busyParser';
import {
  buildStockLookupIndex,
  upsertStockCountItem,
  mergeStockCountSessions,
  buildBusyStockExportRows,
  type CompactBusyItem,
  type StockCountEntry,
  type StockCountSessionRecord,
} from '../../lib/stockOpsHelpers';
import CameraBarcodeScannerModal from './CameraBarcodeScannerModal';

interface StockCountTabProps {
  products: Product[];
  performer: { uid: string; name: string; email: string; role?: string };
  isSuperAdmin: boolean;
  onToast?: (message: string, type?: 'success' | 'error' | 'warning' | 'info') => void;
}

const DRAFT_KEY = 'balaji_stock_count_draft_v1';
const BUSY_CACHE_KEY = 'balaji_busy_compact_cache_v1';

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

function playCountBeep() {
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
    osc.frequency.value = 1040;
    gain.gain.value = 0.14;
    osc.start();
    osc.stop(ctx.currentTime + 0.08);
  } catch {
    // ignore
  }
}

export default function StockCountTab({
  products,
  performer,
  isSuperAdmin,
  onToast,
}: StockCountTabProps) {
  const [subTab, setSubTab] = useState<'count' | 'sessions'>('count');
  const [scanMode, setScanMode] = useState<'rapid' | 'qty'>('rapid');

  // Local cached Busy Master dictionary (0ms lookup even offline!)
  const [busyItems, setBusyItems] = useState<CompactBusyItem[]>(() => {
    if (typeof window === 'undefined') return [];
    try {
      const raw = localStorage.getItem(BUSY_CACHE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });
  const [syncingBusy, setSyncingBusy] = useState(false);

  const lookupIndex = useMemo(
    () => buildStockLookupIndex(products, busyItems),
    [products, busyItems]
  );

  // Local-first stock count draft (auto-persisted in localStorage on every scan)
  const [items, setItems] = useState<StockCountEntry[]>(() => {
    if (typeof window === 'undefined') return [];
    try {
      const raw = localStorage.getItem(DRAFT_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed?.items) ? parsed.items : [];
    } catch {
      return [];
    }
  });
  const [sessionTitle, setSessionTitle] = useState<string>(() => {
    if (typeof window === 'undefined') return '';
    try {
      const raw = localStorage.getItem(DRAFT_KEY);
      if (!raw) return '';
      const parsed = JSON.parse(raw);
      return typeof parsed?.title === 'string' ? parsed.title : '';
    } catch {
      return '';
    }
  });
  const [sessionRemark, setSessionRemark] = useState<string>(() => {
    if (typeof window === 'undefined') return '';
    try {
      const raw = localStorage.getItem(DRAFT_KEY);
      if (!raw) return '';
      const parsed = JSON.parse(raw);
      return typeof parsed?.remark === 'string' ? parsed.remark : '';
    } catch {
      return '';
    }
  });

  // Scanner & Qty input states
  const [barcodeInput, setBarcodeInput] = useState('');
  const [pendingQtyBarcode, setPendingQtyBarcode] = useState<string | null>(null);
  const [qtyInput, setQtyInput] = useState('1');
  const [searchFilter, setSearchFilter] = useState('');
  const [addBPrefixOnExport, setAddBPrefixOnExport] = useState(false);
  const [lastScannedBanner, setLastScannedBanner] = useState<string | null>(null);
  const [isCameraOpen, setIsCameraOpen] = useState(false);
  const [savingSession, setSavingSession] = useState(false);

  // Saved server sessions & multi-session merge
  const [savedSessions, setSavedSessions] = useState<StockCountSessionRecord[]>([]);
  const [loadingSessions, setLoadingSessions] = useState(false);
  const [selectedSessionIds, setSelectedSessionIds] = useState<string[]>([]);

  const barcodeInputRef = useRef<HTMLInputElement | null>(null);
  const qtyInputRef = useRef<HTMLInputElement | null>(null);

  // Persist local draft immediately on every edit
  useEffect(() => {
    try {
      localStorage.setItem(
        DRAFT_KEY,
        JSON.stringify({ items, title: sessionTitle, remark: sessionRemark })
      );
    } catch {
      // ignore quota errors
    }
  }, [items, sessionTitle, sessionRemark]);

  const syncBusyDictionary = useCallback(
    async (silent = false) => {
      if (!silent) setSyncingBusy(true);
      try {
        const headers = await getAuthHeaders();
        const res = await fetch('/api/db/barcode-master?compact=true', {
          credentials: 'same-origin',
          headers,
        });
        if (res.ok) {
          const json = await res.json().catch(() => ({}));
          if (json.success && Array.isArray(json.items)) {
            setBusyItems(json.items);
            try {
              localStorage.setItem(BUSY_CACHE_KEY, JSON.stringify(json.items));
            } catch {
              // ignore quota
            }
            if (!silent) {
              onToast?.(`Synced ${json.items.length} Busy barcodes locally!`, 'success');
            }
          }
        }
      } catch {
        if (!silent) onToast?.('Could not sync Busy master (offline mode active).', 'warning');
      } finally {
        if (!silent) setSyncingBusy(false);
      }
    },
    [onToast]
  );

  const fetchSavedSessions = useCallback(async () => {
    setLoadingSessions(true);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/db/stock-counts', {
        credentials: 'same-origin',
        headers,
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok && json.success && Array.isArray(json.sessions)) {
        setSavedSessions(json.sessions);
      }
    } catch {
      // ignore offline
    } finally {
      setLoadingSessions(false);
    }
  }, []);

  // Silently hydrate compact Busy dictionary in background on first mount
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const headers = await getAuthHeaders();
        const res = await fetch('/api/db/barcode-master?compact=true', {
          credentials: 'same-origin',
          headers,
        });
        if (!active || !res.ok) return;
        const json = await res.json().catch(() => ({}));
        if (active && json.success && Array.isArray(json.items)) {
          setBusyItems(json.items);
          try {
            localStorage.setItem(BUSY_CACHE_KEY, JSON.stringify(json.items));
          } catch {
            // ignore
          }
        }
      } catch {
        // ignore offline
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const applyScannedBarcode = useCallback(
    (raw: string, customQty?: number) => {
      const clean = normalizeBarcode(raw);
      if (!clean) return;

      if (scanMode === 'qty' && customQty === undefined) {
        setPendingQtyBarcode(clean);
        setQtyInput('');
        setBarcodeInput('');
        playCountBeep();
        setTimeout(() => qtyInputRef.current?.focus(), 20);
        return;
      }

      const qtyToAdd = customQty !== undefined ? customQty : 1;
      setItems((prev) => {
        const { items: nextItems, entry } = upsertStockCountItem(
          prev,
          clean,
          lookupIndex,
          qtyToAdd,
          'increment'
        );
        if (entry) {
          setLastScannedBanner(`${entry.barcode} • ${entry.nameEn} → ${entry.count} ${entry.unit}`);
        }
        return nextItems;
      });
      playCountBeep();
      setBarcodeInput('');
      setPendingQtyBarcode(null);
      setTimeout(() => barcodeInputRef.current?.focus(), 20);
    },
    [scanMode, lookupIndex]
  );

  const handleConfirmPendingQty = (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingQtyBarcode) return;
    const parsed = parseInt(qtyInput, 10);
    const qty = Number.isFinite(parsed) && parsed > 0 ? parsed : 1;
    applyScannedBarcode(pendingQtyBarcode, qty);
  };

  const handleStepCount = (barcode: string, delta: number) => {
    setItems((prev) =>
      prev.map((it) =>
        it.barcode === barcode
          ? {
              ...it,
              count: Math.max(0, it.count + delta),
              lastScannedAt: new Date().toISOString(),
            }
          : it
      )
    );
  };

  const handleSetCount = (barcode: string, rawVal: string) => {
    const parsed = parseInt(rawVal, 10);
    const safeVal = Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
    setItems((prev) =>
      prev.map((it) =>
        it.barcode === barcode
          ? { ...it, count: safeVal, lastScannedAt: new Date().toISOString() }
          : it
      )
    );
  };

  const handleSetItemRemark = (barcode: string, remark: string) => {
    setItems((prev) => prev.map((it) => (it.barcode === barcode ? { ...it, remark } : it)));
  };

  const handleExportRows = (
    exportItems: StockCountEntry[],
    format: 'xlsx' | 'csv',
    fileBaseName: string,
    countedByLabel: string
  ) => {
    if (exportItems.length === 0) {
      onToast?.('No counted items to export.', 'warning');
      return;
    }

    const rows = buildBusyStockExportRows(exportItems, {
      addBPrefix: addBPrefixOnExport,
      countedBy: countedByLabel,
    });
    const worksheet = XLSX.utils.json_to_sheet(rows);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Stock Count');

    const safeFile = fileBaseName.replace(/[^a-zA-Z0-9_-]+/g, '_');
    if (format === 'csv') {
      XLSX.writeFile(workbook, `${safeFile}.csv`, { bookType: 'csv' });
    } else {
      XLSX.writeFile(workbook, `${safeFile}.xlsx`);
    }
    onToast?.(
      `Exported ${exportItems.length} barcodes (${exportItems.reduce((s, i) => s + i.count, 0)} pcs) as .${format.toUpperCase()}!`,
      'success'
    );
  };

  const handleSaveSessionToServer = async () => {
    if (items.length === 0) return;
    setSavingSession(true);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/db/stock-counts', {
        method: 'POST',
        credentials: 'same-origin',
        headers,
        body: JSON.stringify({
          title:
            sessionTitle.trim() ||
            `Stock Count — ${new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}`,
          remark: sessionRemark.trim(),
          items,
          performer,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Failed to save stock count session.');
      }
      onToast?.('Stock count session saved to server history!', 'success');
      await fetchSavedSessions();
    } catch (err: unknown) {
      onToast?.(
        err instanceof Error ? err.message : 'Failed to save session.',
        'error'
      );
    } finally {
      setSavingSession(false);
    }
  };

  const handleDeleteSession = async (id: string) => {
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/db/stock-counts?id=${encodeURIComponent(id)}`, {
        method: 'DELETE',
        credentials: 'same-origin',
        headers,
      });
      if (res.ok) {
        setSavedSessions((prev) => prev.filter((s) => s.id !== id));
        setSelectedSessionIds((prev) => prev.filter((sid) => sid !== id));
        onToast?.('Deleted saved session.', 'info');
      }
    } catch {
      onToast?.('Failed to delete session.', 'error');
    }
  };

  const handleMergeExportSelected = (format: 'xlsx' | 'csv') => {
    const picked = savedSessions.filter((s) => selectedSessionIds.includes(s.id));
    if (picked.length === 0) return;
    const merged = mergeStockCountSessions(picked);
    const label = picked.map((s) => s.countedByName).filter(Boolean).join(', ');
    handleExportRows(
      merged,
      format,
      `Balaji_Merged_Stock_${new Date().toISOString().slice(0, 10)}`,
      label
    );
  };

  const filteredItems = useMemo(() => {
    const q = normalizeBarcode(searchFilter).toLowerCase();
    if (!q) return items;
    return items.filter(
      (it) =>
        it.barcode.toLowerCase().includes(q) ||
        it.nameEn.toLowerCase().includes(q) ||
        it.category.toLowerCase().includes(q) ||
        it.location.toLowerCase().includes(q)
    );
  }, [items, searchFilter]);

  const totalSkus = items.length;
  const totalPcs = useMemo(() => items.reduce((s, it) => s + it.count, 0), [items]);
  const unmatchedCount = useMemo(
    () => items.filter((it) => it.source === 'unmatched').length,
    [items]
  );

  const pendingQtyLookup = pendingQtyBarcode
    ? lookupIndex.get(pendingQtyBarcode.toLowerCase()) || null
    : null;

  return (
    <div className="space-y-5 text-left">
      {/* Header & Sub-Tabs */}
      <div className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-3xl p-5 shadow-xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20 flex items-center justify-center flex-shrink-0">
              <ClipboardCheck className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-base sm:text-lg font-black text-slate-900 dark:text-white leading-tight">
                  Physical Stock Count (Busy Sync)
                </h2>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 text-[10px] font-black">
                  <Zap className="w-3 h-3" />
                  Offline-Safe Local Speed
                </span>
              </div>
              <p className="text-xs font-semibold text-slate-500 dark:text-zinc-400 mt-0.5">
                Scan barcode → enter pcs count → export clean Excel/CSV directly for Busy reconciliation
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 bg-slate-100 dark:bg-zinc-950 p-1 rounded-2xl border border-slate-200 dark:border-zinc-800">
            <button
              type="button"
              onClick={() => setSubTab('count')}
              className={`px-3 py-2 rounded-xl text-xs font-black transition-all cursor-pointer flex items-center gap-1.5 ${
                subTab === 'count'
                  ? 'bg-white dark:bg-zinc-800 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-500 hover:text-slate-800 dark:text-zinc-400'
              }`}
            >
              <ScanLine className="w-3.5 h-3.5" />
              <span>Live Count</span>
              {totalPcs > 0 && (
                <span className="px-1.5 py-0.5 rounded-full bg-emerald-600 text-white text-[10px]">
                  {totalPcs}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                setSubTab('sessions');
                fetchSavedSessions();
              }}
              className={`px-3 py-2 rounded-xl text-xs font-black transition-all cursor-pointer flex items-center gap-1.5 ${
                subTab === 'sessions'
                  ? 'bg-white dark:bg-zinc-800 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-500 hover:text-slate-800 dark:text-zinc-400'
              }`}
            >
              <History className="w-3.5 h-3.5" />
              <span>Saved &amp; Merge</span>
            </button>
          </div>
        </div>

        {/* Live KPI Summary Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          <div className="p-3 rounded-2xl bg-slate-50 dark:bg-zinc-950 border border-slate-200/80 dark:border-zinc-800">
            <p className="text-[10px] font-black uppercase text-slate-400">Unique Barcodes</p>
            <p className="text-xl font-black text-slate-900 dark:text-white tabular-nums mt-0.5">
              {totalSkus}
            </p>
          </div>
          <div className="p-3 rounded-2xl bg-emerald-50/70 dark:bg-emerald-950/20 border border-emerald-200/80 dark:border-emerald-800/40">
            <p className="text-[10px] font-black uppercase text-emerald-700 dark:text-emerald-400">
              Total Pieces (Pcs)
            </p>
            <p className="text-xl font-black text-emerald-700 dark:text-emerald-300 tabular-nums mt-0.5">
              {totalPcs}
            </p>
          </div>
          <div className="p-3 rounded-2xl bg-slate-50 dark:bg-zinc-950 border border-slate-200/80 dark:border-zinc-800">
            <p className="text-[10px] font-black uppercase text-slate-400">Local Dictionary</p>
            <div className="flex items-center justify-between mt-0.5">
              <p className="text-base font-black text-slate-800 dark:text-zinc-200 tabular-nums">
                {lookupIndex.size}
              </p>
              <button
                type="button"
                onClick={() => syncBusyDictionary(false)}
                disabled={syncingBusy}
                className="text-[10px] font-black text-[#5d51e8] hover:underline flex items-center gap-1 cursor-pointer"
                title="Refresh Busy Barcode Master cache"
              >
                <RefreshCw className={`w-3 h-3 ${syncingBusy ? 'animate-spin' : ''}`} />
                <span>Sync</span>
              </button>
            </div>
          </div>
          <div className="p-3 rounded-2xl bg-slate-50 dark:bg-zinc-950 border border-slate-200/80 dark:border-zinc-800">
            <p className="text-[10px] font-black uppercase text-slate-400">Unmatched Tags</p>
            <p className="text-xl font-black text-amber-600 dark:text-amber-400 tabular-nums mt-0.5">
              {unmatchedCount}
            </p>
          </div>
        </div>
      </div>

      {/* ── SUB-TAB 1: LIVE FAST LOCAL COUNTING ── */}
      {subTab === 'count' && (
        <div className="space-y-4">
          {/* Scanner Bar + Counting Mode Toggle */}
          <div className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-3xl p-4 sm:p-5 space-y-3.5 shadow-xs">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="inline-flex items-center bg-slate-100 dark:bg-zinc-950 p-1 rounded-xl border border-slate-200 dark:border-zinc-800 self-start">
                <button
                  type="button"
                  onClick={() => {
                    setScanMode('rapid');
                    setPendingQtyBarcode(null);
                  }}
                  className={`px-3 py-1.5 rounded-lg text-[11px] font-black cursor-pointer transition-all ${
                    scanMode === 'rapid'
                      ? 'bg-emerald-600 text-white shadow-xs'
                      : 'text-slate-500 dark:text-zinc-400'
                  }`}
                >
                  ⚡ Rapid +1 Scan
                </button>
                <button
                  type="button"
                  onClick={() => setScanMode('qty')}
                  className={`px-3 py-1.5 rounded-lg text-[11px] font-black cursor-pointer transition-all ${
                    scanMode === 'qty'
                      ? 'bg-[#5d51e8] text-white shadow-xs'
                      : 'text-slate-500 dark:text-zinc-400'
                  }`}
                >
                  🔢 Scan → Enter Qty
                </button>
              </div>

              <button
                type="button"
                onClick={() => setIsCameraOpen(true)}
                className="px-4 py-2.5 rounded-xl bg-gradient-to-r from-[#5d51e8] to-indigo-600 hover:from-[#4b3fd3] hover:to-indigo-700 text-white text-xs font-black flex items-center justify-center gap-1.5 shadow-md shadow-[#5d51e8]/20 cursor-pointer active:scale-95 transition-all"
              >
                <Camera className="w-4 h-4" />
                <span>
                  {scanMode === 'rapid' ? 'Continuous Camera Scan' : 'Scan with Camera'}
                </span>
              </button>
            </div>

            {/* Barcode Input OR Pending Qty Entry */}
            {pendingQtyBarcode ? (
              <form
                onSubmit={handleConfirmPendingQty}
                className="p-3.5 rounded-2xl bg-indigo-50 dark:bg-indigo-950/30 border-2 border-[#5d51e8] flex flex-col sm:flex-row sm:items-center gap-3 animate-in fade-in duration-100"
              >
                <div className="flex-1 min-w-0">
                  <p className="text-[10px] font-black uppercase text-[#5d51e8]">
                    Enter Physical Pieces for Barcode: {pendingQtyBarcode}
                  </p>
                  <p className="text-sm font-black text-slate-900 dark:text-white truncate">
                    {pendingQtyLookup?.nameEn || `Unmatched Item (${pendingQtyBarcode})`}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    ref={qtyInputRef}
                    type="number"
                    min={1}
                    inputMode="numeric"
                    value={qtyInput}
                    onChange={(e) => setQtyInput(e.target.value)}
                    placeholder="Qty Pcs"
                    className="w-28 px-3.5 py-2.5 rounded-xl bg-white dark:bg-zinc-900 border-2 border-[#5d51e8] text-base font-black text-slate-900 dark:text-white text-center outline-none"
                  />
                  <button
                    type="submit"
                    className="px-5 py-2.5 rounded-xl bg-[#5d51e8] hover:bg-[#4b3fd3] text-white text-xs font-black cursor-pointer"
                  >
                    Add Pcs
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPendingQtyBarcode(null);
                      setTimeout(() => barcodeInputRef.current?.focus(), 20);
                    }}
                    className="p-2.5 rounded-xl bg-white/80 dark:bg-zinc-800 text-slate-500 cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </form>
            ) : (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  applyScannedBarcode(barcodeInput);
                }}
                className="flex items-center gap-2"
              >
                <div className="flex-1 flex items-center gap-2 bg-slate-50 dark:bg-zinc-950 border-2 border-slate-200 dark:border-zinc-800 focus-within:border-emerald-500 rounded-2xl px-3.5 py-2.5 transition-colors">
                  <ScanLine className="w-4 h-4 text-emerald-600 flex-shrink-0" />
                  <input
                    ref={barcodeInputRef}
                    type="text"
                    autoFocus
                    value={barcodeInput}
                    onChange={(e) => setBarcodeInput(e.target.value)}
                    placeholder={
                      scanMode === 'rapid'
                        ? 'Scan barcode (+1 per beep, auto-strips B)...'
                        : 'Scan barcode then type Qty + Enter...'
                    }
                    className="w-full bg-transparent text-sm font-bold text-slate-900 dark:text-white placeholder-slate-400 outline-none"
                  />
                </div>
                <button
                  type="submit"
                  className="px-5 py-3 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black cursor-pointer active:scale-95 transition-all"
                >
                  {scanMode === 'rapid' ? '+1 Add' : 'Next →'}
                </button>
              </form>
            )}

            {lastScannedBanner && (
              <div className="px-3.5 py-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/40 text-emerald-700 dark:text-emerald-300 text-xs font-black flex items-center gap-2">
                <Check className="w-4 h-4 flex-shrink-0" />
                <span className="truncate">Last Scanned: {lastScannedBanner}</span>
              </div>
            )}
          </div>

          {/* Export & Session Actions Bar */}
          <div className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-3xl p-4 sm:p-5 space-y-3 shadow-xs">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <input
                type="text"
                value={sessionTitle}
                onChange={(e) => setSessionTitle(e.target.value)}
                placeholder="Session Name (e.g. Godown Floor 1 — 19 Dec)"
                className="px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 text-xs font-bold text-slate-900 dark:text-white outline-none focus:border-[#5d51e8]"
              />
              <input
                type="text"
                value={sessionRemark}
                onChange={(e) => setSessionRemark(e.target.value)}
                placeholder="Session Remark (optional)"
                className="px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 text-xs font-bold text-slate-900 dark:text-white outline-none focus:border-[#5d51e8]"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2.5 pt-1">
              <label className="inline-flex items-center gap-2 text-xs font-bold text-slate-600 dark:text-zinc-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={addBPrefixOnExport}
                  onChange={(e) => setAddBPrefixOnExport(e.target.checked)}
                  className="accent-[#5d51e8]"
                />
                <span>Add &apos;B&apos; prefix in export (if Busy template needs B37914)</span>
              </label>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={items.length === 0}
                  onClick={() =>
                    handleExportRows(
                      items,
                      'xlsx',
                      sessionTitle || `Balaji_Stock_Count_${new Date().toISOString().slice(0, 10)}`,
                      performer.name
                    )
                  }
                  className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white text-xs font-black flex items-center gap-1.5 shadow-md shadow-emerald-600/20 cursor-pointer"
                >
                  <FileSpreadsheet className="w-4 h-4" />
                  <span>Export Busy Excel (.xlsx)</span>
                </button>

                <button
                  type="button"
                  disabled={items.length === 0}
                  onClick={() =>
                    handleExportRows(
                      items,
                      'csv',
                      sessionTitle || `Balaji_Stock_Count_${new Date().toISOString().slice(0, 10)}`,
                      performer.name
                    )
                  }
                  className="px-3.5 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 disabled:opacity-40 text-slate-800 dark:text-white text-xs font-black flex items-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>CSV</span>
                </button>

                <button
                  type="button"
                  disabled={items.length === 0 || savingSession}
                  onClick={handleSaveSessionToServer}
                  className="px-4 py-2.5 rounded-xl bg-[#5d51e8] hover:bg-[#4b3fd3] disabled:opacity-40 text-white text-xs font-black flex items-center gap-1.5 cursor-pointer"
                >
                  {savingSession ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Save className="w-3.5 h-3.5" />
                  )}
                  <span>Save Session</span>
                </button>

                {items.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      if (
                        window.confirm(
                          'Clear all locally counted items? Make sure you exported or saved the session first.'
                        )
                      ) {
                        setItems([]);
                        setSessionTitle('');
                        setSessionRemark('');
                        setLastScannedBanner(null);
                      }
                    }}
                    className="px-3 py-2.5 rounded-xl bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/30 text-rose-600 dark:text-rose-300 text-xs font-black cursor-pointer"
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Counted Items Live Table */}
          <div className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-3xl overflow-hidden shadow-xs">
            <div className="p-4 border-b border-slate-100 dark:border-zinc-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <h3 className="text-sm font-black text-slate-900 dark:text-white">
                Counted Items ({filteredItems.length})
              </h3>
              <div className="flex items-center gap-2 bg-slate-50 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 rounded-xl px-3 py-1.5 sm:w-64">
                <Search className="w-3.5 h-3.5 text-slate-400" />
                <input
                  type="text"
                  value={searchFilter}
                  onChange={(e) => setSearchFilter(e.target.value)}
                  placeholder="Filter barcode / name..."
                  className="w-full bg-transparent text-xs font-bold text-slate-900 dark:text-white outline-none"
                />
              </div>
            </div>

            {filteredItems.length === 0 ? (
              <div className="p-10 text-center space-y-2">
                <Database className="w-8 h-8 text-slate-300 dark:text-zinc-700 mx-auto" />
                <p className="text-sm font-black text-slate-600 dark:text-zinc-300">
                  No barcodes counted yet
                </p>
                <p className="text-xs font-semibold text-slate-400">
                  Start scanning above — every count saves locally in real time.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-zinc-800 max-h-[480px] overflow-y-auto">
                {filteredItems.map((it) => (
                  <div
                    key={it.barcode}
                    className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/70 dark:hover:bg-zinc-950/40 transition-colors"
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="px-2 py-0.5 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-950 text-xs font-black font-mono">
                          {it.barcode}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-md text-[9px] font-black uppercase ${
                            it.source === 'catalog'
                              ? 'bg-indigo-500/15 text-indigo-600 dark:text-indigo-300'
                              : it.source === 'busy'
                                ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                          }`}
                        >
                          {it.source === 'catalog'
                            ? 'Catalog'
                            : it.source === 'busy'
                              ? 'Busy Master'
                              : 'Unmatched'}
                        </span>
                        <p className="text-xs sm:text-sm font-black text-slate-900 dark:text-white truncate">
                          {it.nameEn}
                        </p>
                      </div>
                      <p className="text-[11px] font-bold text-slate-500 dark:text-zinc-400">
                        {it.category}
                        {it.brand ? ` • ${it.brand}` : ''}
                        {it.price > 0 ? ` • ₹${it.price.toLocaleString('en-IN')}` : ''}
                        {it.location ? ` • Rack: ${it.location}` : ''}
                      </p>
                    </div>

                    <div className="flex items-center gap-2 flex-wrap sm:flex-nowrap">
                      <input
                        type="text"
                        value={it.remark}
                        onChange={(e) => handleSetItemRemark(it.barcode, e.target.value)}
                        placeholder="Note..."
                        className="w-28 sm:w-32 px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 text-[11px] font-bold text-slate-800 dark:text-zinc-200 outline-none focus:border-[#5d51e8]"
                      />

                      <div className="flex items-center gap-1 bg-slate-100 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 rounded-xl p-1">
                        <button
                          type="button"
                          onClick={() => handleStepCount(it.barcode, -1)}
                          className="w-7 h-7 rounded-lg bg-white dark:bg-zinc-900 hover:bg-slate-200 text-slate-700 dark:text-white flex items-center justify-center cursor-pointer"
                        >
                          <Minus className="w-3.5 h-3.5" />
                        </button>
                        <input
                          type="number"
                          min={0}
                          inputMode="numeric"
                          value={it.count}
                          onChange={(e) => handleSetCount(it.barcode, e.target.value)}
                          className="w-14 text-center bg-transparent text-sm font-black text-slate-900 dark:text-white outline-none tabular-nums"
                        />
                        <button
                          type="button"
                          onClick={() => handleStepCount(it.barcode, 1)}
                          className="w-7 h-7 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white flex items-center justify-center cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      <button
                        type="button"
                        onClick={() =>
                          setItems((prev) => prev.filter((x) => x.barcode !== it.barcode))
                        }
                        className="p-1.5 text-slate-400 hover:text-rose-600 cursor-pointer"
                        title="Remove row"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── SUB-TAB 2: SAVED SESSIONS & MULTI-SESSION MERGE ── */}
      {subTab === 'sessions' && (
        <div className="space-y-4">
          <div className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-3xl p-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-black text-slate-900 dark:text-white">
                Saved Stock Count Sessions ({savedSessions.length})
              </h3>
              <p className="text-[11px] font-bold text-slate-400">
                Select multiple floor/staff sessions to merge &amp; sum Pcs per barcode for Busy!
              </p>
            </div>
            <div className="flex items-center gap-2">
              {selectedSessionIds.length > 0 && (
                <button
                  type="button"
                  onClick={() => handleMergeExportSelected('xlsx')}
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black flex items-center gap-1.5 cursor-pointer shadow-md"
                >
                  <Layers className="w-4 h-4" />
                  <span>Merge &amp; Export ({selectedSessionIds.length}) .xlsx</span>
                </button>
              )}
              <button
                type="button"
                onClick={fetchSavedSessions}
                className="px-3 py-2 rounded-xl bg-slate-100 dark:bg-zinc-800 text-xs font-black text-slate-700 dark:text-zinc-200 flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingSessions ? 'animate-spin' : ''}`} />
                <span>Refresh</span>
              </button>
            </div>
          </div>

          {savedSessions.length === 0 ? (
            <div className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-3xl p-10 text-center text-xs font-bold text-slate-400">
              No saved stock count sessions yet. Save a count session from the Live Count tab.
            </div>
          ) : (
            <div className="space-y-2.5">
              {savedSessions.map((sess) => {
                const isSelected = selectedSessionIds.includes(sess.id);
                return (
                  <div
                    key={sess.id}
                    className={`bg-white dark:bg-zinc-900 border rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-all ${
                      isSelected
                        ? 'border-emerald-500 ring-2 ring-emerald-500/20'
                        : 'border-slate-200 dark:border-zinc-800'
                    }`}
                  >
                    <label className="flex items-start gap-3 cursor-pointer flex-1 min-w-0">
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() =>
                          setSelectedSessionIds((prev) =>
                            prev.includes(sess.id)
                              ? prev.filter((id) => id !== sess.id)
                              : [...prev, sess.id]
                          )
                        }
                        className="mt-1 accent-emerald-600"
                      />
                      <div className="min-w-0">
                        <p className="text-sm font-black text-slate-900 dark:text-white truncate">
                          {sess.title}
                        </p>
                        <p className="text-[11px] font-bold text-slate-500">
                          {sess.totalSkus} barcodes •{' '}
                          <span className="text-emerald-600 dark:text-emerald-400 font-black">
                            {sess.totalPcs} Pcs
                          </span>{' '}
                          • By {sess.countedByName} •{' '}
                          {new Date(sess.createdAt).toLocaleString('en-IN')}
                        </p>
                        {sess.remark && (
                          <p className="text-[11px] font-semibold text-slate-400 mt-0.5">
                            Remark: {sess.remark}
                          </p>
                        )}
                      </div>
                    </label>

                    <div className="flex items-center gap-2 flex-shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          handleExportRows(sess.items, 'xlsx', sess.title, sess.countedByName)
                        }
                        className="px-3 py-2 rounded-xl bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300 text-xs font-black flex items-center gap-1 cursor-pointer"
                      >
                        <FileSpreadsheet className="w-3.5 h-3.5" />
                        <span>.xlsx</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          handleExportRows(sess.items, 'csv', sess.title, sess.countedByName)
                        }
                        className="px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-zinc-800 text-slate-700 dark:text-zinc-200 text-xs font-black cursor-pointer"
                      >
                        .csv
                      </button>
                      {isSuperAdmin && (
                        <button
                          type="button"
                          onClick={() => handleDeleteSession(sess.id)}
                          className="p-2 rounded-xl text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer"
                          title="Delete saved session"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Camera Scanner Modal (Continuous Mode in Rapid +1, Single Shot in Qty Mode) */}
      <CameraBarcodeScannerModal
        isOpen={isCameraOpen}
        onClose={() => setIsCameraOpen(false)}
        continuous={scanMode === 'rapid'}
        continuousStatus={lastScannedBanner}
        onDetected={(code) => applyScannedBarcode(code)}
      />
    </div>
  );
}
