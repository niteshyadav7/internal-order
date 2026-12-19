import type { Product, ProductVariant } from './db';
import { normalizeBarcode } from './busyParser';

export interface StockEliminationItem {
  key: string;
  productId: string;
  code: string;
  productName: string;
  imageUrl?: string;
  category?: string;
  location?: string;
  scope: 'product' | 'variants';
  variantDesignNos: string[];
  itemRemark?: string;
}

export interface StockEliminationRecord {
  id: string;
  status: 'pending' | 'approved' | 'rejected';
  items: StockEliminationItem[];
  remark: string;
  submittedByUid: string;
  submittedByName: string;
  submittedByEmail: string;
  submittedByRole: string;
  adminComment?: string | null;
  reviewedByUid?: string | null;
  reviewedByName?: string | null;
  reviewedAt?: string | null;
  eliminatedSummary?: {
    updatedProducts: number;
    eliminatedVariants: number;
    skippedProducts: number;
  } | null;
  createdAt: string;
  updatedAt: string;
}

export interface CompactBusyItem {
  barcode: string;
  nameEn: string;
  category?: string;
  brand?: string | null;
  price?: number;
  unit?: string;
  location?: string | null;
}

export interface StockLookupMatch {
  barcode: string;
  nameEn: string;
  category: string;
  brand: string;
  unit: string;
  price: number;
  location: string;
  source: 'catalog' | 'busy';
}

export interface StockCountEntry {
  barcode: string;
  nameEn: string;
  category: string;
  brand: string;
  unit: string;
  price: number;
  location: string;
  count: number;
  source: 'catalog' | 'busy' | 'unmatched';
  remark: string;
  lastScannedAt: string;
}

export interface StockCountSessionRecord {
  id: string;
  title: string;
  items: StockCountEntry[];
  totalSkus: number;
  totalPcs: number;
  remark: string;
  countedByUid: string;
  countedByName: string;
  countedByEmail: string;
  status: string;
  createdAt: string;
  updatedAt: string;
}

/**
 * Builds an O(1) lookup Map from normalized product code -> Product for instant local scanning.
 */
export function buildProductCodeIndex(products: Product[]): Map<string, Product> {
  const map = new Map<string, Product>();
  for (const prod of products) {
    if (prod.code) {
      const clean = normalizeBarcode(prod.code).toLowerCase();
      if (clean && !map.has(clean)) {
        map.set(clean, prod);
      }
    }
    if (prod.id && !map.has(prod.id.toLowerCase())) {
      map.set(prod.id.toLowerCase(), prod);
    }
  }
  return map;
}

/**
 * Looks up a scanned or typed barcode/query in the local product index (O(1) exact match first).
 */
export function lookupProductLocally(
  rawCode: string,
  codeIndex: Map<string, Product>
): Product | null {
  const clean = normalizeBarcode(rawCode).toLowerCase();
  if (!clean) return null;
  const direct = codeIndex.get(clean);
  if (direct) return direct;

  // Also handle variant-code format like "37914-101" -> look up base code "37914"
  const dashIdx = clean.indexOf('-');
  if (dashIdx > 0) {
    const base = clean.slice(0, dashIdx);
    const baseMatch = codeIndex.get(base);
    if (baseMatch) return baseMatch;
  }
  return null;
}

/**
 * Builds a combined O(1) lookup dictionary from Catalog Products + Busy BarcodeMaster
 * for zero-latency offline/local physical stock counting.
 */
export function buildStockLookupIndex(
  products: Product[],
  busyItems: CompactBusyItem[] = []
): Map<string, StockLookupMatch> {
  const map = new Map<string, StockLookupMatch>();

  // Load Busy master first so Catalog products override with richer/current data if present
  for (const b of busyItems) {
    const clean = normalizeBarcode(b.barcode);
    const key = clean.toLowerCase();
    if (!key) continue;
    map.set(key, {
      barcode: clean,
      nameEn: b.nameEn || `Item ${clean}`,
      category: b.category || 'General',
      brand: b.brand || '',
      unit: b.unit || 'Pcs',
      price: Number(b.price) || 0,
      location: b.location || '',
      source: 'busy',
    });
  }

  for (const p of products) {
    if (!p.code) continue;
    const clean = normalizeBarcode(p.code);
    const key = clean.toLowerCase();
    if (!key) continue;
    map.set(key, {
      barcode: clean,
      nameEn: p.nameEn || `Item ${clean}`,
      category: p.category || 'General',
      brand: p.brand || '',
      unit: p.unit || 'Pcs',
      price: Number(p.price) || 0,
      location: p.location || '',
      source: 'catalog',
    });
  }

  return map;
}

/**
 * Pure elimination helper matching Bulk Out-of-Stock semantics:
 * - If fullProduct is true (or product has no variants), marks product & all variants abandoned/out-of-stock.
 * - Otherwise marks only the matched designNo variants abandoned/out-of-stock, and automatically
 *   marks the parent product abandoned if every variant is now abandoned/out-of-stock.
 */
export function applyEliminationItemsToProduct(
  product: {
    inStock?: boolean;
    isAbandoned?: boolean;
    abandonedAt?: string | null;
    abandonedReason?: string | null;
    variants?: unknown;
  },
  targetDesignNos: string[],
  fullProduct: boolean,
  reason: string,
  timestamp: string
): {
  changed: boolean;
  eliminatedVariantsCount: number;
  productBecameAbandoned: boolean;
  updateData: {
    inStock: boolean;
    isAbandoned: boolean;
    abandonedAt: string | null;
    abandonedReason: string | null;
    variants: ProductVariant[];
  };
} {
  const existingVariants: ProductVariant[] = Array.isArray(product.variants)
    ? (product.variants as ProductVariant[])
    : [];
  const normalizedTargets = new Set(
    targetDesignNos.map((d) => String(d || '').trim().toLowerCase()).filter(Boolean)
  );
  const cleanReason = reason.trim() || 'Eliminated via Stock Scan';

  if (fullProduct || existingVariants.length === 0) {
    let eliminatedCount = 0;
    const nextVariants = existingVariants.map((v) => {
      const alreadyOut = v.isAbandoned || v.inStock === false;
      if (!alreadyOut) eliminatedCount++;
      return {
        ...v,
        inStock: false,
        isAbandoned: true,
        abandonedAt: v.abandonedAt || timestamp,
        abandonedReason: v.abandonedReason || cleanReason,
      };
    });

    const wasAlreadyAbandoned = Boolean(product.isAbandoned && product.inStock === false);
    return {
      changed: !wasAlreadyAbandoned || eliminatedCount > 0,
      eliminatedVariantsCount: Math.max(wasAlreadyAbandoned ? 0 : 1, eliminatedCount),
      productBecameAbandoned: !wasAlreadyAbandoned,
      updateData: {
        inStock: false,
        isAbandoned: true,
        abandonedAt: product.abandonedAt || timestamp,
        abandonedReason: cleanReason,
        variants: nextVariants,
      },
    };
  }

  let eliminatedCount = 0;
  const nextVariants = existingVariants.map((v) => {
    const vDesign = (v.designNo || '').trim().toLowerCase();
    const vName = (v.name || '').trim().toLowerCase();
    const isMatch =
      (vDesign && normalizedTargets.has(vDesign)) || (vName && normalizedTargets.has(vName));

    if (isMatch && (v.inStock !== false || !v.isAbandoned)) {
      eliminatedCount++;
      return {
        ...v,
        inStock: false,
        isAbandoned: true,
        abandonedAt: timestamp,
        abandonedReason: cleanReason,
      };
    }
    return v;
  });

  const allAbandoned =
    nextVariants.length > 0 && nextVariants.every((v) => v.isAbandoned || v.inStock === false);

  return {
    changed: eliminatedCount > 0,
    eliminatedVariantsCount: eliminatedCount,
    productBecameAbandoned: allAbandoned && !product.isAbandoned,
    updateData: {
      inStock: allAbandoned ? false : product.inStock ?? true,
      isAbandoned: allAbandoned ? true : Boolean(product.isAbandoned),
      abandonedAt: allAbandoned ? product.abandonedAt || timestamp : product.abandonedAt ?? null,
      abandonedReason: allAbandoned ? cleanReason : product.abandonedReason ?? null,
      variants: nextVariants,
    },
  };
}

/**
 * Adds or updates a physical stock count item in the local list, moving the active item
 * to the top of the list so the scanner operator gets instant confirmation.
 */
export function upsertStockCountItem(
  items: StockCountEntry[],
  rawBarcode: string,
  lookupIndex: Map<string, StockLookupMatch>,
  qty: number = 1,
  mode: 'increment' | 'set' = 'increment',
  nowIso: string = new Date().toISOString()
): { items: StockCountEntry[]; entry: StockCountEntry | null; isNew: boolean } {
  const cleanBarcode = normalizeBarcode(rawBarcode);
  if (!cleanBarcode) {
    return { items, entry: null, isNew: false };
  }

  const safeQty = Number.isFinite(qty) ? Math.max(0, Math.round(qty)) : 1;
  const key = cleanBarcode.toLowerCase();
  const existingIdx = items.findIndex((it) => it.barcode.toLowerCase() === key);

  if (existingIdx >= 0) {
    const current = items[existingIdx];
    const nextCount = mode === 'set' ? safeQty : current.count + Math.max(1, safeQty);
    const updated: StockCountEntry = {
      ...current,
      count: nextCount,
      lastScannedAt: nowIso,
    };
    const nextItems = [updated, ...items.filter((_, idx) => idx !== existingIdx)];
    return { items: nextItems, entry: updated, isNew: false };
  }

  const match = lookupIndex.get(key);
  const created: StockCountEntry = {
    barcode: cleanBarcode,
    nameEn: match?.nameEn || `Unmatched Item (${cleanBarcode})`,
    category: match?.category || 'General',
    brand: match?.brand || '',
    unit: match?.unit || 'Pcs',
    price: match?.price || 0,
    location: match?.location || '',
    count: mode === 'set' ? safeQty : Math.max(1, safeQty),
    source: match?.source || 'unmatched',
    remark: '',
    lastScannedAt: nowIso,
  };

  return { items: [created, ...items], entry: created, isNew: true };
}

/**
 * Merges multiple saved stock count sessions (e.g., Floor 1 + Floor 2 counted by different staff)
 * by summing physical counts per normalized barcode.
 */
export function mergeStockCountSessions(
  sessions: Array<{ items: StockCountEntry[] }>
): StockCountEntry[] {
  const byBarcode = new Map<string, StockCountEntry>();

  for (const session of sessions) {
    for (const item of session.items || []) {
      const clean = normalizeBarcode(item.barcode);
      const key = clean.toLowerCase();
      if (!key) continue;

      const existing = byBarcode.get(key);
      if (existing) {
        const mergedRemark = [existing.remark, item.remark]
          .map((r) => (r || '').trim())
          .filter(Boolean)
          .filter((v, i, arr) => arr.indexOf(v) === i)
          .join(' | ');
        byBarcode.set(key, {
          ...existing,
          count: existing.count + (Number(item.count) || 0),
          remark: mergedRemark,
          lastScannedAt:
            item.lastScannedAt > existing.lastScannedAt
              ? item.lastScannedAt
              : existing.lastScannedAt,
        });
      } else {
        byBarcode.set(key, {
          ...item,
          barcode: clean,
          count: Number(item.count) || 0,
        });
      }
    }
  }

  return Array.from(byBarcode.values()).sort((a, b) =>
    a.barcode.localeCompare(b.barcode, undefined, { numeric: true })
  );
}

/**
 * Formats stock count entries into flat Busy-ready rows for Excel (.xlsx) and CSV export.
 */
export function buildBusyStockExportRows(
  items: StockCountEntry[],
  options: { addBPrefix?: boolean; countedBy?: string } = {}
): Array<Record<string, string | number>> {
  const { addBPrefix = false, countedBy = '' } = options;
  return items.map((item, idx) => {
    const clean = normalizeBarcode(item.barcode);
    const exportedCode =
      addBPrefix && /^\d/.test(clean) ? `B${clean}` : clean;

    return {
      'Sr No': idx + 1,
      Barcode: exportedCode,
      'Item Name': item.nameEn,
      Category: item.category,
      Brand: item.brand,
      'Physical Count (Pcs)': item.count,
      Unit: item.unit || 'Pcs',
      Rate: item.price || 0,
      'Rack / Location': item.location || '',
      Source:
        item.source === 'catalog'
          ? 'Catalog'
          : item.source === 'busy'
            ? 'Busy Master'
            : 'Unmatched',
      Remarks: item.remark || '',
      'Last Scanned At': item.lastScannedAt,
      'Counted By': countedBy,
    };
  });
}
