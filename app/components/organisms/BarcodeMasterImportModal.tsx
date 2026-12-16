'use client';

import React, { useState, useEffect, useMemo } from 'react';
import {
  X,
  Upload,
  FileSpreadsheet,
  Check,
  AlertCircle,
  Loader2,
  Download,
  Database,
  Search,
  Trash2,
} from 'lucide-react';
import { auth } from '../../lib/firebase';
import {
  autoDetectBusyColumns,
  mapRowsToBarcodeMaster,
  buildBusySampleCsv,
  BusyColumnMapping,
} from '../../lib/busyParser';

interface BarcodeMasterImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  onImportSuccess?: (totalCount: number) => void;
  inline?: boolean;
}

interface BrowseMasterItem {
  id: string;
  barcode: string;
  nameEn: string;
  price: number;
  category: string;
}

const MAPPING_STORAGE_KEY = 'balaji_busy_column_mapping_v1';

const MAPPING_FIELDS: Array<{
  key: keyof BusyColumnMapping;
  label: string;
  required?: boolean;
}> = [
  { key: 'barcode', label: 'Barcode / Alias / Code', required: true },
  { key: 'nameEn', label: 'Item Name' },
  { key: 'price', label: 'Sale Price / Rate' },
  { key: 'mainRate', label: 'Main Rate (Optional)' },
  { key: 'category', label: 'Category / Group' },
  { key: 'brand', label: 'Brand / Company' },
  { key: 'design', label: 'Design No.' },
  { key: 'unit', label: 'Unit (Pcs/Set)' },
  { key: 'location', label: 'Rack / Location' },
  { key: 'descEn', label: 'Description' },
];

async function getAuthHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (typeof window !== 'undefined' && auth?.currentUser) {
    try {
      const token = await auth.currentUser.getIdToken();
      if (token) headers.Authorization = `Bearer ${token}`;
    } catch {
      // Cookie session still works
    }
  }
  return headers;
}

export default function BarcodeMasterImportModal({
  isOpen,
  onClose,
  onImportSuccess,
  inline = false,
}: BarcodeMasterImportModalProps) {
  const [totalMasterCount, setTotalMasterCount] = useState<number | null>(null);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<string | null>(null);

  const [fileName, setFileName] = useState<string>('');
  const [headers, setHeaders] = useState<string[]>([]);
  const [rawRows, setRawRows] = useState<Array<Record<string, unknown>>>([]);
  const [mapping, setMapping] = useState<BusyColumnMapping>({
    barcode: '',
    nameEn: '',
    price: '',
    mainRate: '',
    category: '',
    brand: '',
    design: '',
    unit: '',
    location: '',
    descEn: '',
  });

  const [parsing, setParsing] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState({ done: 0, total: 0 });
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Quick master search tab
  const [showBrowse, setShowBrowse] = useState(false);
  const [browseQuery, setBrowseQuery] = useState('');
  const [browseItems, setBrowseItems] = useState<BrowseMasterItem[]>([]);
  const [loadingBrowse, setLoadingBrowse] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    async function loadStats() {
      try {
        const hdrs = await getAuthHeaders();
        const res = await fetch('/api/db/barcode-master?stats=true', {
          credentials: 'same-origin',
          headers: hdrs,
        });
        if (res.ok) {
          const json = await res.json();
          if (active && json.success) {
            setTotalMasterCount(json.totalCount ?? 0);
            setLastUpdatedAt(json.lastUpdatedAt || null);
          }
        }
      } catch {
        // ignore
      }
    }
    loadStats();
    return () => {
      active = false;
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || !showBrowse) return;
    let active = true;
    async function loadBrowse() {
      try {
        const hdrs = await getAuthHeaders();
        const res = await fetch(
          `/api/db/barcode-master?search=${encodeURIComponent(browseQuery)}`,
          {
            credentials: 'same-origin',
            headers: hdrs,
          }
        );
        const json = await res.json();
        if (active && json.success) {
          setBrowseItems(json.items || []);
          setTotalMasterCount(json.totalCount ?? 0);
        }
      } catch {
        // ignore
      } finally {
        if (active) setLoadingBrowse(false);
      }
    }
    loadBrowse();

    return () => {
      active = false;
    };
  }, [isOpen, showBrowse, browseQuery]);

  const mappedPreview = useMemo(() => {
    if (rawRows.length === 0 || !mapping.barcode) {
      return { items: [], skippedCount: 0 };
    }
    return mapRowsToBarcodeMaster(rawRows, mapping);
  }, [rawRows, mapping]);

  if (!isOpen && !inline) return null;

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setSuccessMsg(null);
    setParsing(true);
    setFileName(file.name);

    try {
      const XLSX = await import('xlsx');
      const data = await file.arrayBuffer();
      const workbook = XLSX.read(data, { type: 'array' });
      const firstSheetName = workbook.SheetNames[0];
      if (!firstSheetName) {
        throw new Error('No worksheet found inside the uploaded file.');
      }
      const sheet = workbook.Sheets[firstSheetName];
      const jsonRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, {
        defval: '',
        raw: false,
      });

      if (jsonRows.length === 0) {
        throw new Error('The uploaded Excel/CSV file is empty.');
      }

      const detectedHeaders = Object.keys(jsonRows[0]);
      setHeaders(detectedHeaders);
      setRawRows(jsonRows);

      const autoMap = autoDetectBusyColumns(detectedHeaders);
      // Merge saved preset if those headers exist in this file
      try {
        const savedRaw = localStorage.getItem(MAPPING_STORAGE_KEY);
        if (savedRaw) {
          const saved = JSON.parse(savedRaw) as Partial<BusyColumnMapping>;
          (Object.keys(autoMap) as Array<keyof BusyColumnMapping>).forEach((k) => {
            if (!autoMap[k] && saved[k] && detectedHeaders.includes(saved[k]!)) {
              autoMap[k] = saved[k]!;
            }
          });
        }
      } catch {
        // ignore
      }

      setMapping(autoMap);
    } catch (err: unknown) {
      setError(
        err instanceof Error
          ? err.message
          : 'Failed to read file. Please upload a valid .xlsx, .xls, or .csv file.'
      );
      setHeaders([]);
      setRawRows([]);
    } finally {
      setParsing(false);
    }
  };

  const handleCommitImport = async () => {
    if (!mapping.barcode) {
      setError('Please map the Barcode / Alias / Code column before importing.');
      return;
    }
    const { items } = mappedPreview;
    if (items.length === 0) {
      setError('No valid rows with barcodes found to import.');
      return;
    }

    try {
      localStorage.setItem(MAPPING_STORAGE_KEY, JSON.stringify(mapping));
    } catch {
      // ignore
    }

    setUploading(true);
    setError(null);
    setSuccessMsg(null);
    setUploadProgress({ done: 0, total: items.length });

    try {
      const authHeaders = await getAuthHeaders();
      const BATCH_SIZE = 300;
      let totalUpserted = 0;
      let latestCount = totalMasterCount || 0;

      for (let i = 0; i < items.length; i += BATCH_SIZE) {
        const chunk = items.slice(i, i + BATCH_SIZE);
        const res = await fetch('/api/db/barcode-master', {
          method: 'POST',
          credentials: 'same-origin',
          headers: authHeaders,
          body: JSON.stringify({
            items: chunk,
            source: fileName || 'busy_import',
          }),
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok || !json.success) {
          throw new Error(json.error || `Batch upload failed at row ${i + 1}`);
        }
        totalUpserted += json.upsertedCount || chunk.length;
        latestCount = json.totalCount ?? latestCount;
        setUploadProgress({ done: Math.min(i + chunk.length, items.length), total: items.length });
      }

      setTotalMasterCount(latestCount);
      setSuccessMsg(
        `Successfully imported ${totalUpserted.toLocaleString('en-IN')} barcode record(s)! Total master items ready for instant Quick Shoot auto-fill: ${latestCount.toLocaleString('en-IN')}.`
      );
      setRawRows([]);
      setHeaders([]);
      setFileName('');
      onImportSuccess?.(latestCount);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Import failed.');
    } finally {
      setUploading(false);
    }
  };

  const handleDownloadSample = () => {
    const csv = buildBusySampleCsv();
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'balaji_busy_barcode_master_template.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleDeleteEntry = async (id: string) => {
    try {
      const authHeaders = await getAuthHeaders();
      const res = await fetch(`/api/db/barcode-master?id=${encodeURIComponent(id)}`, {
        method: 'DELETE',
        credentials: 'same-origin',
        headers: authHeaders,
      });
      if (res.ok) {
        setBrowseItems((prev) => prev.filter((item) => item.id !== id));
        setTotalMasterCount((prev) => (prev !== null ? Math.max(0, prev - 1) : prev));
      }
    } catch {
      // ignore
    }
  };

  const cardContent = (
    <div
      onClick={(e) => e.stopPropagation()}
      className={
        inline
          ? 'w-full bg-white dark:bg-zinc-900 border border-slate-200/80 dark:border-zinc-800 rounded-3xl shadow-sm overflow-hidden flex flex-col'
          : 'w-full max-w-3xl bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-t-[2rem] sm:rounded-[2rem] shadow-2xl overflow-hidden flex flex-col max-h-[92dvh]'
      }
    >
      {/* Header */}
      <div className="px-5 sm:px-6 py-4 border-b border-slate-100 dark:border-zinc-800 flex items-center justify-between gap-3 flex-shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-2xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center flex-shrink-0">
            <FileSpreadsheet className="w-5 h-5" />
          </div>
          <div className="text-left min-w-0">
            <h3 className="text-sm sm:text-base font-black text-slate-900 dark:text-white truncate">
              Busy / Excel Barcode Master Database
            </h3>
            <p className="text-[11px] font-semibold text-slate-500 dark:text-zinc-400 truncate">
              Pre-load barcodes, rates &amp; categories for instant Quick Shoot auto-fill
            </p>
          </div>
        </div>

        {!inline && (
          <button
            type="button"
            disabled={uploading}
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-slate-100 dark:bg-zinc-800 hover:bg-slate-200 dark:hover:bg-zinc-700 text-slate-500 flex items-center justify-center cursor-pointer disabled:opacity-50"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

        {/* Status Bar + Mode Switch */}
        <div className="px-5 sm:px-6 py-3 bg-slate-50 dark:bg-zinc-950/60 border-b border-slate-100 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-extrabold text-slate-700 dark:text-zinc-200">
            <Database className="w-4 h-4 text-[#5d51e8]" />
            <span>
              Pre-loaded Master Barcodes:{' '}
              <span className="text-[#5d51e8] font-black">
                {totalMasterCount !== null ? totalMasterCount.toLocaleString('en-IN') : '...'}
              </span>
            </span>
            {lastUpdatedAt && (
              <span className="text-[10px] font-semibold text-slate-400 hidden sm:inline">
                • Updated {new Date(lastUpdatedAt).toLocaleDateString('en-IN')}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setShowBrowse(false)}
              className={`px-3 py-1.5 rounded-xl text-[11px] font-black cursor-pointer transition-all ${
                !showBrowse
                  ? 'bg-[#5d51e8] text-white'
                  : 'bg-white dark:bg-zinc-800 text-slate-600 dark:text-zinc-300 border border-slate-200 dark:border-zinc-700'
              }`}
            >
              Upload Excel / CSV
            </button>
            <button
              type="button"
              onClick={() => {
                setLoadingBrowse(true);
                setShowBrowse(true);
              }}
              className={`px-3 py-1.5 rounded-xl text-[11px] font-black cursor-pointer transition-all ${
                showBrowse
                  ? 'bg-[#5d51e8] text-white'
                  : 'bg-white dark:bg-zinc-800 text-slate-600 dark:text-zinc-300 border border-slate-200 dark:border-zinc-700'
              }`}
            >
              Browse Loaded Data
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="p-5 sm:p-6 overflow-y-auto space-y-5 flex-1">
          {error && (
            <div className="p-3.5 rounded-2xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900/50 text-rose-700 dark:text-rose-300 text-xs font-bold flex items-center gap-2.5">
              <AlertCircle className="w-4 h-4 flex-shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {successMsg && (
            <div className="p-3.5 rounded-2xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/50 text-emerald-700 dark:text-emerald-300 text-xs font-bold flex items-center gap-2.5">
              <Check className="w-4 h-4 flex-shrink-0" />
              <span>{successMsg}</span>
            </div>
          )}

          {showBrowse ? (
            <div className="space-y-3">
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={browseQuery}
                  onChange={(e) => setBrowseQuery(e.target.value)}
                  placeholder="Search loaded barcodes, item names, categories..."
                  className="w-full pl-10 pr-4 py-2.5 rounded-2xl bg-slate-50 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 text-xs font-bold text-slate-800 dark:text-zinc-100 outline-none focus:border-[#5d51e8]"
                />
              </div>

              {loadingBrowse ? (
                <div className="py-12 flex items-center justify-center gap-2 text-xs font-bold text-slate-400">
                  <Loader2 className="w-4 h-4 animate-spin text-[#5d51e8]" />
                  <span>Loading master records...</span>
                </div>
              ) : browseItems.length === 0 ? (
                <div className="py-12 text-center text-xs font-bold text-slate-400 border-2 border-dashed border-slate-200 dark:border-zinc-800 rounded-2xl">
                  No barcode master records found. Upload a Busy Excel/CSV sheet first.
                </div>
              ) : (
                <div className="overflow-x-auto border border-slate-200 dark:border-zinc-800 rounded-2xl">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 dark:bg-zinc-950 text-[10px] uppercase font-black text-slate-400">
                      <tr>
                        <th className="px-3 py-2.5">Barcode</th>
                        <th className="px-3 py-2.5">Item Name</th>
                        <th className="px-3 py-2.5">Rate</th>
                        <th className="px-3 py-2.5">Category</th>
                        <th className="px-3 py-2.5 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-zinc-800">
                      {browseItems.map((item) => (
                        <tr key={item.id} className="hover:bg-slate-50/70 dark:hover:bg-zinc-800/40">
                          <td className="px-3 py-2 font-mono font-black text-[#5d51e8]">
                            {item.barcode}
                          </td>
                          <td className="px-3 py-2 font-bold text-slate-800 dark:text-zinc-100">
                            {item.nameEn}
                          </td>
                          <td className="px-3 py-2 font-extrabold text-emerald-600 dark:text-emerald-400">
                            ₹{item.price}
                          </td>
                          <td className="px-3 py-2 font-semibold text-slate-500 dark:text-zinc-400">
                            {item.category}
                          </td>
                          <td className="px-3 py-2 text-right">
                            <button
                              type="button"
                              onClick={() => handleDeleteEntry(item.id)}
                              className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer"
                              title="Delete entry"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          ) : (
            <>
              {/* Upload Dropzone */}
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
                <label className="flex-1 border-2 border-dashed border-slate-300 dark:border-zinc-700 hover:border-[#5d51e8] rounded-2xl p-5 bg-slate-50/60 dark:bg-zinc-950/40 flex flex-col items-center justify-center gap-2 cursor-pointer transition-colors text-center">
                  {parsing ? (
                    <>
                      <Loader2 className="w-7 h-7 animate-spin text-[#5d51e8]" />
                      <span className="text-xs font-bold text-slate-600 dark:text-zinc-300">
                        Reading Excel / CSV columns...
                      </span>
                    </>
                  ) : (
                    <>
                      <Upload className="w-7 h-7 text-[#5d51e8]" />
                      <span className="text-xs font-black text-slate-800 dark:text-white">
                        {fileName ? `Loaded: ${fileName} (${rawRows.length} rows)` : 'Choose Busy Excel (.xlsx / .xls) or CSV File'}
                      </span>
                      <span className="text-[11px] font-semibold text-slate-400">
                        Extra items without photos are safely stored in Barcode Master (hidden from live storefront)
                      </span>
                    </>
                  )}
                  <input
                    type="file"
                    accept=".xlsx,.xls,.csv"
                    onChange={handleFileChange}
                    disabled={uploading || parsing}
                    className="hidden"
                  />
                </label>

                <button
                  type="button"
                  onClick={handleDownloadSample}
                  className="sm:w-44 py-3 px-4 rounded-2xl bg-slate-100 hover:bg-slate-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-slate-700 dark:text-zinc-200 text-xs font-black flex items-center justify-center gap-2 cursor-pointer transition-colors"
                >
                  <Download className="w-4 h-4 text-[#5d51e8]" />
                  <span>Sample CSV</span>
                </button>
              </div>

              {/* Smart Column Mapper */}
              {headers.length > 0 && (
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <h4 className="text-xs font-black uppercase tracking-wider text-slate-500">
                      Verify Busy / Excel Column Mapping
                    </h4>
                    <span className="text-[11px] font-bold text-emerald-600 dark:text-emerald-400">
                      {mappedPreview.items.length.toLocaleString('en-IN')} valid barcode row(s)
                      {mappedPreview.skippedCount > 0 ? ` (${mappedPreview.skippedCount} skipped)` : ''}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {MAPPING_FIELDS.map((field) => (
                      <div
                        key={field.key}
                        className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-slate-50 dark:bg-zinc-950 border border-slate-200/80 dark:border-zinc-800"
                      >
                        <label className="text-[11px] font-extrabold text-slate-700 dark:text-zinc-300 truncate">
                          {field.label}
                          {field.required && <span className="text-rose-500 ml-0.5">*</span>}
                        </label>
                        <select
                          value={mapping[field.key]}
                          onChange={(e) =>
                            setMapping((prev) => ({ ...prev, [field.key]: e.target.value }))
                          }
                          className="w-40 px-2.5 py-1.5 rounded-lg bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-700 text-xs font-bold text-slate-800 dark:text-zinc-100 outline-none focus:border-[#5d51e8]"
                        >
                          <option value="">-- Ignore --</option>
                          {headers.map((h) => (
                            <option key={h} value={h}>
                              {h}
                            </option>
                          ))}
                        </select>
                      </div>
                    ))}
                  </div>

                  {/* Preview Table (first 5 rows) */}
                  {mappedPreview.items.length > 0 && (
                    <div className="space-y-1.5">
                      <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                        Live Preview (First 5 Items)
                      </span>
                      <div className="overflow-x-auto border border-slate-200 dark:border-zinc-800 rounded-2xl">
                        <table className="w-full text-left text-[11px]">
                          <thead className="bg-slate-50 dark:bg-zinc-950 text-[10px] uppercase font-black text-slate-400">
                            <tr>
                              <th className="px-3 py-2">Barcode</th>
                              <th className="px-3 py-2">Item Name</th>
                              <th className="px-3 py-2">Rate</th>
                              <th className="px-3 py-2">Category</th>
                              <th className="px-3 py-2">Brand</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 dark:divide-zinc-800">
                            {mappedPreview.items.slice(0, 5).map((item) => (
                              <tr key={item.barcode}>
                                <td className="px-3 py-2 font-mono font-black text-[#5d51e8]">
                                  {item.barcode}
                                </td>
                                <td className="px-3 py-2 font-bold text-slate-800 dark:text-zinc-100">
                                  {item.nameEn}
                                </td>
                                <td className="px-3 py-2 font-extrabold text-emerald-600">
                                  ₹{item.price}
                                </td>
                                <td className="px-3 py-2 font-semibold text-slate-500">
                                  {item.category}
                                </td>
                                <td className="px-3 py-2 font-semibold text-slate-500">
                                  {item.brand || '—'}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Upload Progress */}
              {uploading && (
                <div className="space-y-2 p-4 rounded-2xl bg-indigo-50 dark:bg-indigo-950/30 border border-indigo-200 dark:border-indigo-900/50">
                  <div className="flex items-center justify-between text-xs font-black text-[#5d51e8] dark:text-indigo-300">
                    <span>Importing Busy Master Barcodes...</span>
                    <span>
                      {uploadProgress.done} / {uploadProgress.total}
                    </span>
                  </div>
                  <div className="w-full h-2 bg-indigo-200/60 dark:bg-zinc-800 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-[#5d51e8] transition-all duration-300"
                      style={{
                        width: `${
                          uploadProgress.total > 0
                            ? Math.round((uploadProgress.done / uploadProgress.total) * 100)
                            : 0
                        }%`,
                      }}
                    />
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        {/* Footer */}
        {!showBrowse && (
          <div className="px-5 sm:px-6 py-4 border-t border-slate-100 dark:border-zinc-800 bg-slate-50/70 dark:bg-zinc-900/80 flex items-center justify-end gap-2.5 flex-shrink-0">
            {!inline && (
              <button
                type="button"
                disabled={uploading}
                onClick={onClose}
                className="px-4 py-2.5 rounded-xl bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 text-slate-700 dark:text-zinc-200 text-xs font-black cursor-pointer disabled:opacity-50"
              >
                Close
              </button>
            )}
            <button
              type="button"
              disabled={uploading || mappedPreview.items.length === 0 || !mapping.barcode}
              onClick={handleCommitImport}
              className="px-5 py-2.5 rounded-xl bg-[#5d51e8] hover:bg-[#4b3fd3] disabled:opacity-50 text-white text-xs font-black shadow-md shadow-[#5d51e8]/25 flex items-center gap-2 cursor-pointer"
            >
              {uploading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Importing...</span>
                </>
              ) : (
                <>
                  <Check className="w-4 h-4" />
                  <span>
                    Import {mappedPreview.items.length > 0 ? `${mappedPreview.items.length} Barcodes` : 'Data'}
                  </span>
                </>
              )}
            </button>
          </div>
        )}
    </div>
  );

  if (inline) {
    return cardContent;
  }

  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget && !uploading) onClose();
      }}
      className="fixed inset-0 z-[90] bg-black/70 backdrop-blur-md flex items-end sm:items-center justify-center p-0 sm:p-4 animate-in fade-in duration-200"
    >
      {cardContent}
    </div>
  );
}
