import { describe, it, expect } from 'vitest';
import { getPriceRange, resolveEffectivePriceRangePct, DEFAULT_SYSTEM_ROLES } from '../../app/lib/db';

describe('Pricing Helper (getPriceRange & resolveEffectivePriceRangePct)', () => {
  it('returns N/A for zero or negative prices', () => {
    expect(getPriceRange(0)).toBe('N/A');
    expect(getPriceRange(-50)).toBe('N/A');
  });

  it('uses explicit minPrice and maxPrice override when provided', () => {
    expect(getPriceRange(1000, 5, 850, 1150)).toBe('₹850 - ₹1,150');
    expect(getPriceRange(1000, 5, 950, 950)).toBe('₹950');
  });

  it('returns exact single price when pct is 0, omitted, or null (no automatic variation)', () => {
    expect(getPriceRange(1500)).toBe('₹1,500');
    expect(getPriceRange(1500, 0)).toBe('₹1,500');
    expect(getPriceRange(1500, null)).toBe('₹1,500');
  });

  it('computes exact percentage bounds when variance > 0 is explicitly set', () => {
    expect(getPriceRange(500, 5)).toBe('₹475 - ₹525');
    expect(getPriceRange(2500, 5)).toBe('₹2,375 - ₹2,625');
    expect(getPriceRange(15000, 5)).toBe('₹14,250 - ₹15,750');
  });

  it('resolves effective variance without treating 0 as falsy or null as 0', () => {
    expect(resolveEffectivePriceRangePct(undefined, undefined)).toBe(0);
    expect(resolveEffectivePriceRangePct(null, 0)).toBe(0);
    expect(resolveEffectivePriceRangePct(0, 5)).toBe(0);
    expect(resolveEffectivePriceRangePct(null, 5)).toBe(5);
    expect(resolveEffectivePriceRangePct(10, 0)).toBe(10);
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
