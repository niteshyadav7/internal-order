import { describe, it, expect } from 'vitest';
import {
  buildProductCodeIndex,
  lookupProductLocally,
  buildStockLookupIndex,
  applyEliminationItemsToProduct,
  upsertStockCountItem,
  mergeStockCountSessions,
  buildBusyStockExportRows,
  type StockCountEntry,
} from '../../app/lib/stockOpsHelpers';
import type { Product } from '../../app/lib/db';

const sampleProducts: Product[] = [
  {
    id: 'p1',
    nameEn: 'SuperGirl Saree',
    nameHi: '',
    descEn: '',
    descHi: '',
    price: 850,
    unit: 'Pcs',
    imageUrl: 'https://cdn/1.webp',
    category: 'LOOSEDYD',
    createdAt: '2026-12-19T10:00:00.000Z',
    code: '37914',
    brand: 'Balaji Royal',
    location: 'R-12',
    inStock: true,
    variants: [
      { id: 'v1', name: '101', imageIndex: 0, designNo: '101', location: 'R-12', inStock: true },
      { id: 'v2', name: '102', imageIndex: 0, designNo: '102', location: 'R-12', inStock: true },
    ],
  },
];

describe('stockOpsHelpers', () => {
  describe('buildProductCodeIndex & lookupProductLocally', () => {
    it('matches clean codes, leading-B codes, and code-design suffixes in O(1)', () => {
      const idx = buildProductCodeIndex(sampleProducts);
      expect(lookupProductLocally('37914', idx)?.id).toBe('p1');
      expect(lookupProductLocally('B37914', idx)?.id).toBe('p1');
      expect(lookupProductLocally('b-37914', idx)?.id).toBe('p1');
      expect(lookupProductLocally('B37914-101', idx)?.id).toBe('p1');
      expect(lookupProductLocally('99999', idx)).toBeNull();
    });
  });

  describe('applyEliminationItemsToProduct', () => {
    const ts = '2026-12-19T10:00:00.000Z';

    it('eliminates only the selected design variant while keeping parent product active', () => {
      const outcome = applyEliminationItemsToProduct(
        sampleProducts[0],
        ['101'],
        false,
        'Sold Out',
        ts
      );
      expect(outcome.changed).toBe(true);
      expect(outcome.eliminatedVariantsCount).toBe(1);
      expect(outcome.productBecameAbandoned).toBe(false);
      expect(outcome.updateData.isAbandoned).toBe(false);
      expect(outcome.updateData.inStock).toBe(true);
      expect(outcome.updateData.variants[0]).toMatchObject({
        designNo: '101',
        inStock: false,
        isAbandoned: true,
        abandonedReason: 'Sold Out',
      });
      expect(outcome.updateData.variants[1]).toMatchObject({
        designNo: '102',
        inStock: true,
      });
    });

    it('auto-abandons parent product when all variants become eliminated', () => {
      const outcome = applyEliminationItemsToProduct(
        sampleProducts[0],
        ['101', '102'],
        false,
        'Batch Clearance',
        ts
      );
      expect(outcome.changed).toBe(true);
      expect(outcome.eliminatedVariantsCount).toBe(2);
      expect(outcome.productBecameAbandoned).toBe(true);
      expect(outcome.updateData.isAbandoned).toBe(true);
      expect(outcome.updateData.inStock).toBe(false);
      expect(outcome.updateData.abandonedReason).toBe('Batch Clearance');
    });

    it('eliminates full product and all variants when fullProduct=true', () => {
      const outcome = applyEliminationItemsToProduct(
        sampleProducts[0],
        [],
        true,
        'Discontinued',
        ts
      );
      expect(outcome.changed).toBe(true);
      expect(outcome.productBecameAbandoned).toBe(true);
      expect(outcome.updateData.isAbandoned).toBe(true);
      expect(outcome.updateData.variants.every((v) => v.isAbandoned && v.inStock === false)).toBe(
        true
      );
    });
  });

  describe('Stock Count local lookup, upsert, merge, and Busy export', () => {
    it('merges Catalog and Busy Master dictionaries and handles rapid +1 & unknown barcodes', () => {
      const lookup = buildStockLookupIndex(sampleProducts, [
        {
          barcode: 'B50012',
          nameEn: 'Busy Only Banarasi',
          category: 'Silk',
          brand: 'Royal',
          price: 1200,
          unit: 'Pcs',
          location: 'R-20',
        },
      ]);

      let list: StockCountEntry[] = [];
      // Scan catalog item with leading B -> 1
      let res = upsertStockCountItem(list, 'B37914', lookup, 1, 'increment', '2026-12-19T10:00:00Z');
      list = res.items;
      expect(res.entry).toMatchObject({ barcode: '37914', count: 1, source: 'catalog' });

      // Scan same item again -> increments to 2
      res = upsertStockCountItem(list, '37914', lookup, 1, 'increment', '2026-12-19T10:00:02Z');
      list = res.items;
      expect(res.entry?.count).toBe(2);

      // Scan Busy-only item with qty 15
      res = upsertStockCountItem(list, 'B50012', lookup, 15, 'increment', '2026-12-19T10:00:05Z');
      list = res.items;
      expect(res.entry).toMatchObject({
        barcode: '50012',
        nameEn: 'Busy Only Banarasi',
        count: 15,
        source: 'busy',
      });

      // Scan unknown tag -> never blocked, tagged as unmatched
      res = upsertStockCountItem(list, 'B99887', lookup, 4, 'increment', '2026-12-19T10:00:08Z');
      list = res.items;
      expect(res.entry).toMatchObject({
        barcode: '99887',
        count: 4,
        source: 'unmatched',
      });
    });

    it('merges multiple staff sessions by summing physical pcs per barcode', () => {
      const merged = mergeStockCountSessions([
        {
          items: [
            {
              barcode: '37914',
              nameEn: 'SuperGirl',
              category: 'LOOSEDYD',
              brand: '',
              unit: 'Pcs',
              price: 850,
              location: 'R-1',
              count: 10,
              source: 'catalog',
              remark: 'Floor 1',
              lastScannedAt: '2026-12-19T10:00:00Z',
            },
          ],
        },
        {
          items: [
            {
              barcode: 'B37914',
              nameEn: 'SuperGirl',
              category: 'LOOSEDYD',
              brand: '',
              unit: 'Pcs',
              price: 850,
              location: 'R-2',
              count: 7,
              source: 'catalog',
              remark: 'Floor 2',
              lastScannedAt: '2026-12-19T11:00:00Z',
            },
          ],
        },
      ]);

      expect(merged).toHaveLength(1);
      expect(merged[0].barcode).toBe('37914');
      expect(merged[0].count).toBe(17);
      expect(merged[0].remark).toBe('Floor 1 | Floor 2');
    });

    it('exports Busy-ready rows cleanly with optional B prefix toggle', () => {
      const entries: StockCountEntry[] = [
        {
          barcode: '37914',
          nameEn: 'SuperGirl',
          category: 'LOOSEDYD',
          brand: 'Balaji',
          unit: 'Pcs',
          price: 850,
          location: 'R-12',
          count: 12,
          source: 'catalog',
          remark: 'Checked',
          lastScannedAt: '2026-12-19T10:00:00Z',
        },
      ];

      const cleanRows = buildBusyStockExportRows(entries, {
        addBPrefix: false,
        countedBy: 'Rahul',
      });
      expect(cleanRows[0].Barcode).toBe('37914');
      expect(cleanRows[0]['Physical Count (Pcs)']).toBe(12);
      expect(cleanRows[0]['Counted By']).toBe('Rahul');

      const prefixedRows = buildBusyStockExportRows(entries, {
        addBPrefix: true,
        countedBy: 'Rahul',
      });
      expect(prefixedRows[0].Barcode).toBe('B37914');
    });
  });
});
