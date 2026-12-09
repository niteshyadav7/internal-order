import { describe, it, expect } from 'vitest';
import { getPriceRange, DEFAULT_SYSTEM_ROLES } from '../../app/lib/db';

describe('Pricing Helper (getPriceRange)', () => {
  it('returns N/A for zero or negative prices', () => {
    expect(getPriceRange(0)).toBe('N/A');
    expect(getPriceRange(-50)).toBe('N/A');
  });

  it('uses explicit minPrice and maxPrice override when provided', () => {
    expect(getPriceRange(1000, 5, 850, 1150)).toBe('₹850 - ₹1,150');
  });

  it('returns exact price range when pct is 0', () => {
    expect(getPriceRange(1500, 0)).toBe('₹1,500 - ₹1,500');
  });

  it('rounds to nearest 10 for prices under 1,000', () => {
    // 500 ± 5% => 475..525 => floor(47.5)*10=470, ceil(52.5)*10=530
    expect(getPriceRange(500, 5)).toBe('₹470 - ₹530');
  });

  it('rounds to nearest 100 for prices between 1,000 and 9,999', () => {
    // 2500 ± 5% => 2375..2625 => 2300..2700
    expect(getPriceRange(2500, 5)).toBe('₹2,300 - ₹2,700');
  });

  it('rounds to nearest 1,000 for prices >= 10,000', () => {
    // 15000 ± 5% => 14250..15750 => 14000..16000
    expect(getPriceRange(15000, 5)).toBe('₹14,000 - ₹16,000');
  });
});

describe('Default System Roles', () => {
  it('defines admin, sub-admin, salesman, and client roles', () => {
    const ids = DEFAULT_SYSTEM_ROLES.map((r) => r.id);
    expect(ids).toEqual(['admin', 'sub-admin', 'salesman', 'client']);
    const clientRole = DEFAULT_SYSTEM_ROLES.find((r) => r.id === 'client');
    expect(clientRole?.allowedTabs).toEqual([]);
    const adminRole = DEFAULT_SYSTEM_ROLES.find((r) => r.id === 'admin');
    expect(adminRole?.allowedTabs).toContain('roles');
    expect(adminRole?.allowedTabs).toContain('staff');
  });
});
