import {
  BALAJI_WHATSAPP_NUMBER,
  formatPriceRange,
  resolveEffectivePriceRangePct,
  SITE_URL,
} from './constants';

export const CART_STORAGE_KEY = 'balaji_catalog_cart';
export const PENDING_ORDER_STORAGE_KEY = 'balaji_pending_order_flow';

export interface PendingOrderItemSnapshot {
  cartKey: string;
  productId: string;
  nameEn: string;
  code?: string;
  designNo?: string;
  variantName?: string;
  price: number;
  unit: string;
  priceRangePct?: number;
  minPrice?: number;
  maxPrice?: number;
  imageUrl?: string;
  productUrl: string;
}

export interface PendingOrderFlowState {
  pendingSubmit: boolean;
  items: PendingOrderItemSnapshot[];
  savedAt: string;
}

export interface WhatsAppOrderPayload {
  items: PendingOrderItemSnapshot[];
  customerName?: string;
  customerEmail?: string;
  firmName?: string;
  customDetails?: Array<{ label: string; value: string }>;
  priceRangePct?: number;
}

/**
 * Validates that a post-login redirect URL is a safe relative in-app path.
 */
export function sanitizeNextUrl(next: string | null | undefined): string {
  if (!next || typeof next !== 'string') return '/';
  const trimmed = next.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) return '/';
  // Prevent redirect loops back to /login
  if (trimmed === '/login' || trimmed.startsWith('/login?')) return '/';
  return trimmed;
}

export function savePendingOrderFlow(state: PendingOrderFlowState): void {
  if (typeof window === 'undefined') return;
  try {
    sessionStorage.setItem(PENDING_ORDER_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota/privacy mode errors
  }
}

export function loadPendingOrderFlow(): PendingOrderFlowState | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = sessionStorage.getItem(PENDING_ORDER_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PendingOrderFlowState;
    if (!parsed || !Array.isArray(parsed.items)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function clearPendingOrderFlow(): void {
  if (typeof window === 'undefined') return;
  try {
    sessionStorage.removeItem(PENDING_ORDER_STORAGE_KEY);
  } catch {
    // Ignore
  }
}

export function clearCatalogCartStorage(): void {
  if (typeof window === 'undefined') return;
  try {
    sessionStorage.removeItem(CART_STORAGE_KEY);
  } catch {
    // Ignore
  }
}

export function buildOrderWhatsAppMessage(payload: WhatsAppOrderPayload): string {
  const {
    items,
    customerName,
    customerEmail,
    firmName,
    customDetails = [],
    priceRangePct = 0,
  } = payload;

  const sections: string[] = [];
  sections.push('Namaste Balaji Textiles! 🙏');

  const buyerLines: string[] = [];
  if (customerName?.trim()) buyerLines.push(`• *Name:* ${customerName.trim()}`);
  if (firmName?.trim()) buyerLines.push(`• *Firm:* ${firmName.trim()}`);
  if (customerEmail?.trim()) buyerLines.push(`• *Email:* ${customerEmail.trim()}`);

  for (const detail of customDetails) {
    const val = detail.value?.trim();
    if (!val) continue;
    // Avoid duplicating firm name if already printed as first custom field
    if (firmName && val === firmName.trim()) continue;
    buyerLines.push(`• *${detail.label}:* ${val}`);
  }

  if (buyerLines.length > 0) {
    sections.push(`*Customer Details:*\n${buyerLines.join('\n')}`);
  }

  if (items.length > 0) {
    const itemLines = items.map((item, idx) => {
      const pct = resolveEffectivePriceRangePct(item.priceRangePct, priceRangePct);
      const priceText = formatPriceRange(
        item.price,
        pct,
        item.minPrice,
        item.maxPrice
      );
      const design = item.designNo?.trim() || item.variantName?.trim() || 'Standard';
      const url =
        item.productUrl ||
        `${SITE_URL}/?product=${encodeURIComponent(item.productId)}`;
      return [
        `${idx + 1}. *${item.nameEn}*${item.code ? ` (Code: ${item.code})` : ''}`,
        `   • Selected Design: ${design}`,
        `   • Price: ${priceText} / ${item.unit || 'Pcs'}`,
        `   • Link: ${url}`,
      ].join('\n');
    });

    sections.push(
      `I am inquiring / placing an order for these ${items.length} item(s):\n\n${itemLines.join('\n\n')}`
    );
  } else {
    sections.push(
      'I have registered my details on your online catalog and would like to inquire about placing an order.'
    );
  }

  sections.push('Please share booking details and availability. Thank you!');
  return sections.join('\n\n');
}

export function buildOrderWhatsAppUrl(payload: WhatsAppOrderPayload): string {
  const message = buildOrderWhatsAppMessage(payload);
  return `https://wa.me/${BALAJI_WHATSAPP_NUMBER}?text=${encodeURIComponent(message)}`;
}
