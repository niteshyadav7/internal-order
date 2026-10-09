import { 
  getFirestore, 
  doc, 
  setDoc, 
  getDoc, 
  updateDoc, 
  collection, 
  getDocs, 
  query,
  where,
  addDoc,
  deleteDoc,
  deleteField,
  onSnapshot,
  orderBy,
  limit,
  startAfter,
  QueryDocumentSnapshot,
  DocumentData
} from 'firebase/firestore';
import { app } from './firebase';

export const db = app ? getFirestore(app) : null;

// Strip undefined values recursively — Firestore rejects them
function sanitizeForFirestore(obj: any): any {
  if (Array.isArray(obj)) return obj.map(sanitizeForFirestore);
  if (obj && typeof obj === 'object' && !(obj instanceof Date)) {
    return Object.fromEntries(
      Object.entries(obj)
        .filter(([, v]) => v !== undefined)
        .map(([k, v]) => [k, sanitizeForFirestore(v)])
    );
  }
  return obj;
}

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
  plainPassword?: string;  // Only for staff accounts created directly by admin
  fcmTokens?: string[];
}

// Create or retrieve user profile in Firestore
export async function getOrCreateUserProfile(
  uid: string,
  email: string,
  name: string
): Promise<UserProfile | null> {
  if (!db) {
    console.warn("Firestore is not initialized. Skipping profile query.");
    return null;
  }
  
  try {
    const userRef = doc(db, 'users', uid);
    const userSnap = await getDoc(userRef);

    if (userSnap.exists()) {
      return userSnap.data() as UserProfile;
    }

    // Check if user was pre-registered by Admin using their email
    const usersRef = collection(db, 'users');
    const emailList = Array.from(new Set([email, email.toLowerCase(), email.toUpperCase()]));
    const q = query(usersRef, where('email', 'in', emailList));
    const querySnapshot = await getDocs(q);
    let preRegisteredProfile: UserProfile | null = null;
    let oldDocId = '';
    
    querySnapshot.forEach((doc) => {
      const data = doc.data();
      if (data.email && data.email.toLowerCase() === email.toLowerCase()) {
        preRegisteredProfile = data as UserProfile;
        oldDocId = doc.id;
      }
    });

    if (preRegisteredProfile) {
      const profileData = preRegisteredProfile as UserProfile;
      const mergedProfile: UserProfile = {
        ...profileData,
        uid,
        registrationCompleted: profileData.registrationCompleted ?? false,
        role: profileData.role || 'client'
      };
      await setDoc(userRef, mergedProfile);
      
      if (oldDocId !== uid) {
        await deleteDoc(doc(db, 'users', oldDocId));
      }
      return mergedProfile;
    }

    const newProfile: UserProfile = {
      uid,
      email,
      name: name || email.split('@')[0],
      status: 'pending', // default status for any new signups
      createdAt: new Date().toISOString(),
      registrationCompleted: false,
      role: 'client'
    };

    await setDoc(userRef, newProfile);
    return newProfile;
  } catch (error) {
    console.error("Error in getOrCreateUserProfile:", error);
    return null;
  }
}

// Get user profile by UID
export async function getUserProfile(uid: string): Promise<UserProfile | null> {
  if (!db) return null;
  try {
    const userRef = doc(db, 'users', uid);
    const userSnap = await getDoc(userRef);
    return userSnap.exists() ? (userSnap.data() as UserProfile) : null;
  } catch (error) {
    console.error("Error in getUserProfile:", error);
    return null;
  }
}

// Sync and approve admin profile in Firestore under their real Auth UID
export async function syncAdminProfile(uid: string, email: string): Promise<void> {
  if (!db) return;
  try {
    const userRef = doc(db, 'users', uid);
    const userSnap = await getDoc(userRef);
    if (!userSnap.exists() || userSnap.data()?.status !== 'approved') {
      console.log("Syncing admin profile in Firestore under UID:", uid);
      await setDoc(userRef, {
        uid,
        email,
        name: 'System Admin',
        status: 'approved',
        createdAt: new Date().toISOString(),
        registrationCompleted: true,
        role: 'admin'
      }, { merge: true });
    }
  } catch (error) {
    console.error("Error in syncAdminProfile:", error);
  }
}

// Update user profile approval status
export async function updateUserProfileStatus(
  uid: string,
  status: 'pending' | 'approved' | 'rejected'
): Promise<void> {
  if (!db) return;
  try {
    const userRef = doc(db, 'users', uid);
    await updateDoc(userRef, { status });
  } catch (error) {
    console.error("Error in updateUserProfileStatus:", error);
    throw error;
  }
}

// Update user profile details (Admin)
export async function updateUserProfile(
  uid: string,
  details: Partial<Omit<UserProfile, 'uid' | 'createdAt'>>
): Promise<void> {
  if (!db) return;
  try {
    const userRef = doc(db, 'users', uid);
    await updateDoc(userRef, details);
  } catch (error) {
    console.error("Error in updateUserProfile:", error);
    throw error;
  }
}

// Delete user profile (Admin)
export async function deleteUserProfile(uid: string): Promise<void> {
  if (!db) return;
  try {
    const userRef = doc(db, 'users', uid);
    await deleteDoc(userRef);
  } catch (error) {
    console.error("Error in deleteUserProfile:", error);
    throw error;
  }
}

// Get all user profiles (for Admin view)
export async function getAllUserProfiles(): Promise<UserProfile[]> {
  if (!db) return [];
  try {
    const usersRef = collection(db, 'users');
    const q = query(usersRef);
    const querySnapshot = await getDocs(q);
    const users: UserProfile[] = [];
    querySnapshot.forEach((doc) => {
      users.push(doc.data() as UserProfile);
    });
    // Sort by join date descending
    return users.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  } catch (error) {
    console.error("Error in getAllUserProfiles:", error);
    return [];
  }
}

// Subscribe to all user profiles in real-time (for Admin view)
export function subscribeToUserProfiles(callback: (users: UserProfile[]) => void): () => void {
  if (!db) return () => {};
  try {
    const usersRef = collection(db, 'users');
    const q = query(usersRef);
    const unsubscribe = onSnapshot(q, (querySnapshot) => {
      const users: UserProfile[] = [];
      querySnapshot.forEach((doc) => {
        users.push(doc.data() as UserProfile);
      });
      // Sort by join date descending
      users.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
      callback(users);
    }, (error) => {
      console.error("Error subscribing to user profiles:", error);
    });
    return unsubscribe;
  } catch (error) {
    console.error("Failed to setup real-time subscription:", error);
    return () => {};
  }
}

// Subscribe to all orders in real-time (for Admin view)
export function subscribeToOrders(callback: (orders: Order[]) => void): () => void {
  if (!db) return () => {};
  try {
    const ordersRef = collection(db, 'orders');
    const q = query(ordersRef);
    const unsubscribe = onSnapshot(q, (querySnapshot) => {
      const orders: Order[] = [];
      querySnapshot.forEach((doc) => {
        orders.push({ id: doc.id, ...doc.data() } as Order);
      });
      // Sort by creation date descending
      orders.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
      callback(orders);
    }, (error) => {
      console.error("Error subscribing to orders:", error);
    });
    return unsubscribe;
  } catch (error) {
    console.error("Failed to setup real-time orders subscription:", error);
    return () => {};
  }
}

// Product Image Entry
export interface ProductImage {
  url: string;       // base64 data URL or http URL
  label: string;     // Auto-generated: "Image 1", "Image 2", etc.
}

// Product Variant/Model Option
export interface ProductVariant {
  id: string;        // auto-generated unique ID
  name: string;      // e.g. "Red", "128GB", "Model-A", "C503-2"
  imageIndex: number; // which image from images[] to show for this variant
  location?: string; // Location No (Rack/Shelf/Bin/Folder)
  designNo?: string; // Design No / Code
  inStock?: boolean; // Stock availability for this specific design (default true)
  isAbandoned?: boolean;     // Soft-archive flag: out of stock/abandoned designs preserved in DB
  abandonedAt?: string;     // ISO timestamp when marked abandoned
  abandonedReason?: string; // Optional reason (e.g. 'salesman_unfound', 'bulk_out_of_stock', 'admin_archive')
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

// Product Interface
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
  location?: string;             // Product Location No (Rack/Shelf/Bin)
  brand?: string;                // Brand Name
  images?: ProductImage[];      // Multiple product images
  variants?: ProductVariant[];  // Model/variant options
  priceRangePct?: number;       // Custom product price variance % override
  minPrice?: number;            // Custom product minimum price override
  maxPrice?: number;            // Custom product maximum price override
  isAbandoned?: boolean;        // Soft-archive flag: out of stock/abandoned products preserved in DB
  abandonedAt?: string;        // ISO timestamp when marked abandoned
  abandonedReason?: string;    // Reason for archiving
  approvalStatus?: ProductApprovalStatus; // Default: 'approved' for live catalog
  createdBy?: UserAuditRef;    // Creator details
  lastModifiedBy?: UserAuditRef; // Last editor/fixer details
  approvedBy?: UserAuditRef;   // Final approver details
  approvalHistory?: ProductApprovalRecord[]; // Audit trail
  reviewNotes?: string;        // Feedback or fix details
}

// Order Item Interface
export interface OrderItem {
  productId: string;
  nameEn: string;
  nameHi: string;
  price: number;
  unit: string;
  quantity: number;
  code?: string;
  design?: string;
  location?: string;             // Location No
  designNo?: string;             // Variant Design No
  brand?: string;                // Brand Name
  selectedVariant?: string;     // Variant name chosen by user
  selectedImageUrl?: string;    // Image URL of selected variant (for PDF)
  priceRangePct?: number;       // Snapshot of custom price variance % override
  minPrice?: number;            // Snapshot of custom min price override
  maxPrice?: number;            // Snapshot of custom max price override
  prepStatus?: 'found' | 'hold' | 'not_found'; // Salesman packing status
  pickedByUid?: string;         // Salesman UID who picked/marked this item
  pickedByName?: string;        // Salesman Name who picked/marked this item
  pickedAt?: string;            // Timestamp when item status was updated
}

// Helper to format price range (protects from changing daily rate issues)
export function getPriceRange(price: number, pct: number = 5, minPrice?: number, maxPrice?: number): string {
  if (!price || price <= 0) return 'N/A';
  if (minPrice !== undefined && maxPrice !== undefined && minPrice !== null && maxPrice !== null && minPrice > 0 && maxPrice > 0) {
    return `₹${minPrice.toLocaleString('en-IN')} - ₹${maxPrice.toLocaleString('en-IN')}`;
  }
  if (pct === 0) {
    return `₹${price.toLocaleString('en-IN')} - ₹${price.toLocaleString('en-IN')}`;
  }
  const factor = pct / 100;
  let min = price * (1 - factor);
  let max = price * (1 + factor);
  if (price >= 10000) {
    min = Math.floor(min / 1000) * 1000;
    max = Math.ceil(max / 1000) * 1000;
  } else if (price >= 1000) {
    min = Math.floor(min / 100) * 100;
    max = Math.ceil(max / 100) * 100;
  } else {
    min = Math.floor(min / 10) * 10;
    max = Math.ceil(max / 10) * 10;
  }
  return `₹${min.toLocaleString('en-IN')} - ₹${max.toLocaleString('en-IN')}`;
}

export interface OrderCollaborator {
  uid: string;
  name: string;
  joinedAt: string;
}

// Order Interface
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

// Fetch all products from Firestore
export async function getProducts(): Promise<Product[]> {
  if (db) {
    try {
      const productsRef = collection(db, 'products');
      const q = query(productsRef);
      const querySnapshot = await getDocs(q);
      const products: Product[] = [];
      querySnapshot.forEach((doc) => {
        products.push({ id: doc.id, ...doc.data() } as Product);
      });
      // Sort by creation date descending
      if (products.length > 0) {
        return products.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
      }
    } catch (error) {
      console.warn("Client Firestore getProducts blocked or failed, attempting public API fallback:", error);
    }
  }

  // Fallback to public products endpoint for guests / unauthenticated visitors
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
      console.error("Public products fetch failed:", apiErr);
    }
  }

  return [];
}

export interface PaginatedProductsResult {
  products: Product[];
  lastVisible: QueryDocumentSnapshot<DocumentData> | null;
  hasMore: boolean;
}

// Fetch products from Firestore paginated in batches
export async function getProductsPaginated(
  lastVisibleDoc: QueryDocumentSnapshot<DocumentData> | null = null,
  batchSize: number = 15
): Promise<PaginatedProductsResult> {
  if (!db) return { products: [], lastVisible: null, hasMore: false };
  try {
    const productsRef = collection(db, 'products');
    let q;
    if (lastVisibleDoc) {
      q = query(
        productsRef,
        orderBy('createdAt', 'desc'),
        startAfter(lastVisibleDoc),
        limit(batchSize)
      );
    } else {
      q = query(
        productsRef,
        orderBy('createdAt', 'desc'),
        limit(batchSize)
      );
    }
    const querySnapshot = await getDocs(q);
    const products: Product[] = [];
    querySnapshot.forEach((doc) => {
      products.push({ id: doc.id, ...doc.data() } as Product);
    });

    const lastVisible = querySnapshot.docs[querySnapshot.docs.length - 1] || null;
    const hasMore = querySnapshot.docs.length === batchSize;

    return { products, lastVisible, hasMore };
  } catch (error) {
    console.warn("Error in getProductsPaginated, attempting public API fallback:", error);
    // If client pagination fails due to auth, fetch public catalog
    if (typeof window !== 'undefined') {
      try {
        const res = await fetch('/api/products/public');
        if (res.ok) {
          const json = await res.json();
          if (json.success && Array.isArray(json.products)) {
            return { products: json.products as Product[], lastVisible: null, hasMore: false };
          }
        }
      } catch (e) {}
    }
    return { products: [], lastVisible: null, hasMore: false };
  }
}

// Fetch a single product by Firestore Document ID or Product Code fallback
export async function getProductById(id: string): Promise<Product | null> {
  if (!id) return null;
  if (db) {
    try {
      // 1. Try fetching by Firestore Document ID
      const docRef = doc(db, 'products', id);
      const docSnap = await getDoc(docRef);
      if (docSnap.exists()) {
        return { id: docSnap.id, ...docSnap.data() } as Product;
      }

      // 2. Fallback: Search by exact product code (e.g. 'C503')
      const productsRef = collection(db, 'products');
      const qCode = query(productsRef, where('code', '==', id), limit(1));
      const codeSnap = await getDocs(qCode);
      if (!codeSnap.empty) {
        const firstDoc = codeSnap.docs[0];
        return { id: firstDoc.id, ...firstDoc.data() } as Product;
      }

      // 3. Fallback: Try uppercase code
      const upperId = id.toUpperCase();
      if (upperId !== id) {
        const qUpper = query(productsRef, where('code', '==', upperId), limit(1));
        const upperSnap = await getDocs(qUpper);
        if (!upperSnap.empty) {
          const firstDoc = upperSnap.docs[0];
          return { id: firstDoc.id, ...firstDoc.data() } as Product;
        }
      }
    } catch (error) {
      console.warn("Client Firestore getProductById failed or permission denied, falling back to public API:", error);
    }
  }

  // 4. Reliable Public API Fallback (Works for logged out users, guest links, incognito windows)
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
      console.error("Public API getProductById fetch failed:", apiErr);
    }
  }

  return null;
}

// Add a new product (Admin)
export async function createProduct(product: Omit<Product, 'id' | 'createdAt'>): Promise<Product | null> {
  if (!db) return null;
  try {
    const productsRef = collection(db, 'products');
    const newProduct = sanitizeForFirestore({
      inStock: true,
      approvalStatus: product.approvalStatus || 'pending_review',
      ...product,
      createdAt: new Date().toISOString()
    });
    const docRef = await addDoc(productsRef, newProduct);
    return { id: docRef.id, ...newProduct };
  } catch (error) {
    console.error("Error in createProduct:", error);
    throw error;
  }
}

// Update product details (Admin)
export async function updateProduct(
  id: string,
  details: Partial<Omit<Product, 'id' | 'createdAt'>>
): Promise<void> {
  if (!db) return;
  try {
    const productRef = doc(db, 'products', id);
    await updateDoc(productRef, sanitizeForFirestore(details));
  } catch (error) {
    console.error("Error in updateProduct:", error);
    throw error;
  }
}

// Delete product (Admin) - permanent deletion
export async function deleteProduct(id: string): Promise<void> {
  if (!db) return;
  try {
    const productRef = doc(db, 'products', id);
    await deleteDoc(productRef);
  } catch (error) {
    console.error("Error in deleteProduct:", error);
    throw error;
  }
}

// Soft-Archive Product to Abandoned (No database deletion)
export async function abandonProduct(id: string, reason = 'out_of_stock'): Promise<void> {
  if (!db) return;
  try {
    const productRef = doc(db, 'products', id);
    await updateDoc(productRef, {
      isAbandoned: true,
      inStock: false,
      abandonedAt: new Date().toISOString(),
      abandonedReason: reason
    });
  } catch (error) {
    console.error("Error in abandonProduct:", error);
    throw error;
  }
}

// Restore Product from Abandoned back to Active
export async function restoreProduct(id: string): Promise<void> {
  if (!db) return;
  try {
    const productRef = doc(db, 'products', id);
    await updateDoc(productRef, {
      isAbandoned: false,
      inStock: true,
      abandonedAt: deleteField(),
      abandonedReason: deleteField()
    });
  } catch (error) {
    console.error("Error in restoreProduct:", error);
    throw error;
  }
}

// Soft-Archive Specific Variant/Design to Abandoned (No database deletion)
export async function abandonVariant(
  productId: string,
  variantIndexOrDesign: number | string,
  currentVariants?: ProductVariant[],
  reason = 'out_of_stock'
): Promise<void> {
  if (!db) return;
  try {
    const productRef = doc(db, 'products', productId);
    let variants = currentVariants;
    if (!variants) {
      const snap = await getDoc(productRef);
      variants = snap.exists() ? (snap.data()?.variants || []) : [];
    }

    const updatedVariants = (variants || []).map((v, idx) => {
      const isMatch = typeof variantIndexOrDesign === 'number' 
        ? idx === variantIndexOrDesign
        : (v.designNo?.toLowerCase() === variantIndexOrDesign.toLowerCase() || v.name?.toLowerCase() === variantIndexOrDesign.toLowerCase());
      if (isMatch) {
        return {
          ...v,
          isAbandoned: true,
          inStock: false,
          abandonedAt: new Date().toISOString(),
          abandonedReason: reason
        };
      }
      return v;
    });

    const allVariantsAbandoned = updatedVariants.length > 0 && updatedVariants.every(v => v.isAbandoned || v.inStock === false);
    await updateDoc(productRef, {
      variants: updatedVariants,
      ...(allVariantsAbandoned ? { inStock: false, isAbandoned: true, abandonedAt: new Date().toISOString() } : {})
    });
  } catch (error) {
    console.error("Error in abandonVariant:", error);
    throw error;
  }
}

// Restore Specific Variant/Design from Abandoned back to Active
export async function restoreVariant(
  productId: string,
  variantIndexOrDesign: number | string,
  currentVariants?: ProductVariant[]
): Promise<void> {
  if (!db) return;
  try {
    const productRef = doc(db, 'products', productId);
    let variants = currentVariants;
    if (!variants) {
      const snap = await getDoc(productRef);
      variants = snap.exists() ? (snap.data()?.variants || []) : [];
    }

    const updatedVariants = (variants || []).map((v, idx) => {
      const isMatch = typeof variantIndexOrDesign === 'number'
        ? idx === variantIndexOrDesign
        : (v.designNo?.toLowerCase() === variantIndexOrDesign.toLowerCase() || v.name?.toLowerCase() === variantIndexOrDesign.toLowerCase());
      if (isMatch) {
        return {
          ...v,
          isAbandoned: false,
          inStock: true,
          abandonedAt: undefined,
          abandonedReason: undefined
        };
      }
      return v;
    });

    await updateDoc(productRef, {
      variants: updatedVariants,
      inStock: true,
      isAbandoned: false
    });
  } catch (error) {
    console.error("Error in restoreVariant:", error);
    throw error;
  }
}

// ─── 2-PERSON MAKER-CHECKER PRODUCT APPROVAL WORKFLOW ──────────────

// Approve Product (Maker-Checker 2-Person Verification or Super Admin Direct)
export async function approveProduct(
  productId: string,
  reviewer: { uid: string; name: string; email: string },
  note: string = 'Approved for live catalog',
  isDirectSuperAdmin: boolean = false
): Promise<void> {
  if (!db) return;
  try {
    const productRef = doc(db, 'products', productId);
    const snap = await getDoc(productRef);
    if (!snap.exists()) throw new Error('Product not found in database');
    const data = snap.data() as Product;

    // Maker-Checker policy enforcement:
    // A staff member cannot approve a product they created or last modified (unless Super Admin)
    if (!isDirectSuperAdmin) {
      const lastAuthorUid = data.lastModifiedBy?.uid || data.createdBy?.uid;
      if (lastAuthorUid && lastAuthorUid === reviewer.uid) {
        throw new Error('Maker-Checker Policy: You cannot approve a product you created or last modified. A second reviewer must sign off.');
      }
    }

    const newRecord: ProductApprovalRecord = {
      action: isDirectSuperAdmin ? 'DIRECT_PUBLISHED' : 'APPROVED',
      userUid: reviewer.uid,
      userName: reviewer.name,
      userEmail: reviewer.email,
      timestamp: new Date().toISOString(),
      note
    };

    const currentHistory = Array.isArray(data.approvalHistory) ? data.approvalHistory : [];

    await updateDoc(productRef, {
      approvalStatus: 'approved',
      approvedBy: {
        uid: reviewer.uid,
        name: reviewer.name,
        email: reviewer.email,
        at: new Date().toISOString()
      },
      approvalHistory: [...currentHistory, newRecord],
      reviewNotes: deleteField()
    });
  } catch (error) {
    console.error("Error in approveProduct:", error);
    throw error;
  }
}

// Request Changes or Report Bug on Product
export async function requestChangesOnProduct(
  productId: string,
  reviewer: { uid: string; name: string; email: string },
  reviewNotes: string
): Promise<void> {
  if (!db) return;
  try {
    const productRef = doc(db, 'products', productId);
    const snap = await getDoc(productRef);
    if (!snap.exists()) throw new Error('Product not found in database');
    const data = snap.data() as Product;

    const newRecord: ProductApprovalRecord = {
      action: 'CHANGES_REQUESTED',
      userUid: reviewer.uid,
      userName: reviewer.name,
      userEmail: reviewer.email,
      timestamp: new Date().toISOString(),
      note: reviewNotes
    };

    const currentHistory = Array.isArray(data.approvalHistory) ? data.approvalHistory : [];

    await updateDoc(productRef, {
      approvalStatus: 'changes_requested',
      lastModifiedBy: {
        uid: reviewer.uid,
        name: reviewer.name,
        email: reviewer.email,
        at: new Date().toISOString()
      },
      reviewNotes,
      approvalHistory: [...currentHistory, newRecord]
    });
  } catch (error) {
    console.error("Error in requestChangesOnProduct:", error);
    throw error;
  }
}

// Update Product with Modification Tracking for Approval
export async function updateProductWithApproval(
  productId: string,
  details: Partial<Omit<Product, 'id' | 'createdAt'>>,
  modifier: { uid: string; name: string; email: string },
  isDirectSuperAdmin: boolean = false,
  modificationNote?: string
): Promise<void> {
  if (!db) return;
  try {
    const productRef = doc(db, 'products', productId);
    const snap = await getDoc(productRef);
    if (!snap.exists()) throw new Error('Product not found');
    const existing = snap.data() as Product;

    const newRecord: ProductApprovalRecord = {
      action: isDirectSuperAdmin ? 'DIRECT_PUBLISHED' : 'EDITED',
      userUid: modifier.uid,
      userName: modifier.name,
      userEmail: modifier.email,
      timestamp: new Date().toISOString(),
      note: modificationNote || 'Product details updated'
    };

    const currentHistory = Array.isArray(existing.approvalHistory) ? existing.approvalHistory : [];

    const updatePayload: any = {
      ...sanitizeForFirestore(details),
      lastModifiedBy: {
        uid: modifier.uid,
        name: modifier.name,
        email: modifier.email,
        at: new Date().toISOString()
      },
      approvalHistory: [...currentHistory, newRecord]
    };

    if (isDirectSuperAdmin) {
      updatePayload.approvalStatus = 'approved';
      updatePayload.approvedBy = {
        uid: modifier.uid,
        name: modifier.name,
        email: modifier.email,
        at: new Date().toISOString()
      };
      updatePayload.reviewNotes = deleteField();
    } else {
      // Non-superadmin edit puts it back to pending review so 2nd person must re-verify
      updatePayload.approvalStatus = 'pending_review';
    }

    await updateDoc(productRef, updatePayload);
  } catch (error) {
    console.error("Error in updateProductWithApproval:", error);
    throw error;
  }
}

// Batch Approve Products (Checker Multi-Item Approval with Self-Approval Guard)
export async function batchApproveProducts(
  productIds: string[],
  reviewer: { uid: string; name: string; email: string },
  note: string = 'Batch approved by second reviewer'
): Promise<{ approvedCount: number; skippedCount: number; errors: string[] }> {
  if (!db || productIds.length === 0) return { approvedCount: 0, skippedCount: 0, errors: [] };
  let approvedCount = 0;
  let skippedCount = 0;
  const errors: string[] = [];

  for (const pid of productIds) {
    try {
      const productRef = doc(db, 'products', pid);
      const snap = await getDoc(productRef);
      if (!snap.exists()) continue;
      const data = snap.data() as Product;

      // Maker-Checker: Uploader/Modifier cannot approve their own item
      const lastAuthorUid = data.lastModifiedBy?.uid || data.createdBy?.uid;
      if (lastAuthorUid && lastAuthorUid === reviewer.uid) {
        skippedCount++;
        errors.push(`"${data.nameEn}": Self-approval restricted (you uploaded or modified this item).`);
        continue;
      }

      const newRecord: ProductApprovalRecord = {
        action: 'APPROVED',
        userUid: reviewer.uid,
        userName: reviewer.name,
        userEmail: reviewer.email,
        timestamp: new Date().toISOString(),
        note
      };

      const currentHistory = Array.isArray(data.approvalHistory) ? data.approvalHistory : [];

      await updateDoc(productRef, {
        approvalStatus: 'approved',
        approvedBy: {
          uid: reviewer.uid,
          name: reviewer.name,
          email: reviewer.email,
          at: new Date().toISOString()
        },
        approvalHistory: [...currentHistory, newRecord],
        reviewNotes: deleteField()
      });
      approvedCount++;
    } catch (err: any) {
      errors.push(`Error approving product ${pid}: ${err.message || String(err)}`);
    }
  }

  return { approvedCount, skippedCount, errors };
}



// Create a new order (User)
export async function createOrder(order: Omit<Order, 'id' | 'createdAt' | 'status'>): Promise<Order | null> {
  if (!db) return null;
  try {
    const ordersRef = collection(db, 'orders');
    const newOrder = sanitizeForFirestore({
      ...order,
      status: 'pending' as const,
      createdAt: new Date().toISOString()
    });
    const docRef = await addDoc(ordersRef, newOrder);
    const createdOrder = { id: docRef.id, ...newOrder };

    // Send email notification alert (fire-and-forget style to avoid blocking the user)
    try {
      const origin = typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000';
      fetch('/api/send-email', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          order: createdOrder,
          origin
        })
      }).catch(err => console.error("Email notification dispatch failed:", err));
    } catch (e) {
      console.error("Email notification fetch call failed:", e);
    }

    return createdOrder;
  } catch (error) {
    console.error("Error in createOrder:", error);
    return null;
  }
}

// Fetch all orders (Admin)
export async function getOrders(): Promise<Order[]> {
  if (!db) return [];
  try {
    const ordersRef = collection(db, 'orders');
    const q = query(ordersRef);
    const querySnapshot = await getDocs(q);
    const orders: Order[] = [];
    querySnapshot.forEach((doc) => {
      orders.push({ id: doc.id, ...doc.data() } as Order);
    });
    // Sort by creation date descending (latest orders first)
    return orders.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  } catch (error) {
    console.error("Error in getOrders:", error);
    return [];
  }
}

// Update order status (Admin)
export async function updateOrderStatus(
  orderId: string,
  status: 'pending' | 'processing' | 'completed' | 'cancelled'
): Promise<void> {
  if (!db) return;
  try {
    const orderRef = doc(db, 'orders', orderId);
    await updateDoc(orderRef, { status });
  } catch (error) {
    console.error("Error in updateOrderStatus:", error);
    throw error;
  }
}

// Profile Field Interface
export interface ProfileField {
  id?: string;
  labelEn: string;
  labelHi: string;
  type: 'text' | 'number' | 'tel';
  required: boolean;
  createdAt: string;
}

// Fetch all custom profile fields defined by Admin
export async function getProfileFields(): Promise<ProfileField[]> {
  if (!db) return [];
  try {
    const fieldsRef = collection(db, 'profile_fields');
    const q = query(fieldsRef);
    const querySnapshot = await getDocs(q);
    const fields: ProfileField[] = [];
    querySnapshot.forEach((doc) => {
      fields.push({ id: doc.id, ...doc.data() } as ProfileField);
    });
    
    // Seed default fields only once using a metadata initialization flag
    const initRef = doc(db, 'metadata', 'fields_init');
    const initSnap = await getDoc(initRef);
    if (!initSnap.exists()) {
      const defaultField = { labelEn: "Firm Name", labelHi: "फर्म का नाम", type: "text" as const, required: true };
      const created = await createProfileField(defaultField);
      if (created) fields.push(created);
      await setDoc(initRef, { initialized: true });
    }
    
    // Sort by creation date
    return fields.sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
  } catch (error) {
    console.error("Error in getProfileFields:", error);
    return [];
  }
}

// Create a new profile field (Admin)
export async function createProfileField(field: Omit<ProfileField, 'id' | 'createdAt'>): Promise<ProfileField | null> {
  if (!db) return null;
  try {
    const fieldsRef = collection(db, 'profile_fields');
    const newField = {
      ...field,
      createdAt: new Date().toISOString()
    };
    const docRef = await addDoc(fieldsRef, newField);
    return { id: docRef.id, ...newField };
  } catch (error) {
    console.error("Error in createProfileField:", error);
    return null;
  }
}

// Delete a profile field (Admin)
export async function deleteProfileField(fieldId: string): Promise<void> {
  if (!db) return;
  try {
    const fieldRef = doc(db, 'profile_fields', fieldId);
    await deleteDoc(fieldRef);
  } catch (error) {
    console.error("Error in deleteProfileField:", error);
    throw error;
  }
}

// Update a profile field (Admin)
export async function updateProfileField(
  fieldId: string,
  updates: Partial<Omit<ProfileField, 'id' | 'createdAt'>>
): Promise<void> {
  if (!db) return;
  try {
    const fieldRef = doc(db, 'profile_fields', fieldId);
    await updateDoc(fieldRef, updates);
  } catch (error) {
    console.error("Error in updateProfileField:", error);
    throw error;
  }
}

// Update User Custom Profile Details (User)
export async function updateUserProfileDetails(
  uid: string,
  customDetails: Record<string, string>
): Promise<void> {
  if (!db) return;
  try {
    const userRef = doc(db, 'users', uid);
    await updateDoc(userRef, { customDetails });
  } catch (error) {
    console.error("Error in updateUserProfileDetails:", error);
    throw error;
  }
}

// Complete User Profile Registration (User)
export async function completeUserProfileRegistration(
  uid: string,
  customDetails: Record<string, string>,
  name?: string
): Promise<void> {
  if (!db) return;
  try {
    const userRef = doc(db, 'users', uid);
    const updateData: any = {
      customDetails,
      registrationCompleted: true
    };
    if (name) {
      updateData.name = name;
    }
    await updateDoc(userRef, updateData);
  } catch (error) {
    console.error("Error in completeUserProfileRegistration:", error);
    throw error;
  }
}

// Update order details (User/Admin)
export async function updateOrder(
  id: string,
  details: Partial<Omit<Order, 'id' | 'createdAt'>>
): Promise<void> {
  if (!db) return;
  try {
    const orderRef = doc(db, 'orders', id);
    await updateDoc(orderRef, details);
  } catch (error) {
    console.error("Error in updateOrder:", error);
    throw error;
  }
}

// Delete / Cancel order (User/Admin)
export async function deleteOrder(id: string): Promise<void> {
  if (!db) return;
  try {
    const orderRef = doc(db, 'orders', id);
    await deleteDoc(orderRef);
  } catch (error) {
    console.error("Error in deleteOrder:", error);
    throw error;
  }
}

// Pre-register user profiles (Admin)
export async function preRegisterUserProfile(
  profile: Omit<UserProfile, 'uid' | 'createdAt'>
): Promise<UserProfile | null> {
  if (!db) return null;
  try {
    const usersRef = collection(db, 'users');
    const newProfile = {
      ...profile,
      uid: '', // generated empty until they sign up
      createdAt: new Date().toISOString()
    };
    const docRef = await addDoc(usersRef, newProfile);
    return { ...newProfile, uid: docRef.id } as any;
  } catch (error) {
    console.error("Error in preRegisterUserProfile:", error);
    return null;
  }
}

// Claim order (Salesman)
export async function claimOrder(
  orderId: string,
  salesmanUid: string,
  salesmanName: string
): Promise<void> {
  if (!db) return;
  try {
    const orderRef = doc(db, 'orders', orderId);
    await updateDoc(orderRef, {
      status: 'processing',
      assignedSalesmanUid: salesmanUid,
      assignedSalesmanName: salesmanName
    });
  } catch (error) {
    console.error("Error in claimOrder:", error);
    throw error;
  }
}

// Complete / Dispatch order (Salesman)
export async function completeOrder(orderId: string): Promise<void> {
  if (!db) return;
  try {
    const orderRef = doc(db, 'orders', orderId);
    await updateDoc(orderRef, { status: 'completed' });
  } catch (error) {
    console.error("Error in completeOrder:", error);
    throw error;
  }
}

// Release order back to queue (Salesman)
export async function releaseOrder(orderId: string): Promise<void> {
  if (!db) return;
  try {
    const orderRef = doc(db, 'orders', orderId);
    await updateDoc(orderRef, {
      status: 'pending',
      assignedSalesmanUid: null,
      assignedSalesmanName: null,
      collaborators: []
    });
  } catch (error) {
    console.error("Error in releaseOrder:", error);
    throw error;
  }
}

// Join an in-progress order as a co-picker (Salesman Co-Sharing)
export async function joinOrder(
  orderId: string,
  salesmanUid: string,
  salesmanName: string
): Promise<void> {
  if (!db) return;
  try {
    const orderRef = doc(db, 'orders', orderId);
    const snap = await getDoc(orderRef);
    if (!snap.exists()) throw new Error("Order not found");
    const data = snap.data() as Order;
    const currentCollaborators = data.collaborators || [];
    // Don't duplicate if already primary or already in collaborators
    if (data.assignedSalesmanUid === salesmanUid || currentCollaborators.some(c => c.uid === salesmanUid)) {
      return;
    }
    const updatedCollaborators = [
      ...currentCollaborators,
      {
        uid: salesmanUid,
        name: salesmanName,
        joinedAt: new Date().toISOString()
      }
    ];
    await updateDoc(orderRef, {
      collaborators: updatedCollaborators,
      status: 'processing'
    });
  } catch (error) {
    console.error("Error in joinOrder:", error);
    throw error;
  }
}

// Leave an order (Salesman Co-Sharing)
export async function leaveOrder(
  orderId: string,
  salesmanUid: string
): Promise<void> {
  if (!db) return;
  try {
    const orderRef = doc(db, 'orders', orderId);
    const snap = await getDoc(orderRef);
    if (!snap.exists()) throw new Error("Order not found");
    const data = snap.data() as Order;
    const currentCollaborators = (data.collaborators || []).filter(c => c.uid !== salesmanUid);

    // If primary salesman is leaving
    if (data.assignedSalesmanUid === salesmanUid) {
      if (currentCollaborators.length > 0) {
        // Promote first collaborator to primary
        const newPrimary = currentCollaborators[0];
        const remainingCollaborators = currentCollaborators.slice(1);
        await updateDoc(orderRef, {
          assignedSalesmanUid: newPrimary.uid,
          assignedSalesmanName: newPrimary.name,
          collaborators: remainingCollaborators
        });
      } else {
        // No one left, release back to pending
        await updateDoc(orderRef, {
          status: 'pending',
          assignedSalesmanUid: null,
          assignedSalesmanName: null,
          collaborators: []
        });
      }
    } else {
      // Just removing from collaborators list
      await updateDoc(orderRef, {
        collaborators: currentCollaborators
      });
    }
  } catch (error) {
    console.error("Error in leaveOrder:", error);
    throw error;
  }
}

// Update single item prep status in real-time (Collaborative Picking)
export async function updateOrderItemPrep(
  orderId: string,
  itemIndex: number,
  prepStatus: 'found' | 'hold' | 'not_found',
  salesmanUid: string,
  salesmanName: string
): Promise<void> {
  if (!db) return;
  try {
    const orderRef = doc(db, 'orders', orderId);
    const snap = await getDoc(orderRef);
    if (!snap.exists()) throw new Error("Order not found");
    const data = snap.data() as Order;
    if (!data.items || !data.items[itemIndex]) throw new Error("Item not found in order");

    const updatedItems = [...data.items];
    updatedItems[itemIndex] = {
      ...updatedItems[itemIndex],
      prepStatus,
      pickedByUid: salesmanUid,
      pickedByName: salesmanName,
      pickedAt: new Date().toISOString()
    };

    await updateDoc(orderRef, {
      items: updatedItems
    });
  } catch (error) {
    console.error("Error in updateOrderItemPrep:", error);
    throw error;
  }
}

// Global Settings Interface
export interface GlobalSettings {
  categories: string[];
  priceRangePct: number;
}

const DEFAULT_SETTINGS: GlobalSettings = {
  categories: ['Electronics', 'Fashion', 'Home & Kitchen', 'Beauty & Care', 'Furniture & Decor', 'Fitness'],
  priceRangePct: 5
};

// Retrieve Global Settings from Firestore
export async function getGlobalSettings(): Promise<GlobalSettings> {
  if (db) {
    try {
      const docRef = doc(db, 'settings', 'global');
      const docSnap = await getDoc(docRef);
      if (docSnap.exists()) {
        const data = docSnap.data();
        return {
          categories: data.categories || DEFAULT_SETTINGS.categories,
          priceRangePct: data.priceRangePct !== undefined ? data.priceRangePct : DEFAULT_SETTINGS.priceRangePct
        };
      }
      // Seed default settings if not exists
      await setDoc(docRef, DEFAULT_SETTINGS);
      return DEFAULT_SETTINGS;
    } catch (err) {
      console.warn("Error fetching global settings from client Firestore, attempting public fallback:", err);
    }
  }

  // Public fallback for guest / unauthenticated users
  if (typeof window !== 'undefined') {
    try {
      const res = await fetch('/api/settings/public');
      if (res.ok) {
        const json = await res.json();
        if (json.settings) {
          return {
            categories: json.settings.categories || DEFAULT_SETTINGS.categories,
            priceRangePct: json.settings.priceRangePct !== undefined ? json.settings.priceRangePct : DEFAULT_SETTINGS.priceRangePct
          };
        }
      }
    } catch (e) {}
  }

  return DEFAULT_SETTINGS;
}

// Update Global Settings in Firestore
export async function updateGlobalSettings(settings: Partial<GlobalSettings>): Promise<boolean> {
  if (!db) return false;
  try {
    const docRef = doc(db, 'settings', 'global');
    await setDoc(docRef, settings, { merge: true });
    return true;
  } catch (err) {
    console.error("Error updating global settings:", err);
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

// Create a stock alert (Salesman reports out-of-stock)
export async function createStockAlert(
  alert: Omit<StockAlert, 'id' | 'createdAt' | 'resolved'>
): Promise<StockAlert | null> {
  if (!db) return null;
  try {
    const alertsRef = collection(db, 'stock_alerts');
    const newAlert = sanitizeForFirestore({
      ...alert,
      resolved: false,
      createdAt: new Date().toISOString()
    });
    const docRef = await addDoc(alertsRef, newAlert);
    return { id: docRef.id, ...newAlert };
  } catch (error) {
    console.error('Error creating stock alert:', error);
    return null;
  }
}

// Subscribe to stock alerts in real-time (Admin)
export function subscribeToStockAlerts(
  callback: (alerts: StockAlert[]) => void
): () => void {
  if (!db) { callback([]); return () => {}; }
  const alertsRef = collection(db, 'stock_alerts');
  const q = query(alertsRef, orderBy('createdAt', 'desc'));
  return onSnapshot(q, (snapshot) => {
    const alerts: StockAlert[] = [];
    snapshot.forEach((doc) => {
      alerts.push({ id: doc.id, ...doc.data() } as StockAlert);
    });
    callback(alerts);
  });
}

// Resolve a stock alert (Admin)
export async function resolveStockAlert(id: string): Promise<void> {
  if (!db) return;
  try {
    const alertRef = doc(db, 'stock_alerts', id);
    await updateDoc(alertRef, {
      resolved: true,
      resolvedAt: new Date().toISOString()
    });
  } catch (error) {
    console.error('Error resolving stock alert:', error);
    throw error;
  }
}

// Add salesman note to an order
export async function addSalesmanNote(
  orderId: string,
  note: string
): Promise<void> {
  if (!db) return;
  try {
    const orderRef = doc(db, 'orders', orderId);
    await updateDoc(orderRef, { salesmanNotes: note });
  } catch (error) {
    console.error('Error adding salesman note:', error);
    throw error;
  }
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

// Log a new activity/audit entry into Firestore (with local cache fallback)
export async function logActivity(
  entry: Omit<ActivityLog, 'id' | 'timestamp'>
): Promise<ActivityLog | null> {
  const newLog: ActivityLog = {
    id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    ...sanitizeForFirestore(entry),
    timestamp: new Date().toISOString()
  };

  // Always save to local fallback cache immediately for responsive UI
  try {
    const existingRaw = typeof window !== 'undefined' ? localStorage.getItem('admin_activity_logs') : null;
    const existingLogs: ActivityLog[] = existingRaw ? JSON.parse(existingRaw) : [];
    const updatedLogs = [newLog, ...existingLogs].slice(0, 200);
    if (typeof window !== 'undefined') {
      localStorage.setItem('admin_activity_logs', JSON.stringify(updatedLogs));
    }
  } catch (e) {
    console.warn("Could not save activity log to localStorage:", e);
  }

  if (!db) return newLog;

  try {
    const logsRef = collection(db, 'activity_logs');
    const docRef = await addDoc(logsRef, sanitizeForFirestore({
      ...entry,
      timestamp: newLog.timestamp
    }));
    return { ...newLog, id: docRef.id };
  } catch (error) {
    console.warn('Firestore activity log write notice (saved to local logs):', error);
    return newLog;
  }
}

// Fetch all activity logs
export async function getActivityLogs(): Promise<ActivityLog[]> {
  if (!db) return [];
  try {
    const logsRef = collection(db, 'activity_logs');
    const q = query(logsRef, orderBy('timestamp', 'desc'), limit(200));
    const querySnapshot = await getDocs(q);
    const logs: ActivityLog[] = [];
    querySnapshot.forEach((doc) => {
      logs.push({ id: doc.id, ...doc.data() } as ActivityLog);
    });
    return logs;
  } catch (error) {
    console.warn('Error fetching activity logs from Firestore:', error);
    try {
      const raw = typeof window !== 'undefined' ? localStorage.getItem('admin_activity_logs') : null;
      return raw ? JSON.parse(raw) : [];
    } catch (e) {
      return [];
    }
  }
}

// Subscribe to activity logs in real time (merging Firestore & Local Cache)
export function subscribeToActivityLogs(
  callback: (logs: ActivityLog[]) => void
): () => void {
  const getLocalLogs = (): ActivityLog[] => {
    try {
      const raw = typeof window !== 'undefined' ? localStorage.getItem('admin_activity_logs') : null;
      return raw ? JSON.parse(raw) : [];
    } catch (e) {
      return [];
    }
  };

  if (!db) {
    callback(getLocalLogs());
    return () => {};
  }

  try {
    const logsRef = collection(db, 'activity_logs');
    const q = query(logsRef, orderBy('timestamp', 'desc'), limit(200));
    return onSnapshot(q, (snapshot) => {
      const firestoreLogs: ActivityLog[] = [];
      snapshot.forEach((doc) => {
        firestoreLogs.push({ id: doc.id, ...doc.data() } as ActivityLog);
      });
      const localLogs = getLocalLogs();

      // Deduplicate local and firestore logs by timestamp/id
      const combined = [...firestoreLogs];
      localLogs.forEach(localItem => {
        if (!combined.some(c => c.timestamp === localItem.timestamp || (c.id && c.id === localItem.id))) {
          combined.push(localItem);
        }
      });

      combined.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
      callback(combined);
    }, (error) => {
      console.warn('Firestore activity log listener notice (using local logs):', error);
      callback(getLocalLogs());
    });
  } catch (error) {
    console.warn('Failed to setup activity logs subscription (using local logs):', error);
    callback(getLocalLogs());
    return () => {};
  }
}

// Admin Navigation Tabs
export type AdminTabKey = 'users' | 'staff' | 'orders' | 'products' | 'barcodes' | 'fields' | 'notifications' | 'logs' | 'roles';

// Dynamic Role Permission Schema
export interface RolePermission {
  id: string;
  name: string;
  description?: string;
  allowedTabs: AdminTabKey[];
  createdAt?: string;
  isSystem?: boolean;
}

// Built-in Default System Roles
export const DEFAULT_SYSTEM_ROLES: RolePermission[] = [
  {
    id: 'admin',
    name: 'Super Admin',
    description: 'Full administrative power across all features and settings.',
    allowedTabs: ['users', 'staff', 'orders', 'products', 'barcodes', 'fields', 'notifications', 'logs', 'roles'],
    isSystem: true
  },
  {
    id: 'sub-admin',
    name: 'Sub Admin',
    description: 'Management access for User Approvals, Order Requests, and Catalog.',
    allowedTabs: ['users', 'orders', 'products', 'barcodes', 'notifications'],
    isSystem: true
  },
  {
    id: 'salesman',
    name: 'Salesman',
    description: 'Staff member managing order requests and product catalog.',
    allowedTabs: ['orders', 'products', 'barcodes'],
    isSystem: true
  },
  {
    id: 'client',
    name: 'Client',
    description: 'B2B Wholesale Customer with storefront browsing access.',
    allowedTabs: [],
    isSystem: true
  }
];

// Subscribe to dynamic roles in real time
export function subscribeToRoles(
  callback: (roles: RolePermission[]) => void
): () => void {
  if (!db) {
    callback(DEFAULT_SYSTEM_ROLES);
    return () => {};
  }

  try {
    const rolesRef = collection(db, 'roles');
    return onSnapshot(rolesRef, (snapshot) => {
      const dbRoles: RolePermission[] = [];
      snapshot.forEach((docSnap) => {
        dbRoles.push({ id: docSnap.id, ...docSnap.data() } as RolePermission);
      });

      // Merge defaults with custom roles from DB
      const combined = [...DEFAULT_SYSTEM_ROLES];
      dbRoles.forEach(dbRole => {
        const index = combined.findIndex(r => r.id === dbRole.id);
        if (index >= 0) {
          combined[index] = { ...combined[index], ...dbRole };
        } else {
          combined.push(dbRole);
        }
      });

      callback(combined);
    }, (err) => {
      console.warn("Roles listener notice (using default system roles):", err);
      callback(DEFAULT_SYSTEM_ROLES);
    });
  } catch (err) {
    console.error("Failed to setup roles listener:", err);
    callback(DEFAULT_SYSTEM_ROLES);
    return () => {};
  }
}

// Create or update dynamic role in Firestore
export async function saveRole(role: RolePermission): Promise<boolean> {
  if (!db || !role.id) return false;
  try {
    const roleRef = doc(db, 'roles', role.id);
    const dataToSave = sanitizeForFirestore({
      name: role.name,
      description: role.description || '',
      allowedTabs: role.allowedTabs || [],
      createdAt: role.createdAt || new Date().toISOString(),
      isSystem: role.isSystem ?? false
    });
    await setDoc(roleRef, dataToSave, { merge: true });
    return true;
  } catch (err) {
    console.error("Failed to save role:", err);
    return false;
  }
}

// Delete custom role from Firestore
export async function deleteRole(roleId: string): Promise<boolean> {
  if (!db || !roleId) return false;
  try {
    const roleRef = doc(db, 'roles', roleId);
    await deleteDoc(roleRef);
    return true;
  } catch (err) {
    console.error("Failed to delete role:", err);
    return false;
  }
}


