// Hybrid Architecture:
// - Authentication stays on Firebase Auth (app/lib/firebase.ts)
// - All database operations run against Supabase PostgreSQL via Prisma API routes (/api/db/*)
import { auth } from './firebase';

export const db = null; // Legacy export kept for compatibility (Firestore removed)

// Lightweight client-side pub/sub so mutations immediately refresh active subscriptions
type ChannelName = 'users' | 'orders' | 'stock_alerts' | 'activity_logs' | 'roles';
const listeners: Record<ChannelName, Set<() => void>> = {
  users: new Set(),
  orders: new Set(),
  stock_alerts: new Set(),
  activity_logs: new Set(),
  roles: new Set(),
};

function notifyChannel(channel: ChannelName) {
  if (typeof window === 'undefined') return;
  listeners[channel].forEach((fn) => {
    try {
      fn();
    } catch {
      // ignore listener errors
    }
  });
}

function createPollingSubscription<T>(
  channel: ChannelName,
  fetcher: () => Promise<T>,
  callback: (data: T) => void,
  intervalMs: number = 10000
): () => void {
  if (typeof window === 'undefined') return () => {};
  let active = true;
  let inFlight = false;

  const run = async () => {
    if (!active || inFlight) return;
    inFlight = true;
    try {
      const data = await fetcher();
      if (active) callback(data);
    } catch (err) {
      console.warn(`Subscription refresh warning (${channel}):`, err);
    } finally {
      inFlight = false;
    }
  };

  // Immediate fetch
  run();

  // Instant refresh on local mutations
  listeners[channel].add(run);

  // Periodic background refresh ONLY when tab is visible and online
  const timer = setInterval(() => {
    const isVisible = typeof document === 'undefined' || document.visibilityState === 'visible';
    const isOnline = typeof navigator === 'undefined' || navigator.onLine !== false;
    if (isVisible && isOnline) {
      run();
    }
  }, intervalMs);

  const onVisibility = () => {
    if (document.visibilityState === 'visible') run();
  };
  document.addEventListener('visibilitychange', onVisibility);

  return () => {
    active = false;
    clearInterval(timer);
    listeners[channel].delete(run);
    document.removeEventListener('visibilitychange', onVisibility);
  };
}

// Deduplicate simultaneous identical GET requests & cache weak ETags for 0-byte 304 polls
const inflightGets = new Map<string, Promise<any>>();
const etagResponseCache = new Map<string, { etag: string; data: any }>();

async function apiJson<T = any>(url: string, options?: RequestInit): Promise<T> {
  const isGet = !options?.method || options.method.toUpperCase() === 'GET';
  if (isGet && inflightGets.has(url)) {
    return inflightGets.get(url) as Promise<T>;
  }

  const promise = (async () => {
    const authHeaders: Record<string, string> = {};
    if (typeof window !== 'undefined' && auth?.currentUser) {
      try {
        const token = await auth.currentUser.getIdToken();
        if (token) authHeaders.Authorization = `Bearer ${token}`;
      } catch {
        // Ignore token fetch errors; admin_session cookie still works
      }
    }

    const cachedEntry = isGet ? etagResponseCache.get(url) : undefined;
    if (cachedEntry?.etag) {
      authHeaders['If-None-Match'] = cachedEntry.etag;
    }

    const res = await fetch(url, {
      ...options,
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders,
        ...(options?.headers || {}),
      },
    });

    if (res.status === 304 && cachedEntry) {
      return cachedEntry.data as T;
    }

    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(json?.error || `Request failed (${res.status})`);
    }

    if (isGet) {
      const responseEtag = res.headers.get('etag');
      if (responseEtag) {
        etagResponseCache.set(url, { etag: responseEtag, data: json });
      }
    }

    return json as T;
  })();

  if (isGet) {
    inflightGets.set(url, promise);
    // Use 2-arg .then() so cleanup never creates a detached unhandled rejection
    promise.then(
      () => {
        inflightGets.delete(url);
      },
      () => {
        inflightGets.delete(url);
      }
    );
  }

  return promise;
}

// ─── USER PROFILES ──────────────────────────────────────────────────

export interface UserProfile {
  uid: string;
  email: string;
  name: string;
  status: 'pending' | 'approved' | 'rejected';
  createdAt: string;
  customDetails?: Record<string, string>;
  registrationCompleted?: boolean;
  requestedFirmName?: string;
  role?: 'client' | 'salesman' | 'admin' | 'sub-admin' | string;
  plainPassword?: string;
  fcmTokens?: string[];
}

export async function getOrCreateUserProfile(
  uid: string,
  email: string,
  name: string
): Promise<UserProfile | null> {
  try {
    const res = await apiJson<{ success: boolean; user: UserProfile | null }>('/api/db/users', {
      method: 'POST',
      body: JSON.stringify({ action: 'getOrCreate', uid, email, name }),
    });
    notifyChannel('users');
    return res.user || null;
  } catch (error) {
    console.error('Error in getOrCreateUserProfile:', error);
    return null;
  }
}

export async function getUserProfile(uid: string): Promise<UserProfile | null> {
  try {
    const res = await apiJson<{ success: boolean; user: UserProfile | null }>(
      `/api/db/users?uid=${encodeURIComponent(uid)}`
    );
    return res.user || null;
  } catch (error) {
    console.error('Error in getUserProfile:', error);
    return null;
  }
}

export async function syncAdminProfile(uid: string, email: string): Promise<void> {
  try {
    await apiJson('/api/db/users', {
      method: 'POST',
      body: JSON.stringify({ action: 'syncAdmin', uid, email }),
    });
    notifyChannel('users');
  } catch (error) {
    console.error('Error in syncAdminProfile:', error);
  }
}

export async function updateUserProfileStatus(
  uid: string,
  status: 'pending' | 'approved' | 'rejected'
): Promise<void> {
  await apiJson('/api/db/users', {
    method: 'PATCH',
    body: JSON.stringify({ uid, details: { status } }),
  });
  notifyChannel('users');
}

export async function updateUserProfile(
  uid: string,
  details: Partial<Omit<UserProfile, 'uid' | 'createdAt'>>
): Promise<void> {
  await apiJson('/api/db/users', {
    method: 'PATCH',
    body: JSON.stringify({ uid, details }),
  });
  notifyChannel('users');
}

export async function deleteUserProfile(uid: string): Promise<void> {
  await apiJson(`/api/db/users?uid=${encodeURIComponent(uid)}`, {
    method: 'DELETE',
  });
  notifyChannel('users');
}

export async function getAllUserProfiles(): Promise<UserProfile[]> {
  try {
    const res = await apiJson<{ success: boolean; users: UserProfile[] }>('/api/db/users');
    return res.users || [];
  } catch (error) {
    console.error('Error in getAllUserProfiles:', error);
    return [];
  }
}

export function subscribeToUserProfiles(callback: (users: UserProfile[]) => void): () => void {
  return createPollingSubscription('users', getAllUserProfiles, callback, 120000);
}

export function subscribeToOrders(callback: (orders: Order[]) => void): () => void {
  return createPollingSubscription('orders', getOrders, callback, 45000);
}

// ─── PRODUCTS ───────────────────────────────────────────────────────

export interface ProductImage {
  url: string;
  label: string;
}

export interface ProductVariant {
  id: string;
  name: string;
  imageIndex: number;
  location?: string;
  designNo?: string;
  inStock?: boolean;
  isAbandoned?: boolean;
  abandonedAt?: string;
  abandonedReason?: string;
}

export type ProductApprovalStatus = 'approved' | 'pending_review' | 'changes_requested' | 'draft';

export interface ProductApprovalRecord {
  action: 'SUBMITTED' | 'EDITED' | 'APPROVED' | 'CHANGES_REQUESTED' | 'DIRECT_PUBLISHED';
  userUid: string;
  userName: string;
  userEmail: string;
  timestamp: string;
  note?: string;
}

export interface UserAuditRef {
  uid: string;
  name: string;
  email: string;
  role?: string;
  at: string;
}

export interface Product {
  id?: string;
  nameEn: string;
  nameHi: string;
  descEn: string;
  descHi: string;
  price: number;
  unit: string;
  imageUrl: string;
  category: string;
  createdAt: string;
  inStock?: boolean;
  code?: string;
  design?: string;
  location?: string;
  brand?: string;
  images?: ProductImage[];
  variants?: ProductVariant[];
  priceRangePct?: number;
  minPrice?: number;
  maxPrice?: number;
  isAbandoned?: boolean;
  abandonedAt?: string;
  abandonedReason?: string;
  approvalStatus?: ProductApprovalStatus;
  createdBy?: UserAuditRef;
  lastModifiedBy?: UserAuditRef;
  approvedBy?: UserAuditRef;
  approvalHistory?: ProductApprovalRecord[];
  reviewNotes?: string;
  tempShareToken?: string;
  tempShareExpiresAt?: string;
}

export interface OrderItem {
  productId: string;
  nameEn: string;
  nameHi: string;
  price: number;
  unit: string;
  quantity: number;
  code?: string;
  design?: string;
  location?: string;
  designNo?: string;
  brand?: string;
  selectedVariant?: string;
  selectedImageUrl?: string;
  priceRangePct?: number;
  minPrice?: number;
  maxPrice?: number;
  prepStatus?: 'found' | 'hold' | 'not_found';
  pickedByUid?: string;
  pickedByName?: string;
  pickedAt?: string;
}

export function resolveEffectivePriceRangePct(
  itemPct?: number | null,
  globalPct?: number | null
): number {
  if (typeof itemPct === 'number' && Number.isFinite(itemPct) && itemPct >= 0) {
    return itemPct;
  }
  if (typeof globalPct === 'number' && Number.isFinite(globalPct) && globalPct >= 0) {
    return globalPct;
  }
  return 0;
}

export function getPriceRange(
  price: number,
  pct: number | null = 0,
  minPrice?: number | null,
  maxPrice?: number | null
): string {
  if (!price || price <= 0) return 'N/A';
  if (
    minPrice !== undefined &&
    maxPrice !== undefined &&
    minPrice !== null &&
    maxPrice !== null &&
    minPrice > 0 &&
    maxPrice > 0
  ) {
    if (minPrice === maxPrice) {
      return `₹${minPrice.toLocaleString('en-IN')}`;
    }
    return `₹${minPrice.toLocaleString('en-IN')} - ₹${maxPrice.toLocaleString('en-IN')}`;
  }

  const safePct = typeof pct === 'number' && Number.isFinite(pct) && pct > 0 ? pct : 0;
  if (safePct === 0) {
    return `₹${price.toLocaleString('en-IN')}`;
  }

  const factor = safePct / 100;
  const min = Math.max(0, Math.round(price * (1 - factor)));
  const max = Math.round(price * (1 + factor));
  if (min === max) {
    return `₹${min.toLocaleString('en-IN')}`;
  }
  return `₹${min.toLocaleString('en-IN')} - ₹${max.toLocaleString('en-IN')}`;
}

export interface OrderCollaborator {
  uid: string;
  name: string;
  joinedAt: string;
}

export interface Order {
  id?: string;
  userUid: string;
  userName: string;
  userEmail: string;
  userFirmName?: string;
  items: OrderItem[];
  status: 'pending' | 'processing' | 'completed' | 'cancelled';
  createdAt: string;
  completedAt?: string;
  trackingNumber?: string;
  adminNotes?: string;
  salesmanNotes?: string;
  assignedSalesmanUid?: string;
  assignedSalesmanName?: string;
  collaborators?: OrderCollaborator[];
}

/**
 * Fast CDN-cached public storefront catalog (/api/products/public, Edge s-maxage=120).
 * Use this for customer storefront & salesman catalog browsing (~30ms Edge response, 0 Fast Origin Transfer on hits).
 */
export async function getPublicProducts(): Promise<Product[]> {
  try {
    const res = await fetch('/api/products/public', { credentials: 'same-origin' });
    if (res.ok) {
      const json = await res.json();
      if (json.success && Array.isArray(json.products)) {
        return json.products as Product[];
      }
    }
  } catch (err) {
    console.warn('getPublicProducts failed, falling back to /api/db/products:', err);
  }
  return getProducts();
}

export async function getProducts(): Promise<Product[]> {
  try {
    const res = await apiJson<{ success: boolean; products: Product[] }>('/api/db/products');
    return res.products || [];
  } catch (error) {
    console.warn('getProducts failed, attempting public API fallback:', error);
    if (typeof window !== 'undefined') {
      try {
        const res = await fetch('/api/products/public');
        if (res.ok) {
          const json = await res.json();
          if (json.success && Array.isArray(json.products)) {
            return json.products as Product[];
          }
        }
      } catch (apiErr) {
        console.error('Public products fetch failed:', apiErr);
      }
    }
    return [];
  }
}

export interface PaginatedProductsResult {
  products: Product[];
  lastVisible: string | null;
  hasMore: boolean;
}

export async function getProductsPaginated(
  lastVisibleCursor: string | null = null,
  batchSize: number = 15
): Promise<PaginatedProductsResult> {
  try {
    const params = new URLSearchParams({
      paginated: 'true',
      batchSize: String(batchSize),
    });
    if (lastVisibleCursor) {
      params.set('cursor', lastVisibleCursor);
    }
    const res = await apiJson<{
      success: boolean;
      products: Product[];
      lastVisible: string | null;
      hasMore: boolean;
    }>(`/api/db/products?${params.toString()}`);

    return {
      products: res.products || [],
      lastVisible: res.lastVisible ?? null,
      hasMore: Boolean(res.hasMore),
    };
  } catch (error) {
    console.warn('Error in getProductsPaginated, attempting public API fallback:', error);
    if (typeof window !== 'undefined') {
      try {
        const res = await fetch('/api/products/public');
        if (res.ok) {
          const json = await res.json();
          if (json.success && Array.isArray(json.products)) {
            return { products: json.products as Product[], lastVisible: null, hasMore: false };
          }
        }
      } catch {}
    }
    return { products: [], lastVisible: null, hasMore: false };
  }
}

export async function getProductById(id: string): Promise<Product | null> {
  if (!id) return null;
  try {
    const res = await apiJson<{ success: boolean; product: Product | null }>(
      `/api/db/products?id=${encodeURIComponent(id)}`
    );
    if (res.product) return res.product;
  } catch (error) {
    console.warn('getProductById failed, falling back to public API:', error);
  }

  if (typeof window !== 'undefined') {
    try {
      const res = await fetch(`/api/product/${encodeURIComponent(id)}`);
      if (res.ok) {
        const json = await res.json();
        if (json.success && json.product) {
          return json.product as Product;
        }
      }
    } catch (apiErr) {
      console.error('Public API getProductById fetch failed:', apiErr);
    }
  }
  return null;
}

export async function createProduct(product: Omit<Product, 'id' | 'createdAt'>): Promise<Product | null> {
  const res = await apiJson<{ success: boolean; product: Product }>('/api/db/products', {
    method: 'POST',
    body: JSON.stringify({ action: 'create', product }),
  });
  return res.product || null;
}

export async function updateProduct(
  id: string,
  details: Partial<Omit<Product, 'id' | 'createdAt'>>
): Promise<void> {
  await apiJson('/api/db/products', {
    method: 'PATCH',
    body: JSON.stringify({ id, details }),
  });
}

export async function deleteProduct(id: string): Promise<void> {
  await apiJson(`/api/db/products?id=${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export async function abandonProduct(id: string, reason = 'out_of_stock'): Promise<void> {
  await apiJson('/api/db/products', {
    method: 'POST',
    body: JSON.stringify({ action: 'abandon', id, reason }),
  });
}

export async function restoreProduct(id: string): Promise<void> {
  await apiJson('/api/db/products', {
    method: 'POST',
    body: JSON.stringify({ action: 'restore', id }),
  });
}

export async function abandonVariant(
  productId: string,
  variantIndexOrDesign: number | string,
  currentVariants?: ProductVariant[],
  reason = 'out_of_stock'
): Promise<void> {
  await apiJson('/api/db/products', {
    method: 'POST',
    body: JSON.stringify({ action: 'abandonVariant', productId, variantIndexOrDesign, currentVariants, reason }),
  });
}

export async function restoreVariant(
  productId: string,
  variantIndexOrDesign: number | string,
  currentVariants?: ProductVariant[]
): Promise<void> {
  await apiJson('/api/db/products', {
    method: 'POST',
    body: JSON.stringify({ action: 'restoreVariant', productId, variantIndexOrDesign, currentVariants }),
  });
}

// ─── 2-PERSON MAKER-CHECKER PRODUCT APPROVAL WORKFLOW ──────────────

export async function approveProduct(
  productId: string,
  reviewer: { uid: string; name: string; email: string },
  note: string = 'Approved for live catalog',
  isDirectSuperAdmin: boolean = false
): Promise<void> {
  await apiJson('/api/db/products', {
    method: 'POST',
    body: JSON.stringify({ action: 'approve', productId, reviewer, note, isDirectSuperAdmin }),
  });
}

export async function requestChangesOnProduct(
  productId: string,
  reviewer: { uid: string; name: string; email: string },
  reviewNotes: string
): Promise<void> {
  await apiJson('/api/db/products', {
    method: 'POST',
    body: JSON.stringify({ action: 'requestChanges', productId, reviewer, reviewNotes }),
  });
}

export async function updateProductWithApproval(
  productId: string,
  details: Partial<Omit<Product, 'id' | 'createdAt'>>,
  modifier: { uid: string; name: string; email: string },
  isDirectSuperAdmin: boolean = false,
  modificationNote?: string
): Promise<void> {
  await apiJson('/api/db/products', {
    method: 'POST',
    body: JSON.stringify({
      action: 'updateWithApproval',
      productId,
      details,
      modifier,
      isDirectSuperAdmin,
      modificationNote,
    }),
  });
}

export async function batchApproveProducts(
  productIds: string[],
  reviewer: { uid: string; name: string; email: string },
  note: string = 'Batch approved by second reviewer'
): Promise<{ approvedCount: number; skippedCount: number; errors: string[] }> {
  if (productIds.length === 0) return { approvedCount: 0, skippedCount: 0, errors: [] };
  const res = await apiJson<{
    success: boolean;
    approvedCount: number;
    skippedCount: number;
    errors: string[];
  }>('/api/db/products', {
    method: 'POST',
    body: JSON.stringify({ action: 'batchApprove', productIds, reviewer, note }),
  });
  return {
    approvedCount: res.approvedCount || 0,
    skippedCount: res.skippedCount || 0,
    errors: res.errors || [],
  };
}

// ─── ORDERS ─────────────────────────────────────────────────────────

export async function createOrder(order: Omit<Order, 'id' | 'createdAt' | 'status'>): Promise<Order | null> {
  try {
    const res = await apiJson<{ success: boolean; order: Order }>('/api/db/orders', {
      method: 'POST',
      body: JSON.stringify({ action: 'create', order }),
    });
    const createdOrder = res.order;
    notifyChannel('orders');

    // Send email & push notification alert (fire-and-forget, authenticated)
    try {
      const origin = typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000';
      apiJson('/api/send-email', {
        method: 'POST',
        body: JSON.stringify({ order: createdOrder, origin }),
      }).catch((err) => console.error('Email notification dispatch failed:', err));
    } catch (e) {
      console.error('Email notification fetch call failed:', e);
    }

    return createdOrder;
  } catch (error) {
    console.error('Error in createOrder:', error);
    return null;
  }
}

export async function getOrders(): Promise<Order[]> {
  try {
    const res = await apiJson<{ success: boolean; orders: Order[] }>('/api/db/orders');
    return res.orders || [];
  } catch (error) {
    console.error('Error in getOrders:', error);
    return [];
  }
}

export async function updateOrderStatus(
  orderId: string,
  status: 'pending' | 'processing' | 'completed' | 'cancelled'
): Promise<void> {
  await apiJson('/api/db/orders', {
    method: 'PATCH',
    body: JSON.stringify({ id: orderId, details: { status } }),
  });
  notifyChannel('orders');
}

export async function updateOrder(
  id: string,
  details: Partial<Omit<Order, 'id' | 'createdAt'>>
): Promise<void> {
  await apiJson('/api/db/orders', {
    method: 'PATCH',
    body: JSON.stringify({ id, details }),
  });
  notifyChannel('orders');
}

export async function deleteOrder(id: string): Promise<void> {
  await apiJson(`/api/db/orders?id=${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
  notifyChannel('orders');
}

export async function claimOrder(
  orderId: string,
  salesmanUid: string,
  salesmanName: string
): Promise<void> {
  await apiJson('/api/db/orders', {
    method: 'POST',
    body: JSON.stringify({ action: 'claim', orderId, salesmanUid, salesmanName }),
  });
  notifyChannel('orders');
}

export async function completeOrder(orderId: string): Promise<void> {
  await apiJson('/api/db/orders', {
    method: 'POST',
    body: JSON.stringify({ action: 'complete', orderId }),
  });
  notifyChannel('orders');
}

export async function releaseOrder(orderId: string): Promise<void> {
  await apiJson('/api/db/orders', {
    method: 'POST',
    body: JSON.stringify({ action: 'release', orderId }),
  });
  notifyChannel('orders');
}

export async function joinOrder(
  orderId: string,
  salesmanUid: string,
  salesmanName: string
): Promise<void> {
  await apiJson('/api/db/orders', {
    method: 'POST',
    body: JSON.stringify({ action: 'join', orderId, salesmanUid, salesmanName }),
  });
  notifyChannel('orders');
}

export async function leaveOrder(orderId: string, salesmanUid: string): Promise<void> {
  await apiJson('/api/db/orders', {
    method: 'POST',
    body: JSON.stringify({ action: 'leave', orderId, salesmanUid }),
  });
  notifyChannel('orders');
}

export async function updateOrderItemPrep(
  orderId: string,
  itemIndex: number,
  prepStatus: 'found' | 'hold' | 'not_found',
  salesmanUid: string,
  salesmanName: string
): Promise<void> {
  await apiJson('/api/db/orders', {
    method: 'POST',
    body: JSON.stringify({ action: 'updateItemPrep', orderId, itemIndex, prepStatus, salesmanUid, salesmanName }),
  });
  notifyChannel('orders');
}

export async function addSalesmanNote(orderId: string, note: string): Promise<void> {
  await apiJson('/api/db/orders', {
    method: 'POST',
    body: JSON.stringify({ action: 'addSalesmanNote', orderId, note }),
  });
  notifyChannel('orders');
}

// ─── PROFILE FIELDS ─────────────────────────────────────────────────

export interface ProfileField {
  id?: string;
  labelEn: string;
  labelHi: string;
  type: 'text' | 'number' | 'tel';
  required: boolean;
  createdAt: string;
}

export async function getProfileFields(): Promise<ProfileField[]> {
  try {
    const res = await apiJson<{ success: boolean; fields: ProfileField[] }>('/api/db/profile-fields');
    return res.fields || [];
  } catch (error) {
    console.error('Error in getProfileFields:', error);
    return [];
  }
}

export async function createProfileField(
  field: Omit<ProfileField, 'id' | 'createdAt'>
): Promise<ProfileField | null> {
  try {
    const res = await apiJson<{ success: boolean; field: ProfileField }>('/api/db/profile-fields', {
      method: 'POST',
      body: JSON.stringify({ field }),
    });
    return res.field || null;
  } catch (error) {
    console.error('Error in createProfileField:', error);
    return null;
  }
}

export async function deleteProfileField(fieldId: string): Promise<void> {
  await apiJson(`/api/db/profile-fields?id=${encodeURIComponent(fieldId)}`, {
    method: 'DELETE',
  });
}

export async function updateProfileField(
  fieldId: string,
  updates: Partial<Omit<ProfileField, 'id' | 'createdAt'>>
): Promise<void> {
  await apiJson('/api/db/profile-fields', {
    method: 'PATCH',
    body: JSON.stringify({ id: fieldId, updates }),
  });
}

export async function updateUserProfileDetails(
  uid: string,
  customDetails: Record<string, string>
): Promise<void> {
  await updateUserProfile(uid, { customDetails });
}

export async function completeUserProfileRegistration(
  uid: string,
  customDetails: Record<string, string>,
  name?: string
): Promise<void> {
  const details: Partial<Omit<UserProfile, 'uid' | 'createdAt'>> = {
    customDetails,
    registrationCompleted: true,
  };
  if (name) details.name = name;
  await updateUserProfile(uid, details);
}

export async function preRegisterUserProfile(
  profile: Omit<UserProfile, 'uid' | 'createdAt'>
): Promise<UserProfile | null> {
  try {
    const res = await apiJson<{ success: boolean; user: UserProfile }>('/api/db/users', {
      method: 'POST',
      body: JSON.stringify({ action: 'preRegister', profile }),
    });
    notifyChannel('users');
    return res.user || null;
  } catch (error) {
    console.error('Error in preRegisterUserProfile:', error);
    return null;
  }
}

// ─── GLOBAL SETTINGS ────────────────────────────────────────────────

export interface GlobalSettings {
  categories: string[];
  priceRangePct: number;
}

const DEFAULT_SETTINGS: GlobalSettings = {
  categories: ['Electronics', 'Fashion', 'Home & Kitchen', 'Beauty & Care', 'Furniture & Decor', 'Fitness'],
  priceRangePct: 0,
};

export async function getGlobalSettings(): Promise<GlobalSettings> {
  try {
    const res = await apiJson<{ success: boolean; settings: GlobalSettings }>('/api/db/settings');
    if (res.settings) {
      return {
        categories: res.settings.categories?.length ? res.settings.categories : DEFAULT_SETTINGS.categories,
        priceRangePct: res.settings.priceRangePct ?? DEFAULT_SETTINGS.priceRangePct,
      };
    }
  } catch (err) {
    console.warn('Error fetching global settings, attempting public fallback:', err);
  }

  if (typeof window !== 'undefined') {
    try {
      const res = await fetch('/api/settings/public');
      if (res.ok) {
        const json = await res.json();
        if (json.settings) {
          return {
            categories: json.settings.categories?.length ? json.settings.categories : DEFAULT_SETTINGS.categories,
            priceRangePct: json.settings.priceRangePct ?? DEFAULT_SETTINGS.priceRangePct,
          };
        }
      }
    } catch {}
  }

  return DEFAULT_SETTINGS;
}

export async function updateGlobalSettings(settings: Partial<GlobalSettings>): Promise<boolean> {
  try {
    await apiJson('/api/db/settings', {
      method: 'PATCH',
      body: JSON.stringify({ settings }),
    });
    return true;
  } catch (err) {
    console.error('Error updating global settings:', err);
    return false;
  }
}

// ─── STOCK ALERTS ───────────────────────────────────────────────────

export interface StockAlert {
  id?: string;
  productId: string;
  productName: string;
  reportedByUid: string;
  reportedByName: string;
  reason: string;
  createdAt: string;
  resolved: boolean;
  resolvedAt?: string;
}

export async function createStockAlert(
  alert: Omit<StockAlert, 'id' | 'createdAt' | 'resolved'>
): Promise<StockAlert | null> {
  try {
    const res = await apiJson<{ success: boolean; alert: StockAlert }>('/api/db/stock-alerts', {
      method: 'POST',
      body: JSON.stringify({ alert }),
    });
    notifyChannel('stock_alerts');
    return res.alert || null;
  } catch (error) {
    console.error('Error creating stock alert:', error);
    return null;
  }
}

export function subscribeToStockAlerts(callback: (alerts: StockAlert[]) => void): () => void {
  return createPollingSubscription(
    'stock_alerts',
    async () => {
      const res = await apiJson<{ success: boolean; alerts: StockAlert[] }>('/api/db/stock-alerts');
      return res.alerts || [];
    },
    callback,
    90000
  );
}

export async function resolveStockAlert(id: string): Promise<void> {
  await apiJson('/api/db/stock-alerts', {
    method: 'PATCH',
    body: JSON.stringify({ id }),
  });
  notifyChannel('stock_alerts');
}

// ─── ACTIVITY / AUDIT LOGS ──────────────────────────────────────────

export interface ActivityLog {
  id?: string;
  action: 'CREATE_PRODUCT' | 'UPDATE_PRODUCT' | 'DELETE_PRODUCT' | 'BATCH_DELETE_PRODUCTS' | 'TOGGLE_STOCK' | 'BULK_IMPORT' | 'ELIMINATE_STOCK';
  performerUid: string;
  performerName: string;
  performerEmail: string;
  performerRole?: string;
  details: string;
  targetProductId?: string;
  targetProductName?: string;
  timestamp: string;
}

export async function logActivity(
  entry: Omit<ActivityLog, 'id' | 'timestamp'>
): Promise<ActivityLog | null> {
  const newLog: ActivityLog = {
    id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    ...entry,
    timestamp: new Date().toISOString(),
  };

  try {
    const existingRaw = typeof window !== 'undefined' ? localStorage.getItem('admin_activity_logs') : null;
    const existingLogs: ActivityLog[] = existingRaw ? JSON.parse(existingRaw) : [];
    const updatedLogs = [newLog, ...existingLogs].slice(0, 200);
    if (typeof window !== 'undefined') {
      localStorage.setItem('admin_activity_logs', JSON.stringify(updatedLogs));
    }
  } catch (e) {
    console.warn('Could not save activity log to localStorage:', e);
  }

  try {
    const res = await apiJson<{ success: boolean; log: ActivityLog }>('/api/db/activity-logs', {
      method: 'POST',
      body: JSON.stringify({ entry: { ...entry, timestamp: newLog.timestamp } }),
    });
    notifyChannel('activity_logs');
    return res.log || newLog;
  } catch (error) {
    console.warn('Supabase activity log write notice (saved to local logs):', error);
    return newLog;
  }
}

export async function getActivityLogs(): Promise<ActivityLog[]> {
  try {
    const res = await apiJson<{ success: boolean; logs: ActivityLog[] }>('/api/db/activity-logs');
    return res.logs || [];
  } catch (error) {
    console.warn('Error fetching activity logs from Supabase:', error);
    try {
      const raw = typeof window !== 'undefined' ? localStorage.getItem('admin_activity_logs') : null;
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  }
}

export function subscribeToActivityLogs(callback: (logs: ActivityLog[]) => void): () => void {
  const getLocalLogs = (): ActivityLog[] => {
    try {
      const raw = typeof window !== 'undefined' ? localStorage.getItem('admin_activity_logs') : null;
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  };

  return createPollingSubscription(
    'activity_logs',
    async () => {
      const dbLogs = await getActivityLogs();
      const localLogs = getLocalLogs();
      const combined = [...dbLogs];
      localLogs.forEach((localItem) => {
        if (!combined.some((c) => c.timestamp === localItem.timestamp || (c.id && c.id === localItem.id))) {
          combined.push(localItem);
        }
      });
      combined.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
      return combined;
    },
    callback,
    90000
  );
}

// ─── ROLES ──────────────────────────────────────────────────────────

export type AdminTabKey = 'users' | 'staff' | 'orders' | 'products' | 'quick-shoot' | 'eliminate-stock' | 'stock-count' | 'barcode-master' | 'barcodes' | 'fields' | 'notifications' | 'logs' | 'roles';

export interface RolePermission {
  id: string;
  name: string;
  description?: string;
  allowedTabs: AdminTabKey[];
  createdAt?: string;
  isSystem?: boolean;
}

export const DEFAULT_SYSTEM_ROLES: RolePermission[] = [
  {
    id: 'admin',
    name: 'Super Admin',
    description: 'Full administrative power across all features and settings.',
    allowedTabs: ['users', 'staff', 'orders', 'products', 'quick-shoot', 'eliminate-stock', 'stock-count', 'barcode-master', 'barcodes', 'fields', 'notifications', 'logs', 'roles'],
    isSystem: true,
  },
  {
    id: 'sub-admin',
    name: 'Sub Admin',
    description: 'Management access for User Approvals, Order Requests, and Catalog.',
    allowedTabs: ['users', 'orders', 'products', 'quick-shoot', 'eliminate-stock', 'stock-count', 'barcode-master', 'barcodes', 'notifications'],
    isSystem: true,
  },
  {
    id: 'salesman',
    name: 'Salesman',
    description: 'Staff member managing order requests and product catalog.',
    allowedTabs: ['orders', 'products', 'quick-shoot', 'eliminate-stock', 'stock-count', 'barcodes'],
    isSystem: true,
  },
  {
    id: 'client',
    name: 'Client',
    description: 'B2B Wholesale Customer with storefront browsing access.',
    allowedTabs: [],
    isSystem: true,
  },
];

export function subscribeToRoles(callback: (roles: RolePermission[]) => void): () => void {
  return createPollingSubscription(
    'roles',
    async () => {
      try {
        const res = await apiJson<{ success: boolean; roles: RolePermission[] }>('/api/db/roles');
        const dbRoles = res.roles || [];
        const combined = [...DEFAULT_SYSTEM_ROLES];
        dbRoles.forEach((dbRole) => {
          const index = combined.findIndex((r) => r.id === dbRole.id);
          if (index >= 0) {
            combined[index] = { ...combined[index], ...dbRole };
          } else {
            combined.push(dbRole);
          }
        });
        return combined;
      } catch (err) {
        console.warn('Roles fetch notice (using default system roles):', err);
        return DEFAULT_SYSTEM_ROLES;
      }
    },
    callback,
    300000
  );
}

export async function saveRole(role: RolePermission): Promise<boolean> {
  if (!role.id) return false;
  try {
    await apiJson('/api/db/roles', {
      method: 'POST',
      body: JSON.stringify({ role }),
    });
    notifyChannel('roles');
    return true;
  } catch (err) {
    console.error('Failed to save role:', err);
    return false;
  }
}

export async function deleteRole(roleId: string): Promise<boolean> {
  if (!roleId) return false;
  try {
    await apiJson(`/api/db/roles?id=${encodeURIComponent(roleId)}`, {
      method: 'DELETE',
    });
    notifyChannel('roles');
    return true;
  } catch (err) {
    console.error('Failed to delete role:', err);
    return false;
  }
}
