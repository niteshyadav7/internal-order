import { describe, it, expect } from 'vitest';
import {
  autoDetectBusyColumns,
  parseRateNumber,
  mapRowsToBarcodeMaster,
  buildBusySampleCsv,
} from '../../app/lib/busyParser';
import {
  isValidTempShareToken,
  canPubliclyViewProduct,
  buildTempShareExpiryIso,
} from '../../app/lib/tempShare';
import { getSizedImageUrl } from '../../app/lib/image';
import { getProductShareUrl } from '../../app/lib/shareProduct';

describe('Busy / Excel Barcode Master Parser', () => {
  it('auto-detects standard Busy & Excel column headers', () => {
    const headers = [
      'Alias',
      'Item Name',
      'Sale Price',
      'Main Rate',
      'Parent Group',
      'Company',
      'Design No',
      'Main Unit',
      'Rack No',
      'Remarks',
    ];
    const mapping = autoDetectBusyColumns(headers);
    expect(mapping.barcode).toBe('Alias');
    expect(mapping.nameEn).toBe('Item Name');
    expect(mapping.price).toBe('Sale Price');
    expect(mapping.mainRate).toBe('Main Rate');
    expect(mapping.category).toBe('Parent Group');
    expect(mapping.brand).toBe('Company');
    expect(mapping.design).toBe('Design No');
    expect(mapping.unit).toBe('Main Unit');
    expect(mapping.location).toBe('Rack No');
    expect(mapping.descEn).toBe('Remarks');
  });

  it('parses currency strings and numbers cleanly', () => {
    expect(parseRateNumber('₹ 1,250.50')).toBe(1250.5);
    expect(parseRateNumber('850/-')).toBe(850);
    expect(parseRateNumber(1400)).toBe(1400);
    expect(parseRateNumber('invalid')).toBe(0);
    expect(parseRateNumber(-50)).toBe(0);
  });

  it('maps rows, skips empty barcodes, deduplicates last-wins, and preserves extra Busy columns', () => {
    const mapping = autoDetectBusyColumns([
      'Barcode',
      'Item Name',
      'Main Rate',
      'Category',
      'HSN Code',
    ]);
    const rows = [
      { Barcode: '37914', 'Item Name': 'SuperGirl Old', 'Main Rate': '800', Category: 'LOOSEDYD', 'HSN Code': '5407' },
      { Barcode: '', 'Item Name': 'No Code Row', 'Main Rate': '500', Category: 'Silk' },
      { Barcode: '37914', 'Item Name': 'SuperGirl', 'Main Rate': '₹ 850', Category: 'LOOSEDYD', 'HSN Code': '5407' },
    ];

    const { items, skippedCount } = mapRowsToBarcodeMaster(rows, mapping);
    expect(skippedCount).toBe(1);
    expect(items).toHaveLength(1);
    expect(items[0].barcode).toBe('37914');
    expect(items[0].nameEn).toBe('SuperGirl');
    expect(items[0].price).toBe(850);
    expect(items[0].mainRate).toBe(850);
    expect(items[0].rawMeta).toEqual({ 'HSN Code': '5407' });
  });

  it('generates a valid downloadable Busy sample CSV', () => {
    const csv = buildBusySampleCsv();
    expect(csv).toContain('Barcode,Item Name,Main Rate');
    expect(csv).toContain('37914');
  });
});

describe('Token-Gated Temporary Vyapari Share Links', () => {
  const now = Date.parse('2026-12-16T12:00:00.000Z');
  const futureExpiry = buildTempShareExpiryIso(7, now);
  const pastExpiry = new Date(now - 60_000).toISOString();

  it('allows approved non-abandoned products publicly without a token', () => {
    expect(canPubliclyViewProduct({ approvalStatus: 'approved', isAbandoned: false }, null, now)).toBe(true);
    expect(canPubliclyViewProduct({ approvalStatus: 'approved', isAbandoned: true }, 'any', now)).toBe(false);
  });

  it('blocks pending_review products without a valid unexpired token', () => {
    const pendingProduct = {
      approvalStatus: 'pending_review',
      isAbandoned: false,
      tempShareToken: 'tok_secret_123',
      tempShareExpiresAt: futureExpiry,
    };
    expect(canPubliclyViewProduct(pendingProduct, null, now)).toBe(false);
    expect(canPubliclyViewProduct(pendingProduct, 'wrong_token', now)).toBe(false);
    expect(canPubliclyViewProduct(pendingProduct, 'tok_secret_123', now)).toBe(true);

    const expiredProduct = { ...pendingProduct, tempShareExpiresAt: pastExpiry };
    expect(isValidTempShareToken(expiredProduct, 'tok_secret_123', now)).toBe(false);
    expect(canPubliclyViewProduct(expiredProduct, 'tok_secret_123', now)).toBe(false);
  });

  it('appends &token= automatically in share URLs only for non-approved products', () => {
    const pendingUrl = getProductShareUrl(
      { id: 'p1', approvalStatus: 'pending_review', tempShareToken: 'tok_abc' },
      'https://balajitextiles.phyteam.com'
    );
    expect(pendingUrl).toBe('https://balajitextiles.phyteam.com/?product=p1&token=tok_abc');

    const approvedUrl = getProductShareUrl(
      { id: 'p1', approvalStatus: 'approved', tempShareToken: 'tok_abc' },
      'https://balajitextiles.phyteam.com'
    );
    expect(approvedUrl).toBe('https://balajitextiles.phyteam.com/?product=p1');
  });
});

describe('Sized Image URL Delivery Optimization', () => {
  it('applies size-specific Cloudinary transforms and preserves Firebase URLs', () => {
    const cloudUrl = 'https://res.cloudinary.com/demo/image/upload/f_auto,q_auto:good/v123/balaji/saree.webp';
    expect(getSizedImageUrl(cloudUrl, 'thumb')).toContain('/upload/c_fill,w_320,h_320,f_auto,q_auto/');
    expect(getSizedImageUrl(cloudUrl, 'reel')).toContain('/upload/c_limit,w_1080,f_auto,q_auto:good/');
    expect(getSizedImageUrl(cloudUrl, 'zoom')).toContain('/upload/c_limit,w_1800,f_auto,q_auto:best/');
    expect(getSizedImageUrl(cloudUrl, 'og')).toContain('/upload/c_limit,w_1080,h_1080,f_jpg,q_80/');

    const fbUrl = 'https://firebasestorage.googleapis.com/v0/b/demo/o/saree.webp?alt=media&token=abc';
    expect(getSizedImageUrl(fbUrl, 'zoom')).toBe(fbUrl);
  });
});
