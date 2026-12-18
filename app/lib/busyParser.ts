export interface BarcodeMasterInput {
  barcode: string;
  nameEn: string;
  nameHi?: string;
  price: number;
  mainRate?: number | null;
  category: string;
  brand?: string | null;
  design?: string | null;
  unit: string;
  location?: string | null;
  descEn?: string;
  rawMeta?: Record<string, unknown>;
}

export interface BusyColumnMapping {
  barcode: string;
  nameEn: string;
  price: string;
  mainRate: string;
  category: string;
  brand: string;
  design: string;
  unit: string;
  location: string;
  descEn: string;
}

const HEADER_MATCHERS: Record<keyof BusyColumnMapping, RegExp[]> = {
  barcode: [
    /^barcode$/i,
    /^bar\s*code$/i,
    /^alias$/i,
    /^item\s*code$/i,
    /^product\s*code$/i,
    /^sku$/i,
    /^code$/i,
    /^item\s*no\.?$/i,
    /^number$/i,
  ],
  nameEn: [
    /^item\s*name$/i,
    /^product\s*name$/i,
    /^saree\s*name$/i,
    /^name$/i,
    /^item$/i,
    /^print\s*name$/i,
    /^particulars$/i,
  ],
  price: [
    /^sale\s*price$/i,
    /^selling\s*price$/i,
    /^wholesale\s*rate$/i,
    /^rate$/i,
    /^price$/i,
    /^mrp$/i,
    /^net\s*rate$/i,
  ],
  mainRate: [
    /^main\s*rate$/i,
    /^base\s*rate$/i,
    /^purchase\s*rate$/i,
    /^cost\s*rate$/i,
    /^mrp$/i,
  ],
  category: [
    /^category$/i,
    /^parent\s*group$/i,
    /^item\s*group$/i,
    /^group$/i,
    /^department$/i,
    /^type$/i,
  ],
  brand: [/^brand$/i, /^company$/i, /^maker$/i, /^mill$/i, /^house$/i],
  design: [/^design$/i, /^design\s*no\.?$/i, /^d\.?\s*no\.?$/i, /^pattern$/i, /^catalog$/i],
  unit: [/^unit$/i, /^uom$/i, /^main\s*unit$/i, /^pack$/i],
  location: [/^location$/i, /^rack$/i, /^rack\s*no\.?$/i, /^godown$/i, /^shelf$/i, /^bin$/i],
  descEn: [/^description$/i, /^desc$/i, /^remarks$/i, /^fabric$/i, /^notes$/i],
};

/**
 * Auto-detects common Busy / Excel column headers into our normalized mapping.
 */
export function autoDetectBusyColumns(headers: string[]): BusyColumnMapping {
  const mapping: BusyColumnMapping = {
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
  };

  const trimmedHeaders = headers.map((h) => String(h || '').trim());

  (Object.keys(HEADER_MATCHERS) as Array<keyof BusyColumnMapping>).forEach((field) => {
    const patterns = HEADER_MATCHERS[field];
    for (const pattern of patterns) {
      const matched = trimmedHeaders.find((h) => pattern.test(h));
      if (matched) {
        mapping[field] = matched;
        break;
      }
    }
  });

  // If price wasn't found separately but mainRate was, use mainRate as price too
  if (!mapping.price && mapping.mainRate) {
    mapping.price = mapping.mainRate;
  }

  return mapping;
}

/**
 * Strips a leading 'B' / 'b' prefix (plus optional '-', '_', or space) when followed by a digit,
 * because Busy-printed physical barcode stickers prepend 'B' (e.g. "B37914" or "B-37914")
 * while catalog & Busy master uniqueness is stored WITHOUT the leading 'B' ("37914").
 * Leaves ordinary words starting with B (e.g. "BALAJI", "BANARASI") untouched.
 */
export function normalizeBarcode(raw: unknown): string {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return '';
  return trimmed.replace(/^[bB][-\s_]*(?=\d)/, '');
}

/**
 * Builds deduplicated DB lookup variants for a scanned/typed barcode so lookups match
 * both clean without-B codes ("37914") and any legacy rows that were saved with "B37914".
 */
export function getBarcodeLookupVariants(raw: unknown): string[] {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return [];
  const normalized = normalizeBarcode(trimmed);
  const candidates = [
    normalized,
    normalized.toUpperCase(),
    normalized.toLowerCase(),
    trimmed,
    trimmed.toUpperCase(),
    trimmed.toLowerCase(),
  ];
  if (/^\d/.test(normalized)) {
    candidates.push(`B${normalized}`, `b${normalized}`);
  }
  return Array.from(new Set(candidates.filter(Boolean)));
}

/**
 * Parses currency/rate strings like "₹ 1,250.00", "850/-", or numbers safely.
 */
export function parseRateNumber(raw: unknown): number {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw >= 0 ? raw : 0;
  }
  if (typeof raw !== 'string') return 0;
  const cleaned = raw.replace(/[^0-9.]/g, '');
  if (!cleaned) return 0;
  const num = parseFloat(cleaned);
  return Number.isFinite(num) && num >= 0 ? num : 0;
}

/**
 * Maps raw Excel/CSV row objects into deduplicated BarcodeMasterInput records.
 */
export function mapRowsToBarcodeMaster(
  rows: Array<Record<string, unknown>>,
  mapping: BusyColumnMapping
): { items: BarcodeMasterInput[]; skippedCount: number } {
  const byBarcode = new Map<string, BarcodeMasterInput>();
  let skippedCount = 0;

  const mappedColumns = new Set(Object.values(mapping).filter(Boolean));

  for (const row of rows) {
    const rawBarcode = mapping.barcode ? row[mapping.barcode] : undefined;
    const barcode = normalizeBarcode(rawBarcode);
    if (!barcode) {
      skippedCount++;
      continue;
    }

    const rawName = mapping.nameEn ? String(row[mapping.nameEn] ?? '').trim() : '';
    const price = mapping.price ? parseRateNumber(row[mapping.price]) : 0;
    const mainRateVal = mapping.mainRate ? parseRateNumber(row[mapping.mainRate]) : 0;
    const finalPrice = price > 0 ? price : mainRateVal;
    const finalMainRate = mainRateVal > 0 ? mainRateVal : (price > 0 ? price : null);

    const category =
      (mapping.category ? String(row[mapping.category] ?? '').trim() : '') || 'General';
    const brand = mapping.brand ? String(row[mapping.brand] ?? '').trim() || null : null;
    const design = mapping.design ? String(row[mapping.design] ?? '').trim() || null : null;
    const unit = (mapping.unit ? String(row[mapping.unit] ?? '').trim() : '') || 'Pcs';
    const location = mapping.location
      ? String(row[mapping.location] ?? '').trim() || null
      : null;
    const descEn = mapping.descEn ? String(row[mapping.descEn] ?? '').trim() : '';

    // Preserve any additional unmapped Busy columns in rawMeta
    const extra: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(row)) {
      if (!mappedColumns.has(key) && val !== undefined && val !== null && String(val).trim() !== '') {
        extra[key] = val;
      }
    }

    byBarcode.set(barcode, {
      barcode,
      nameEn: rawName || `Item ${barcode}`,
      price: finalPrice,
      mainRate: finalMainRate,
      category,
      brand,
      design,
      unit,
      location,
      descEn,
      ...(Object.keys(extra).length > 0 ? { rawMeta: extra } : {}),
    });
  }

  return {
    items: Array.from(byBarcode.values()),
    skippedCount,
  };
}

export function buildBusySampleCsv(): string {
  const headers = [
    'Barcode',
    'Item Name',
    'Main Rate',
    'Sale Price',
    'Category',
    'Brand',
    'Design',
    'Unit',
    'Location',
    'Description',
  ];
  const rows = [
    ['37914', 'SuperGirl', '850', '850', 'LOOSEDYD', 'Balaji Royal', 'D-101', 'Pcs', 'R-12', 'Heavy zari border festive saree'],
    ['37915', 'Maharani Silk', '1450', '1550', 'Silk Saree', 'Balaji Silk', 'D-204', 'Pcs', 'A-04', 'Pure silk pallu wedding collection'],
  ];
  return [headers.join(','), ...rows.map((r) => r.map((v) => `"${v}"`).join(','))].join('\n');
}
