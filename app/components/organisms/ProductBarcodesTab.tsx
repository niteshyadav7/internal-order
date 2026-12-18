'use client';

import React, { useState, useMemo, useRef, useEffect } from 'react';
import { 
  Barcode, 
  Search, 
  Printer, 
  Download, 
  Copy, 
  Check, 
  QrCode, 
  ExternalLink, 
  SlidersHorizontal, 
  Tag, 
  Layers, 
  MapPin, 
  RefreshCw, 
  X, 
  AlertCircle, 
  Package, 
  ScanLine,
  CheckSquare,
  Square,
  Camera
} from 'lucide-react';
import { Product, ProductVariant, getPriceRange } from '../../lib/db';
import { BarcodeSvg, downloadBarcodeSvg } from '../../lib/barcode';
import { normalizeBarcode } from '../../lib/busyParser';
import Button from '../atoms/Button';
import Loader from '../atoms/Loader';
import CameraBarcodeScannerModal from './CameraBarcodeScannerModal';

interface ProductBarcodesTabProps {
  products: Product[];
  categories?: string[];
  priceRangePct?: number;
  loading?: boolean;
}

interface PrintableLabelItem {
  id: string;
  uniqueKey: string;
  name: string;
  code: string;
  hasCode: boolean;
  design: string;
  price: string;
  unit: string;
  location: string;
  category: string;
  imageUrl?: string;
  isVariant?: boolean;
  variantName?: string;
}

export default function ProductBarcodesTab({
  products,
  categories = [],
  priceRangePct = 0,
  loading = false,
}: ProductBarcodesTabProps) {
  // Search & Filter States
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('All');
  const [viewLevel, setViewLevel] = useState<'product' | 'variant'>('product');
  const [codeFilter, setCodeFilter] = useState<'all' | 'with-code' | 'missing-code'>('all');
  
  // Selection for bulk printing
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const [printQuantities, setPrintQuantities] = useState<Record<string, number>>({});
  
  // Print Modal & Label format
  const [isPrintModalOpen, setIsPrintModalOpen] = useState(false);
  const [labelSize, setLabelSize] = useState<'thermal-50x30' | 'thermal-50x25' | 'a4-sheet'>('thermal-50x30');
  
  // Copied indicator
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Scanner Gun & Camera Scanner State
  const [scannerInput, setScannerInput] = useState('');
  const [scannedMatch, setScannedMatch] = useState<PrintableLabelItem | null>(null);
  const [isCameraOpen, setIsCameraOpen] = useState(false);
  const scannerInputRef = useRef<HTMLInputElement | null>(null);

  // Derive flat list of barcode label items (Product level vs Variant level)
  const labelItems = useMemo<PrintableLabelItem[]>(() => {
    const list: PrintableLabelItem[] = [];

    products.forEach((product) => {
      const hasRealProductCode = Boolean(product.code && product.code.trim().length > 0);
      const prodCode = product.code?.trim() || product.id || 'N/A';
      const prodPrice = getPriceRange(
        product.price, 
        product.priceRangePct ?? priceRangePct, 
        product.minPrice, 
        product.maxPrice
      );

      const productId = product.id || '';

      if (viewLevel === 'product') {
        list.push({
          id: productId,
          uniqueKey: `prod-${productId || prodCode}`,
          name: product.nameEn,
          code: prodCode,
          hasCode: hasRealProductCode,
          design: product.design?.trim() || 'Standard',
          price: prodPrice,
          unit: product.unit || 'Pcs',
          location: product.location?.trim() || 'Surat Hub',
          category: product.category,
          imageUrl: product.images?.[0]?.url || product.imageUrl,
          isVariant: false,
        });
      } else {
        // Variant / Design Level: expand into separate labels for each active variant
        const activeVariants = (product.variants || []).filter(v => v.inStock !== false && !v.isAbandoned);
        
        if (activeVariants.length > 0) {
          activeVariants.forEach((v, vIdx) => {
            const varCode = v.designNo?.trim() 
              ? `${prodCode}-${v.designNo.trim()}` 
              : `${prodCode}-${v.name.trim()}`;

            const varLocation = v.location?.trim() || product.location?.trim() || 'Surat Hub';
            const varDesign = v.designNo?.trim() || v.name?.trim() || product.design?.trim() || `Design #${vIdx + 1}`;
            const varImg = (v.imageIndex !== undefined && product.images?.[v.imageIndex]?.url) 
              || product.images?.[0]?.url 
              || product.imageUrl;

            list.push({
              id: productId,
              uniqueKey: `var-${productId}-${v.id || vIdx}`,
              name: product.nameEn,
              code: varCode,
              hasCode: hasRealProductCode,
              design: varDesign,
              price: prodPrice,
              unit: product.unit || 'Pcs',
              location: varLocation,
              category: product.category,
              imageUrl: varImg,
              isVariant: true,
              variantName: v.name,
            });
          });
        } else {
          // If product has no variants, include the base product
          list.push({
            id: productId,
            uniqueKey: `prod-${productId || prodCode}`,
            name: product.nameEn,
            code: prodCode,
            hasCode: hasRealProductCode,
            design: product.design?.trim() || 'Standard',
            price: prodPrice,
            unit: product.unit || 'Pcs',
            location: product.location?.trim() || 'Surat Hub',
            category: product.category,
            imageUrl: product.images?.[0]?.url || product.imageUrl,
            isVariant: false,
          });
        }
      }
    });

    return list;
  }, [products, viewLevel, priceRangePct]);

  // Filtered label items based on search and filters
  const filteredLabels = useMemo(() => {
    return labelItems.filter(item => {
      const q = searchQuery.toLowerCase().trim();
      const matchesSearch = !q ||
        item.name.toLowerCase().includes(q) ||
        item.code.toLowerCase().includes(q) ||
        item.design.toLowerCase().includes(q) ||
        item.location.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q);

      const matchesCategory = selectedCategory === 'All' ||
        item.category.toLowerCase() === selectedCategory.toLowerCase();

      const matchesCodeStatus = codeFilter === 'all' ||
        (codeFilter === 'with-code' && item.hasCode) ||
        (codeFilter === 'missing-code' && !item.hasCode);

      return matchesSearch && matchesCategory && matchesCodeStatus;
    });
  }, [labelItems, searchQuery, selectedCategory, codeFilter]);

  // Lookup helper shared by Hardware Scanner Gun and Phone Camera Scanner
  const processScannedCode = (rawTerm: string) => {
    const term = normalizeBarcode(rawTerm);
    if (!term) return;

    const normalizedTerm = term.toLowerCase().replace(/[^a-z0-9]/g, '');

    // Find match by exact code, normalized (without leading B) code, base code prefix, or product name
    const match = labelItems.find((item) => {
      const itemClean = normalizeBarcode(item.code);
      const itemCodeLower = itemClean.toLowerCase();
      const itemCodeNorm = itemCodeLower.replace(/[^a-z0-9]/g, '');
      return (
        itemCodeLower === term.toLowerCase() ||
        itemCodeNorm === normalizedTerm ||
        term.toLowerCase().startsWith(`${itemCodeLower}-`) ||
        item.name.toLowerCase() === term.toLowerCase()
      );
    });

    if (match) {
      setScannedMatch(match);
      setSearchQuery(match.code);
      // Play gentle success beep via Web Audio API if supported
      try {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (AudioCtx) {
          const ctx = new AudioCtx();
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.frequency.value = 880;
          gain.gain.value = 0.15;
          osc.start();
          osc.stop(ctx.currentTime + 0.12);
        }
      } catch {
        // ignore audio errors
      }
    } else {
      setScannedMatch(null);
      setSearchQuery(term);
    }
    setScannerInput('');
  };

  // Handle Scanner Gun input
  const handleScannerKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      processScannedCode(scannerInput);
    }
  };

  // Toggle selection
  const toggleSelect = (key: string) => {
    setSelectedKeys(prev => {
      const next = new Set(prev);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
  };

  const handleSelectAll = () => {
    if (selectedKeys.size === filteredLabels.length) {
      setSelectedKeys(new Set());
    } else {
      setSelectedKeys(new Set(filteredLabels.map(i => i.uniqueKey)));
    }
  };

  // Quantity updates
  const setQuantity = (key: string, qty: number) => {
    const val = Math.max(1, Math.min(qty, 100));
    setPrintQuantities(prev => ({ ...prev, [key]: val }));
  };

  // Copy code or link
  const handleCopy = (text: string, key: string) => {
    if (navigator.clipboard) {
      navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 2000);
    }
  };

  // Prepare items for printing (taking print quantities into account)
  const itemsToPrint = useMemo(() => {
    const targets = selectedKeys.size > 0 
      ? filteredLabels.filter(item => selectedKeys.has(item.uniqueKey))
      : filteredLabels;

    const expanded: PrintableLabelItem[] = [];
    targets.forEach(item => {
      const count = printQuantities[item.uniqueKey] || 1;
      for (let i = 0; i < count; i++) {
        expanded.push(item);
      }
    });
    return expanded;
  }, [filteredLabels, selectedKeys, printQuantities]);

  // Trigger browser print
  const handleTriggerPrint = () => {
    window.print();
  };

  // Summary Metrics
  const totalProductsCount = products.length;
  const productsWithCode = products.filter(p => p.code && p.code.trim().length > 0).length;
  const missingCodeCount = totalProductsCount - productsWithCode;
  const scannablePercent = totalProductsCount > 0 ? Math.round((productsWithCode / totalProductsCount) * 100) : 0;

  if (loading && products.length === 0) {
    return (
      <div className="py-16 flex flex-col items-center justify-center bg-white dark:bg-zinc-900 border border-slate-200/80 dark:border-zinc-800 rounded-3xl shadow-xs">
        <Loader variant="inline" text="Loading product barcodes..." />
      </div>
    );
  }

  return (
    <div className="space-y-6 text-left">
      {/* ── Print Stylesheet for Thermal & Sheet Printing ── */}
      <style jsx global>{`
        @media print {
          /* Hide non-print application UI */
          body * {
            visibility: hidden;
          }
          #barcode-print-container,
          #barcode-print-container * {
            visibility: visible;
          }
          #barcode-print-container {
            position: absolute;
            left: 0;
            top: 0;
            width: 100%;
            margin: 0;
            padding: 0;
            background: white !important;
            color: black !important;
          }

          /* Thermal Label Layout (50mm x 30mm) */
          .print-label-thermal-50x30 {
            width: 50mm !important;
            height: 30mm !important;
            page-break-after: always;
            break-after: page;
            margin: 0 !important;
            padding: 2mm 3mm !important;
            box-sizing: border-box !important;
            border: none !important;
            display: flex !important;
            flex-direction: column !important;
            justify-content: space-between !important;
            align-items: center !important;
            text-align: center !important;
          }

          /* Compact Thermal Label Layout (50mm x 25mm) */
          .print-label-thermal-50x25 {
            width: 50mm !important;
            height: 25mm !important;
            page-break-after: always;
            break-after: page;
            margin: 0 !important;
            padding: 1.5mm 2.5mm !important;
            box-sizing: border-box !important;
            border: none !important;
            display: flex !important;
            flex-direction: column !important;
            justify-content: space-between !important;
            align-items: center !important;
            text-align: center !important;
          }

          /* A4 Sheet Grid Layout */
          .print-sheet-a4 {
            display: grid !important;
            grid-template-columns: repeat(3, 1fr) !important;
            gap: 4mm !important;
            padding: 8mm !important;
            box-sizing: border-box !important;
            width: 210mm !important;
          }
          .print-label-a4 {
            width: 63mm !important;
            height: 33mm !important;
            box-sizing: border-box !important;
            border: 1px dashed #bbb !important;
            padding: 2mm !important;
            display: flex !important;
            flex-direction: column !important;
            justify-content: space-between !important;
            align-items: center !important;
            text-align: center !important;
          }

          @page {
            margin: 0;
          }
        }
      `}</style>

      {/* ── Top Header Metrics & Barcode Gun Scanner Tool ── */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Metric Cards */}
        <div className="lg:col-span-7 grid grid-cols-2 sm:grid-cols-3 gap-3">
          <div className="bg-white dark:bg-zinc-900 border border-slate-200/80 dark:border-zinc-800 rounded-2xl p-4 shadow-xs space-y-1">
            <span className="text-[10px] uppercase font-black tracking-wider text-slate-400">Total Catalog Items</span>
            <div className="flex items-baseline gap-2">
              <span className="text-2xl font-black text-slate-900 dark:text-white">{totalProductsCount}</span>
              <span className="text-xs font-bold text-slate-400">Sarees</span>
            </div>
            <p className="text-[10px] font-semibold text-slate-400 dark:text-zinc-500">Master product entries</p>
          </div>

          <div className="bg-white dark:bg-zinc-900 border border-slate-200/80 dark:border-zinc-800 rounded-2xl p-4 shadow-xs space-y-1">
            <span className="text-[10px] uppercase font-black tracking-wider text-emerald-600 dark:text-emerald-400">Ready With Code</span>
            <div className="flex items-baseline gap-2">
              <span className="text-2xl font-black text-emerald-600 dark:text-emerald-400">{productsWithCode}</span>
              <span className="text-xs font-bold text-slate-400">Barcoded</span>
            </div>
            <p className="text-[10px] font-semibold text-slate-400 dark:text-zinc-500">{scannablePercent}% with product code</p>
          </div>

          <div className="bg-white dark:bg-zinc-900 border border-slate-200/80 dark:border-zinc-800 rounded-2xl p-4 shadow-xs space-y-1 col-span-2 sm:col-span-1">
            <span className="text-[10px] uppercase font-black tracking-wider text-amber-500">Missing Code</span>
            <div className="flex items-baseline gap-2">
              <span className="text-2xl font-black text-amber-500">{missingCodeCount}</span>
              <span className="text-xs font-bold text-slate-400">Needs Code</span>
            </div>
            <p className="text-[10px] font-semibold text-slate-400 dark:text-zinc-500">Uses internal ID fallback</p>
          </div>
        </div>

        {/* Live Camera & Hardware Scanner Gun Lookup Box */}
        <div className="lg:col-span-5 bg-gradient-to-br from-[#5d51e8]/10 via-[#5d51e8]/5 to-transparent border border-[#5d51e8]/25 rounded-2xl p-4 shadow-xs flex flex-col justify-between">
          <div className="flex items-center justify-between gap-2 pb-2">
            <div className="flex items-center gap-2 min-w-0">
              <button
                type="button"
                onClick={() => setIsCameraOpen(true)}
                className="w-8 h-8 rounded-xl bg-[#5d51e8] hover:bg-[#4b3fd3] text-white flex items-center justify-center shadow-sm active:scale-95 transition-all cursor-pointer flex-shrink-0"
                title="Open Phone Camera Barcode Scanner"
              >
                <ScanLine className="w-4 h-4 animate-pulse" />
              </button>
              <div className="min-w-0">
                <h4 className="text-xs font-black text-slate-900 dark:text-white leading-none truncate">Barcode Scanner</h4>
                <span className="text-[10px] font-bold text-slate-400 block truncate">Scan with phone camera or scanner gun</span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setIsCameraOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#5d51e8] hover:bg-[#4b3fd3] text-white text-[11px] font-black shadow-md shadow-[#5d51e8]/25 active:scale-95 transition-all cursor-pointer flex-shrink-0"
            >
              <Camera className="w-3.5 h-3.5" />
              <span>Camera Scan</span>
            </button>
          </div>

          <div className="relative mt-2">
            <input
              ref={scannerInputRef}
              type="text"
              placeholder="Scan barcode or type code..."
              value={scannerInput}
              onChange={(e) => setScannerInput(e.target.value)}
              onKeyDown={handleScannerKeyDown}
              className="w-full pl-9 pr-16 py-2.5 bg-white dark:bg-zinc-900 border border-[#5d51e8]/40 focus:border-[#5d51e8] rounded-xl text-xs font-bold text-slate-800 dark:text-slate-100 placeholder-slate-400 outline-none shadow-xs transition-all"
            />
            <Barcode className="w-4 h-4 text-[#5d51e8] absolute left-3 top-1/2 -translate-y-1/2" />
            <span className="absolute right-2 top-1/2 -translate-y-1/2 text-[9px] font-extrabold text-slate-400 px-1.5 py-0.5 rounded bg-slate-100 dark:bg-zinc-800 whitespace-nowrap pointer-events-none">
              Press ↵
            </span>
          </div>
        </div>
      </div>

      {/* Scanned Match Notification Banner */}
      {scannedMatch && (
        <div className="p-3.5 bg-emerald-50 dark:bg-emerald-950/25 border border-emerald-300 dark:border-emerald-800 rounded-2xl flex items-center justify-between gap-3 animate-in fade-in slide-in-from-top-2">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-xl bg-emerald-500 text-white flex items-center justify-center font-black">
              ✓
            </div>
            <div>
              <p className="text-xs font-black text-emerald-900 dark:text-emerald-200">
                Found Scanned Saree: <span className="underline">{scannedMatch.name}</span> (Code: {scannedMatch.code})
              </p>
              <p className="text-[10px] font-bold text-emerald-700 dark:text-emerald-400">
                Design: {scannedMatch.design} • Rack Location: {scannedMatch.location} • Rate: {scannedMatch.price} / {scannedMatch.unit}
              </p>
            </div>
          </div>
          <button
            onClick={() => {
              setScannedMatch(null);
              setSearchQuery('');
            }}
            className="p-1 rounded-lg text-emerald-700 hover:text-emerald-900 dark:text-emerald-300 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* ── Toolbar: Search, Filters, View Toggles, Bulk Print Action ── */}
      <div className="bg-white dark:bg-zinc-900 border border-slate-200/80 dark:border-zinc-800 rounded-3xl p-5 shadow-xs space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          {/* Search box */}
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Search by Saree Name, Code (e.g. 37629), Design, or Rack location..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-10 pr-4 py-2.5 bg-slate-50 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 rounded-2xl text-xs font-bold text-slate-800 dark:text-slate-100 placeholder-slate-400 outline-none focus:border-[#5d51e8] transition-all"
            />
            {searchQuery && (
              <button
                onClick={() => setSearchQuery('')}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* View Level Toggle (Product level vs Design/Variant level) */}
          <div className="flex items-center gap-1 bg-slate-100 dark:bg-zinc-800 p-1 rounded-2xl">
            <button
              onClick={() => setViewLevel('product')}
              className={`px-3 py-1.5 rounded-xl text-xs font-black transition-all cursor-pointer flex items-center gap-1.5 ${
                viewLevel === 'product'
                  ? 'bg-white dark:bg-zinc-900 text-[#5d51e8] shadow-xs'
                  : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Package className="w-3.5 h-3.5" />
              <span>Product Level</span>
            </button>
            <button
              onClick={() => setViewLevel('variant')}
              className={`px-3 py-1.5 rounded-xl text-xs font-black transition-all cursor-pointer flex items-center gap-1.5 ${
                viewLevel === 'variant'
                  ? 'bg-white dark:bg-zinc-900 text-[#5d51e8] shadow-xs'
                  : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              <span>Design / Variant Level</span>
            </button>
          </div>

          {/* Bulk Print Trigger */}
          <div className="flex items-center gap-2">
            <Button
              variant="primary"
              onClick={() => setIsPrintModalOpen(true)}
              disabled={filteredLabels.length === 0}
              className="py-2.5 px-5 flex items-center gap-2 text-xs shadow-md shadow-[#5d51e8]/25"
            >
              <Printer className="w-4 h-4" />
              <span>Print Stickers {selectedKeys.size > 0 ? `(${selectedKeys.size})` : `(${filteredLabels.length})`}</span>
            </Button>
          </div>
        </div>

        {/* Filters row & Selection stats */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-100 dark:border-zinc-800/80">
          <div className="flex flex-wrap items-center gap-2">
            {/* Select All Checkbox */}
            <button
              onClick={handleSelectAll}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-xs font-black text-slate-700 dark:text-zinc-200 transition-all cursor-pointer"
            >
              {selectedKeys.size === filteredLabels.length && filteredLabels.length > 0 ? (
                <CheckSquare className="w-4 h-4 text-[#5d51e8]" />
              ) : (
                <Square className="w-4 h-4 text-slate-400" />
              )}
              <span>{selectedKeys.size === filteredLabels.length && filteredLabels.length > 0 ? 'Deselect All' : 'Select All'}</span>
            </button>

            {/* Category Filter */}
            <select
              value={selectedCategory}
              onChange={(e) => setSelectedCategory(e.target.value)}
              className="px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-zinc-800 text-xs font-bold text-slate-700 dark:text-zinc-200 border border-slate-200/80 dark:border-zinc-700 outline-none cursor-pointer"
            >
              <option value="All">All Categories</option>
              {categories.map(c => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>

            {/* Code Status Filter */}
            <select
              value={codeFilter}
              onChange={(e) => setCodeFilter(e.target.value as any)}
              className="px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-zinc-800 text-xs font-bold text-slate-700 dark:text-zinc-200 border border-slate-200/80 dark:border-zinc-700 outline-none cursor-pointer"
            >
              <option value="all">All Items</option>
              <option value="with-code">Only With Code</option>
              <option value="missing-code">Missing Code Only</option>
            </select>
          </div>

          <div className="text-[11px] font-bold text-slate-400">
            Showing <strong className="text-slate-800 dark:text-slate-200">{filteredLabels.length}</strong> barcode labels
            {selectedKeys.size > 0 && (
              <span className="ml-2 text-[#5d51e8] font-black">({selectedKeys.size} selected)</span>
            )}
          </div>
        </div>
      </div>

      {/* ── Empty State ── */}
      {filteredLabels.length === 0 ? (
        <div className="bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-3xl p-12 text-center space-y-4">
          <div className="w-16 h-16 rounded-3xl bg-slate-100 dark:bg-zinc-800 text-slate-400 flex items-center justify-center mx-auto">
            <Barcode className="w-8 h-8 opacity-40" />
          </div>
          <div>
            <h4 className="text-base font-black text-slate-800 dark:text-white">No Matching Barcode Labels Found</h4>
            <p className="text-xs font-semibold text-slate-400 mt-1">Try clearing your search query or reset category filters.</p>
          </div>
          <Button
            variant="secondary"
            onClick={() => {
              setSearchQuery('');
              setSelectedCategory('All');
              setCodeFilter('all');
            }}
          >
            Reset Filters
          </Button>
        </div>
      ) : (
        /* ── Barcode Sticker Cards Grid ── */
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
          {filteredLabels.map((item) => {
            const isSelected = selectedKeys.has(item.uniqueKey);
            const quantity = printQuantities[item.uniqueKey] || 1;
            const directStoreUrl = typeof window !== 'undefined' ? `${window.location.origin}/?product=${encodeURIComponent(item.code)}` : '';

            return (
              <div
                key={item.uniqueKey}
                className={`bg-white dark:bg-zinc-900 rounded-3xl border-2 transition-all p-5 flex flex-col justify-between space-y-4 shadow-sm hover:shadow-md ${
                  isSelected
                    ? 'border-[#5d51e8] ring-4 ring-[#5d51e8]/10'
                    : 'border-slate-200/80 dark:border-zinc-800'
                }`}
              >
                {/* Card Top: Checkbox, Details, Thumbnail */}
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-3 min-w-0">
                    <button
                      type="button"
                      onClick={() => toggleSelect(item.uniqueKey)}
                      className="mt-0.5 text-slate-400 hover:text-[#5d51e8] transition-colors cursor-pointer flex-shrink-0"
                    >
                      {isSelected ? (
                        <CheckSquare className="w-5 h-5 text-[#5d51e8]" />
                      ) : (
                        <Square className="w-5 h-5 text-slate-300 dark:text-zinc-700" />
                      )}
                    </button>

                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded-md bg-[#5d51e8]/10 text-[#5d51e8]">
                          {item.category}
                        </span>
                        {item.isVariant && (
                          <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded-md bg-purple-500/10 text-purple-600 dark:text-purple-400">
                            Variant: {item.variantName}
                          </span>
                        )}
                      </div>

                      <h3 className="text-sm font-black text-slate-900 dark:text-white mt-1 leading-snug truncate">
                        {item.name}
                      </h3>

                      <div className="flex items-center gap-3 text-[11px] font-bold text-slate-400 dark:text-zinc-500 mt-1">
                        <span>Code: <strong className="text-slate-800 dark:text-zinc-200">{item.code}</strong></span>
                        <span>•</span>
                        <span>Design: <strong className="text-slate-800 dark:text-zinc-200">{item.design}</strong></span>
                      </div>

                      <div className="flex items-center gap-3 text-[11px] font-bold text-slate-400 dark:text-zinc-500 mt-0.5">
                        <span className="text-emerald-600 dark:text-emerald-400 font-extrabold">{item.price} / {item.unit}</span>
                        <span>•</span>
                        <span className="flex items-center gap-1">
                          <MapPin className="w-3 h-3 text-slate-400" />
                          {item.location}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Product thumbnail */}
                  {item.imageUrl && (
                    <img
                      src={item.imageUrl}
                      alt={item.name}
                      className="w-14 h-14 rounded-2xl object-cover border border-slate-200 dark:border-zinc-800 flex-shrink-0 shadow-xs"
                      loading="lazy"
                    />
                  )}
                </div>

                {/* ── Saree Sticker Preview Frame ── */}
                <div className="bg-slate-50 dark:bg-black/60 border border-slate-200/90 dark:border-zinc-800 rounded-2xl p-4 text-center space-y-2">
                  <div className="flex items-center justify-between border-b border-slate-200/60 dark:border-zinc-800/80 pb-1.5 text-[9px] font-black uppercase tracking-wider text-slate-500 dark:text-zinc-400">
                    <span>Balaji Textiles</span>
                    <span>Surat Mill</span>
                  </div>

                  {/* Crisp SVG Barcode */}
                  <div className="bg-white p-2.5 rounded-xl border border-slate-200 shadow-2xs flex justify-center items-center overflow-hidden">
                    <BarcodeSvg
                      text={item.code}
                      height={46}
                      narrowBarWidth={2}
                      showText={true}
                      textColor="#000000"
                    />
                  </div>

                  <div className="flex items-center justify-between text-[10px] font-bold text-slate-500 pt-0.5">
                    <span className="truncate max-w-[50%]">{item.name} ({item.design})</span>
                    <span className="font-extrabold text-slate-800 dark:text-zinc-200">{item.price}</span>
                  </div>
                </div>

                {/* ── Action Controls & Quantity Selector ── */}
                <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-zinc-800">
                  {/* Quantity controls */}
                  <div className="flex items-center gap-1 bg-slate-100 dark:bg-zinc-800 rounded-xl p-0.5">
                    <button
                      type="button"
                      onClick={() => setQuantity(item.uniqueKey, quantity - 1)}
                      className="w-6 h-6 rounded-lg flex items-center justify-center text-xs font-black text-slate-600 dark:text-zinc-300 hover:bg-white dark:hover:bg-zinc-700 cursor-pointer"
                    >
                      -
                    </button>
                    <span className="text-xs font-black text-slate-800 dark:text-white px-2 tabular-nums">
                      {quantity}
                    </span>
                    <button
                      type="button"
                      onClick={() => setQuantity(item.uniqueKey, quantity + 1)}
                      className="w-6 h-6 rounded-lg flex items-center justify-center text-xs font-black text-slate-600 dark:text-zinc-300 hover:bg-white dark:hover:bg-zinc-700 cursor-pointer"
                    >
                      +
                    </button>
                    <span className="text-[9px] font-bold text-slate-400 pr-1.5">pcs</span>
                  </div>

                  {/* Buttons: Print, Download, Copy, Direct Store */}
                  <div className="flex items-center gap-1.5">
                    {/* Copy barcode number */}
                    <button
                      type="button"
                      onClick={() => handleCopy(item.code, item.uniqueKey)}
                      className="p-2 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-slate-600 dark:text-zinc-300 transition-colors cursor-pointer"
                      title="Copy Barcode Value"
                    >
                      {copiedKey === item.uniqueKey ? (
                        <Check className="w-3.5 h-3.5 text-emerald-500" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                    </button>

                    {/* Download SVG */}
                    <button
                      type="button"
                      onClick={() => downloadBarcodeSvg(item.code, `${item.name}-${item.code}.svg`)}
                      className="p-2 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-slate-600 dark:text-zinc-300 transition-colors cursor-pointer"
                      title="Download SVG Barcode"
                    >
                      <Download className="w-3.5 h-3.5" />
                    </button>

                    {/* Open in Storefront feed */}
                    <a
                      href={directStoreUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="p-2 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-slate-600 dark:text-zinc-300 transition-colors"
                      title="Open in Main Storefront Feed"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>

                    {/* Single Print Button */}
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedKeys(new Set([item.uniqueKey]));
                        setIsPrintModalOpen(true);
                      }}
                      className="px-3 py-1.5 rounded-xl bg-[#5d51e8] hover:bg-[#4b3fd3] text-white text-xs font-black shadow-xs flex items-center gap-1.5 cursor-pointer active:scale-95 transition-all"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      <span>Print</span>
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* ── Print Preview & Trigger Modal ── */}
      {isPrintModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs animate-in fade-in duration-200">
          <div className="bg-white dark:bg-zinc-900 rounded-3xl border border-slate-200 dark:border-zinc-800 shadow-2xl max-w-3xl w-full p-6 space-y-6 max-h-[90vh] overflow-y-auto">
            {/* Modal Header */}
            <div className="flex items-center justify-between pb-4 border-b border-slate-100 dark:border-zinc-800">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-[#5d51e8] text-white flex items-center justify-center shadow-md shadow-[#5d51e8]/25">
                  <Printer className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-black text-slate-900 dark:text-white">Print Barcode Stickers</h3>
                  <p className="text-xs text-slate-400 font-bold">
                    Ready to print {itemsToPrint.length} sticker label{itemsToPrint.length > 1 ? 's' : ''}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsPrintModalOpen(false)}
                className="p-2 rounded-xl hover:bg-slate-100 dark:hover:bg-zinc-800 text-slate-400 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Label Size Selection */}
            <div className="space-y-2">
              <label className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                Choose Label / Printer Format
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <button
                  type="button"
                  onClick={() => setLabelSize('thermal-50x30')}
                  className={`p-3.5 rounded-2xl border-2 text-left transition-all cursor-pointer ${
                    labelSize === 'thermal-50x30'
                      ? 'border-[#5d51e8] bg-[#5d51e8]/5 ring-2 ring-[#5d51e8]/10'
                      : 'border-slate-200 dark:border-zinc-800 hover:border-slate-300'
                  }`}
                >
                  <span className="text-xs font-black text-slate-900 dark:text-white block">Thermal 50mm × 30mm</span>
                  <span className="text-[10px] font-bold text-slate-400 block mt-0.5">Standard box sticker roll</span>
                </button>

                <button
                  type="button"
                  onClick={() => setLabelSize('thermal-50x25')}
                  className={`p-3.5 rounded-2xl border-2 text-left transition-all cursor-pointer ${
                    labelSize === 'thermal-50x25'
                      ? 'border-[#5d51e8] bg-[#5d51e8]/5 ring-2 ring-[#5d51e8]/10'
                      : 'border-slate-200 dark:border-zinc-800 hover:border-slate-300'
                  }`}
                >
                  <span className="text-xs font-black text-slate-900 dark:text-white block">Compact 50mm × 25mm</span>
                  <span className="text-[10px] font-bold text-slate-400 block mt-0.5">Small packaging sticker</span>
                </button>

                <button
                  type="button"
                  onClick={() => setLabelSize('a4-sheet')}
                  className={`p-3.5 rounded-2xl border-2 text-left transition-all cursor-pointer ${
                    labelSize === 'a4-sheet'
                      ? 'border-[#5d51e8] bg-[#5d51e8]/5 ring-2 ring-[#5d51e8]/10'
                      : 'border-slate-200 dark:border-zinc-800 hover:border-slate-300'
                  }`}
                >
                  <span className="text-xs font-black text-slate-900 dark:text-white block">A4 Sticker Sheet</span>
                  <span className="text-[10px] font-bold text-slate-400 block mt-0.5">24 labels (3 × 8 grid)</span>
                </button>
              </div>
            </div>

            {/* Print Preview Scrollable Box */}
            <div className="space-y-2">
              <label className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                Sticker Preview (First 4 items)
              </label>
              <div className="bg-slate-100 dark:bg-black/50 border border-slate-200 dark:border-zinc-800 rounded-2xl p-4 flex flex-wrap gap-4 justify-center max-h-60 overflow-y-auto">
                {itemsToPrint.slice(0, 4).map((item, idx) => (
                  <div
                    key={`${item.uniqueKey}-prev-${idx}`}
                    className="w-48 bg-white border border-slate-300 rounded-xl p-3 text-center shadow-xs text-black"
                  >
                    <div className="text-[8px] font-black uppercase tracking-wider text-slate-500 border-b pb-1 mb-1">
                      BALAJI TEXTILES
                    </div>
                    <div className="text-[11px] font-black leading-tight truncate">{item.name}</div>
                    <div className="text-[9px] font-bold text-slate-600 truncate">
                      Code: {item.code} • {item.design}
                    </div>
                    <div className="my-1.5 flex justify-center">
                      <BarcodeSvg text={item.code} height={36} showText={false} />
                    </div>
                    <div className="text-[9px] font-bold tracking-widest">{item.code}</div>
                    <div className="text-[8px] font-bold text-slate-500 border-t pt-1 mt-1 flex justify-between">
                      <span>Rate: {item.price}</span>
                      <span>Loc: {item.location}</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Modal Actions */}
            <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-100 dark:border-zinc-800">
              <Button
                variant="secondary"
                onClick={() => setIsPrintModalOpen(false)}
              >
                Cancel
              </Button>
              <Button
                variant="primary"
                onClick={handleTriggerPrint}
                className="flex items-center gap-2 px-6 shadow-md shadow-[#5d51e8]/25"
              >
                <Printer className="w-4 h-4" />
                <span>Send to Printer ({itemsToPrint.length} Labels)</span>
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* ── Hidden Print Container (Visible only during window.print()) ── */}
      <div id="barcode-print-container" className="hidden">
        <div className={labelSize === 'a4-sheet' ? 'print-sheet-a4' : ''}>
          {itemsToPrint.map((item, idx) => (
            <div
              key={`${item.uniqueKey}-print-${idx}`}
              className={
                labelSize === 'thermal-50x30'
                  ? 'print-label-thermal-50x30'
                  : labelSize === 'thermal-50x25'
                  ? 'print-label-thermal-50x25'
                  : 'print-label-a4'
              }
            >
              {/* Header */}
              <div style={{ fontSize: '8pt', fontWeight: 900, textTransform: 'uppercase', letterSpacing: '0.5px' }}>
                BALAJI TEXTILES
              </div>

              {/* Saree & Design Info */}
              <div style={{ fontSize: '8.5pt', fontWeight: 900, lineHeight: 1.1, whiteSpace: 'nowrap', overflow: 'hidden', maxWidth: '100%' }}>
                {item.name}
              </div>
              <div style={{ fontSize: '7pt', fontWeight: 700, color: '#333' }}>
                Code: {item.code} • {item.design}
              </div>

              {/* Barcode SVG */}
              <div style={{ width: '100%', display: 'flex', justifyContent: 'center', margin: '1mm 0' }}>
                <BarcodeSvg text={item.code} height={labelSize === 'thermal-50x25' ? 32 : 40} showText={false} />
              </div>

              {/* Human Readable Code Digits */}
              <div style={{ fontSize: '8pt', fontWeight: 800, fontFamily: 'monospace', letterSpacing: '1px' }}>
                {item.code}
              </div>

              {/* Price and Rack Location */}
              <div style={{ width: '100%', display: 'flex', justifyContent: 'space-between', fontSize: '6.5pt', fontWeight: 700, borderTop: '0.5px solid #ccc', paddingTop: '0.5mm', marginTop: '0.5mm' }}>
                <span>Rate: {item.price}</span>
                <span>Loc: {item.location}</span>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Live Mobile / Webcam Barcode Scanner Modal */}
      <CameraBarcodeScannerModal
        isOpen={isCameraOpen}
        onClose={() => setIsCameraOpen(false)}
        onDetected={processScannedCode}
      />
    </div>
  );
}
