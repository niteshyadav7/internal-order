'use client';

import React, { useState, useEffect, useMemo } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { 
  Smartphone,
  Laptop,
  Shirt,
  Sparkles,
  Bed,
  Activity,
  Home as HomeIcon,
  Check, 
  LogOut, 
  LogIn,
  Loader2,
  ShoppingCart,
  Package,
  ClipboardList,
  User,
  Menu,
  X,
  Shield,
  Search,
  MessageCircle
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { auth } from '../../lib/firebase';
import { 
  getProfileFields, 
  completeUserProfileRegistration, 
  Product, 
  OrderItem, 
  ProfileField,
  Order,
  GlobalSettings,
  getPriceRange
} from '../../lib/db';
import { getTranslation, LangType } from '../../lib/translations';
import {
  CART_STORAGE_KEY,
  PendingOrderItemSnapshot,
  savePendingOrderFlow,
  loadPendingOrderFlow,
  clearPendingOrderFlow,
  buildOrderWhatsAppUrl,
} from '../../lib/pendingOrder';
import { getProductShareUrl } from '../../lib/shareProduct';
import ConfirmModal from '../ui/ConfirmModal';
import { useDispatch, useSelector } from 'react-redux';
import { RootState, AppDispatch } from '../../store/store';
import { 
  fetchPublicProductsThunk, 
  fetchMoreProductsThunk, 
  loadGlobalSettingsThunk,
  setLocalCachedProducts,
  setLocalCachedSettings
} from '../../store/productsSlice';
import {
  fetchUserOrdersThunk,
  createOrderThunk,
  cancelOrderThunk,
  updateOrderThunk
} from '../../store/ordersSlice';

// Organisms
import ClientProductGrid from '../organisms/ClientProductGrid';
import ClientProfileTab from '../organisms/ClientProfileTab';
import OrderSuccessModal from '../organisms/OrderSuccessModal';
import ClientOrdersList from '../organisms/ClientOrdersList';
import OrderPreviewModal, { OrderPreviewItem } from '../organisms/OrderPreviewModal';

// 21 Retail E-commerce products matching Amazon/Flipkart
export const FALLBACK_PRODUCTS: Product[] = [
  {
    id: 'retail-1',
    nameEn: 'iPhone 15 Pro (128GB)',
    nameHi: 'आईफोन 15 प्रो (128GB)',
    descEn: 'Super Retina XDR display, advanced pro camera system, and dynamic island.',
    descHi: 'सुपर रेटिना एक्सडीआर डिस्प्ले, उन्नत प्रो कैमरा सिस्टम और डायनेमिक आइलैंड।',
    price: 129999,
    unit: 'Piece',
    imageUrl: 'https://images.unsplash.com/photo-1510557880182-3d4d3cba35a5?w=500&auto-format&fit=crop&q=60',
    category: 'Electronics',
    createdAt: new Date().toISOString()
  },
  {
    id: 'retail-2',
    nameEn: 'MacBook Air M3 Laptop',
    nameHi: 'मैकबुक एयर M3 लैपटॉप',
    descEn: 'Supercharged by Apple M3 chip, thin and light aluminum body, all-day battery life.',
    descHi: 'ऐप्पल M3 चिप द्वारा संचालित, पतला और हल्का एल्यूमीनियम बॉडी, पूरे दिन की बैटरी लाइफ।',
    price: 114900,
    unit: 'Piece',
    imageUrl: 'https://images.unsplash.com/photo-1517336714731-489689fd1ca8?w=500&auto-format&fit=crop&q=60',
    category: 'Electronics',
    createdAt: new Date().toISOString()
  },
  {
    id: 'retail-3',
    nameEn: 'Sony WH-1000XM4 Headphones',
    nameHi: 'सोनी WH-1000XM4 हेडफ़ोन',
    descEn: 'Industry-leading noise cancellation, long battery life, and crystal-clear sound.',
    descHi: 'उद्योग का अग्रणी शोर रद्दीकरण, लंबी बैटरी लाइफ और बेहतरीन आवाज़।',
    price: 19990,
    unit: 'Piece',
    imageUrl: 'https://images.unsplash.com/photo-1505740420928-5e560c06d30e?w=500&auto-format&fit=crop&q=60',
    category: 'Electronics',
    createdAt: new Date().toISOString()
  },
  {
    id: 'retail-4',
    nameEn: 'Apple Watch Series 9',
    nameHi: 'ऐप्पल वॉच सीरीज़ 9',
    descEn: 'Advanced health sensors, bright Always-On display, and touch-free double tap gesture.',
    descHi: 'उन्नत स्वास्थ्य सेंसर, चमकदार ऑलवेज-ऑन डिस्प्ले और टच-फ्री डबल टैप जेस्चर।',
    price: 41900,
    unit: 'Piece',
    imageUrl: 'https://images.unsplash.com/photo-1542496658-e33a6d0d50f6?w=500&auto-format&fit=crop&q=60',
    category: 'Electronics',
    createdAt: new Date().toISOString()
  },
  {
    id: 'retail-5',
    nameEn: 'Nike Air Max Sneakers',
    nameHi: 'नाइके एयर मैक्स स्नीकर्स',
    descEn: 'Responsive cushioning, breathable mesh upper, and ultimate comfort for daily running.',
    descHi: 'लचीला कुशनिंग, हवादार मेश ऊपरी हिस्सा और दैनिक दौड़ने के लिए सर्वोत्तम आराम।',
    price: 8995,
    unit: 'Pair',
    imageUrl: 'https://images.unsplash.com/photo-1542291026-7eec264c27ff?w=500&auto-format&fit=crop&q=60',
    category: 'Fashion',
    createdAt: new Date().toISOString()
  },
  {
    id: 'retail-6',
    nameEn: 'Adidas Ultraboost Running Shoes',
    nameHi: 'अडिडास अल्ट्राबूस्ट रनिंग शूज़',
    descEn: 'Boost midsole responsiveness, primeknit upper, and sustainable material construction.',
    descHi: 'बूस्ट मिडसोल रिस्पॉन्सिबिलिटी, प्राइमकनिट ऊपरी भाग और पर्यावरण अनुकूल सामग्री।',
    price: 14999,
    unit: 'Pair',
    imageUrl: 'https://images.unsplash.com/photo-1595950653106-6c9ebd614d3a?w=500&auto-format&fit=crop&q=60',
    category: 'Fashion',
    createdAt: new Date().toISOString()
  },
  {
    id: 'retail-7',
    nameEn: 'Classic Leather Jacket',
    nameHi: 'क्लासिक लेदर जैकेट',
    descEn: 'Genuine lambskin leather jacket with premium zippers and comfortable inner lining.',
    descHi: 'प्रीमियम ज़िपर और आरामदायक इनर लाइनिंग के साथ असली लेदर जैकेट।',
    price: 6999,
    unit: 'Piece',
    imageUrl: 'https://images.unsplash.com/photo-1551028719-00167b16eac5?w=500&auto-format&fit=crop&q=60',
    category: 'Fashion',
    createdAt: new Date().toISOString()
  },
  {
    id: 'retail-8',
    nameEn: 'Ray-Ban Aviator Sunglasses',
    nameHi: 'रे-बैन एविएटर धूप का चश्मा',
    descEn: 'Polarized lenses, classic gold metal frame, and 100% UV protection.',
    descHi: 'ध्रुवीकृत लेंस, क्लासिक सोने का मेटल फ्रेम और 100% यूवी सुरक्षा।',
    price: 9490,
    unit: 'Piece',
    imageUrl: 'https://images.unsplash.com/photo-1572635196237-14b3f281503f?w=500&auto-format&fit=crop&q=60',
    category: 'Fashion',
    createdAt: new Date().toISOString()
  },
  {
    id: 'retail-9',
    nameEn: 'Espresso Coffee Machine',
    nameHi: 'एस्प्रेसो कॉफी मशीन',
    descEn: 'High-pressure pump, built-in milk frother, and easy-clean removable drip tray.',
    descHi: 'उच्च दबाव पंप, इन-बिल्ट मिल्क फ्रॉदर और साफ करने में आसान ड्रिप ट्रे।',
    price: 12499,
    unit: 'Piece',
    imageUrl: 'https://images.unsplash.com/photo-1517256064527-09c53b2d0bc6?w=500&auto-format&fit=crop&q=60',
    category: 'Home & Kitchen',
    createdAt: new Date().toISOString()
  },
  {
    id: 'retail-10',
    nameEn: 'Digital Air Fryer',
    nameHi: 'डिजिटल एयर फ्रायर',
    descEn: 'Oil-free healthy frying, large capacity basket, and touch preset controls.',
    descHi: 'तेल मुक्त स्वस्थ फ्राइंग, बड़ी क्षमता वाली टोकरी और टच प्रीसेट कंट्रोल।',
    price: 5999,
    unit: 'Piece',
    imageUrl: 'https://images.unsplash.com/photo-1621972750749-0fbb1abb7736?w=500&auto-format&fit=crop&q=60',
    category: 'Home & Kitchen',
    createdAt: new Date().toISOString()
  },
  {
    id: 'retail-11',
    nameEn: 'Robotic Vacuum Cleaner',
    nameHi: 'रोबोटिक वैक्यूम क्लीनर',
    descEn: 'Smart mapping navigation, strong suction, automatic charging, and app control.',
    descHi: 'स्मार्ट मैपिंग नेविगेशन, मजबूत सक्शन, स्वचालित चार्जिंग और ऐप नियंत्रण।',
    price: 21999,
    unit: 'Piece',
    imageUrl: 'https://images.unsplash.com/photo-1589634749000-1e72436452f0?w=500&auto-format&fit=crop&q=60',
    category: 'Home & Kitchen',
    createdAt: new Date().toISOString()
  },
  {
    id: 'retail-12',
    nameEn: '15-Piece Cookware Set',
    nameHi: '15-पीस नॉन-स्टिक कुकवेयर सेट',
    descEn: 'Durable non-stick coating, heat-resistant handles, and tempered glass lids.',
    descHi: 'टिकाऊ नॉन-स्टिक कोटिंग, गर्मी प्रतिरोधी हैंडल और टेम्पर्ड ग्लास लिड्स।',
    price: 4999,
    unit: 'Set',
    imageUrl: 'https://images.unsplash.com/photo-1584269600464-37b1b58a9fe7?w=500&auto-format&fit=crop&q=60',
    category: 'Home & Kitchen',
    createdAt: new Date().toISOString()
  },
  {
    id: 'retail-13',
    nameEn: 'Vitamin C Face Serum',
    nameHi: 'विटामिन सी फेस सीरम',
    descEn: 'Brightens skin, reduces dark spots, and provides deep hydration and anti-aging benefits.',
    descHi: 'त्वचा को चमकदार बनाता है, काले धब्बों को कम करता है और गहरा हाइड्रेशन देता है।',
    price: 599,
    unit: 'Bottle',
    imageUrl: 'https://images.unsplash.com/photo-1608248597279-f99d160bfcbc?w=500&auto-format&fit=crop&q=60',
    category: 'Beauty & Care',
    createdAt: new Date().toISOString()
  },
  {
    id: 'retail-14',
    nameEn: 'Premium Luxury Eau de Parfum',
    nameHi: 'प्रीमियम लक्जरी इत्र',
    descEn: 'Long-lasting floral and woody fragrance notes, elegant bottle design.',
    descHi: 'लंबे समय तक रहने वाली फूलों और लकड़ी की खुशबू, सुरुचिपूर्ण बोतल डिजाइन।',
    price: 3499,
    unit: 'Bottle',
    imageUrl: 'https://images.unsplash.com/photo-1541643600914-78b084683601?w=500&auto-format&fit=crop&q=60',
    category: 'Beauty & Care',
    createdAt: new Date().toISOString()
  },
  {
    id: 'retail-15',
    nameEn: 'Professional Ionic Hair Dryer',
    nameHi: 'प्रोफेशनल आयनिक हेयर ड्रायर',
    descEn: 'Fast drying, multiple heat settings, cool shot button, and diffuser attachment included.',
    descHi: 'तेजी से सुखाने, कई गर्मी सेटिंग्स, कूल शॉट बटन और डिफ्यूज़र अटैचमेंट शामिल हैं।',
    price: 2299,
    unit: 'Piece',
    imageUrl: 'https://images.unsplash.com/photo-1522337360788-8b13dee7a37e?w=500&auto-format&fit=crop&q=60',
    category: 'Beauty & Care',
    createdAt: new Date().toISOString()
  },
  {
    id: 'retail-16',
    nameEn: 'Orthopedic Memory Foam Mattress',
    nameHi: 'ऑर्थोपेडिक मेमोरी फोम गद्दे',
    descEn: 'Medium-firm pressure relief, breathable cool gel memory foam, and motion isolation.',
    descHi: 'मध्यम-सख्त दबाव से राहत, सांस लेने योग्य कूल जेल मेमोरी फोम और मोशन मोशन।',
    price: 14999,
    unit: 'Piece',
    imageUrl: 'https://images.unsplash.com/photo-1631049307264-da0ec9d70304?w=500&auto-format&fit=crop&q=60',
    category: 'Furniture & Decor',
    createdAt: new Date().toISOString()
  },
  {
    id: 'retail-17',
    nameEn: 'Wi-Fi Smart LED RGB Bulb',
    nameHi: 'वाई-फाई स्मार्ट एलईडी आरजीबी बल्ब',
    descEn: '16 million colors, voice control with Alexa/Google Assistant, dimmable, no hub required.',
    descHi: '16 मिलियन रंग, एलेक्सा/गूगल असिस्टेंट के साथ वॉयस कंट्रोल, डिमेबल।',
    price: 799,
    unit: 'Piece',
    imageUrl: 'https://images.unsplash.com/photo-1550985616-10810253b84d?w=500&auto-format&fit=crop&q=60',
    category: 'Electronics',
    createdAt: new Date().toISOString()
  },
  {
    id: 'retail-18',
    nameEn: 'Waterproof Travel Backpack',
    nameHi: 'वॉटरप्रूफ ट्रैवल बैकपैक',
    descEn: 'Large capacity, dedicated laptop compartment, USB charging port, and anti-theft pocket.',
    descHi: 'बड़ी क्षमता, समर्पित लैपटॉप कम्पार्टमेंट, यूएसबी चार्जिंग पोर्ट और एंटी-थेफ्ट पॉकेट।',
    price: 1899,
    unit: 'Piece',
    imageUrl: 'https://images.unsplash.com/photo-1553062407-98eeb64c6a62?w=500&auto-format&fit=crop&q=60',
    category: 'Fashion',
    createdAt: new Date().toISOString()
  },
  {
    id: 'retail-19',
    nameEn: 'Portable Waterproof Speaker',
    nameHi: 'पोर्टेबल वॉटरप्रूफ ब्लूटूथ स्पीकर',
    descEn: 'Deep bass, 24-hour playtime, IPX7 waterproof rating, and durable fabric design.',
    descHi: 'गहरी बास, 24 घंटे का प्लेटाइम, IPX7 वाटरप्रूफ रेटिंग और टिकाऊ डिज़ाइन।',
    price: 3999,
    unit: 'Piece',
    imageUrl: 'https://images.unsplash.com/photo-1608043152269-423dbba4e7e1?w=500&auto-format&fit=crop&q=60',
    category: 'Electronics',
    createdAt: new Date().toISOString()
  },
  {
    id: 'retail-20',
    nameEn: 'Eco-Friendly Non-Slip Yoga Mat',
    nameHi: 'इको-फ्रेंडली नॉन-स्लिप योग मैट',
    descEn: 'Optimal cushioning, dual-sided non-slip texture, carrying strap included.',
    descHi: 'इष्टतम कुशनिंग, दोहरी तरफा नॉन-स्लिप बनावट, ले जाने वाली पट्टी शामिल है।',
    price: 1199,
    unit: 'Piece',
    imageUrl: 'https://images.unsplash.com/photo-1592432678016-e910b452f9a2?w=500&auto-format&fit=crop&q=60',
    category: 'Fitness',
    createdAt: new Date().toISOString()
  },
  {
    id: 'retail-21',
    nameEn: 'Stainless Steel Electric Kettle',
    nameHi: 'स्टेनलेस स्टील इलेक्ट्रिक केतली',
    descEn: '1.5L capacity, fast boiling, auto shut-off, and boil-dry protection.',
    descHi: '1.5L क्षमता, तेजी से उबलना, ऑटो शट-ऑफ और उबाल-सूखा संरक्षण।',
    price: 1499,
    unit: 'Piece',
    imageUrl: 'https://images.unsplash.com/photo-1576092768241-dec231879fc3?w=500&auto-format&fit=crop&q=60',
    category: 'Home & Kitchen',
    createdAt: new Date().toISOString()
  }
];

export default function ProductCatalog({ isGuest = false }: { isGuest?: boolean } = {}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const targetProductId = searchParams ? (searchParams.get('product') || searchParams.get('p')) : null;
  const shareToken = searchParams ? searchParams.get('token') : null;
  const [sharedTargetProduct, setSharedTargetProduct] = useState<Product | null>(null);
  const [sharedTargetIsTempPreview, setSharedTargetIsTempPreview] = useState<boolean>(false);
  const [loadingSharedProduct, setLoadingSharedProduct] = useState<boolean>(Boolean(targetProductId));
  const [sharedProductNotFound, setSharedProductNotFound] = useState<boolean>(false);
  const [lang, setLang] = useState<LangType>('en');
  const { user, profileName, userProfile, refreshProfile, logout } = useAuth();
  const isVisitorGuest = isGuest || !user;
  const isSingleProductGuestMode = isVisitorGuest && Boolean(targetProductId);

  const buildLoginUrl = (intent?: 'browse' | 'order') => {
    let nextPath = '/';
    if (targetProductId) {
      nextPath = `/?product=${encodeURIComponent(targetProductId)}${
        shareToken ? `&token=${encodeURIComponent(shareToken)}` : ''
      }`;
    }
    const params = new URLSearchParams({ next: nextPath });
    if (intent) params.set('intent', intent);
    return `/login?${params.toString()}`;
  };

  const [showSignOutModal, setShowSignOutModal] = useState(false);
  const [showMobileMenu, setShowMobileMenu] = useState(false);
  const [openingAdmin, setOpeningAdmin] = useState(false);

  const handleOpenAdminPanel = async () => {
    setOpeningAdmin(true);
    try {
      if (auth) {
        await auth.authStateReady();
        if (auth.currentUser) {
          const idToken = await auth.currentUser.getIdToken(true);
          const res = await fetch('/api/admin/login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ idToken })
          });
          const data = await res.json();
          if (res.ok && data.success) {
            router.push('/admin');
            return;
          } else {
            console.error("Admin SSO verification failed:", data.error);
          }
        }
      }
      router.push('/admin');
    } catch (err) {
      console.error("Error redirecting to admin panel:", err);
      router.push('/admin');
    } finally {
      setOpeningAdmin(false);
    }
  };

  const handleSignOutClick = () => {
    setShowSignOutModal(true);
  };

  const handleConfirmSignOut = async () => {
    setShowSignOutModal(false);
    try {
      await logout();
    } catch (err) {
      console.error("Sign out error:", err);
    }
  };

  const dispatch = useDispatch<AppDispatch>();
  const { products, globalSettings, loading, loadingMore, hasMore, lastVisible } = useSelector((state: RootState) => state.products);
  const { userOrders, loadingUserOrders: loadingOrders, submittingOrder } = useSelector((state: RootState) => state.orders);

  const [searchQuery, setSearchQuery] = useState('');
  
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [selectedVariants, setSelectedVariants] = useState<Record<string, { variantName?: string; imageUrl?: string }>>({});
  const [showSuccessModal, setShowSuccessModal] = useState(false);
  const [showPreviewModal, setShowPreviewModal] = useState(false);
  const [lastOrderWhatsAppUrl, setLastOrderWhatsAppUrl] = useState<string | null>(null);

  // Fetch shared product by ID or code if not present in initial batch
  useEffect(() => {
    if (!targetProductId) {
      setLoadingSharedProduct(false);
      setSharedProductNotFound(false);
      return;
    }
    const pid: string = targetProductId;

    // 1. Check if already present in Redux products (only when not isolated in guest single-product mode)
    if (!isSingleProductGuestMode) {
      const match = products.find(
        p => p.id === pid || (p.code && p.code.toLowerCase() === pid.toLowerCase())
      );
      if (match) {
        setSharedTargetProduct(match);
        setLoadingSharedProduct(false);
        setSharedProductNotFound(false);
        return;
      }
    }

    // 2. Otherwise fetch from public server API (passing optional temporary share token)
    let isMounted = true;
    setLoadingSharedProduct(true);
    setSharedProductNotFound(false);
    async function fetchSharedProduct(idToFetch: string) {
      try {
        const tokenQuery = shareToken ? `?token=${encodeURIComponent(shareToken)}` : '';
        const res = await fetch(`/api/product/${encodeURIComponent(idToFetch)}${tokenQuery}`);
        if (res.ok) {
          const json = await res.json();
          if (json.success && json.product && isMounted) {
            setSharedTargetProduct(json.product);
            setSharedTargetIsTempPreview(Boolean(json.isTempPreview));
            setSharedProductNotFound(false);
            return;
          }
        }
        if (isMounted) {
          setSharedTargetProduct(null);
          setSharedTargetIsTempPreview(false);
          setSharedProductNotFound(true);
        }
      } catch (err) {
        console.error('Failed to load shared target product:', err);
        if (isMounted) {
          setSharedProductNotFound(true);
        }
      } finally {
        if (isMounted) {
          setLoadingSharedProduct(false);
        }
      }
    }
    fetchSharedProduct(pid);
    return () => { isMounted = false; };
  }, [targetProductId, shareToken, products, isSingleProductGuestMode]);

  // Restore cart on mount (preserves selections if user navigates or signs in)
  useEffect(() => {
    try {
      const savedCart = sessionStorage.getItem(CART_STORAGE_KEY);
      if (savedCart) {
        const parsed = JSON.parse(savedCart);
        if (parsed.selectedIds && Array.isArray(parsed.selectedIds)) {
          setSelectedIds(new Set(parsed.selectedIds));
        }
        if (parsed.selectedVariants && typeof parsed.selectedVariants === 'object') {
          setSelectedVariants(parsed.selectedVariants);
        }
      }
    } catch (e) {}
  }, []);

  // Save cart selections whenever changed
  useEffect(() => {
    try {
      if (selectedIds.size > 0) {
        sessionStorage.setItem(CART_STORAGE_KEY, JSON.stringify({
          selectedIds: Array.from(selectedIds),
          selectedVariants
        }));
      } else {
        sessionStorage.removeItem(CART_STORAGE_KEY);
      }
    } catch (e) {}
  }, [selectedIds, selectedVariants]);

  // Visible products pool: guests on a shared link ONLY see that single product; logged-in users see full catalog
  const baseVisibleProducts = useMemo(() => {
    if (isSingleProductGuestMode) {
      if (!sharedTargetProduct) return [];
      const isAllowed =
        sharedTargetProduct.inStock !== false &&
        !sharedTargetProduct.isAbandoned &&
        (sharedTargetIsTempPreview ||
          !sharedTargetProduct.approvalStatus ||
          sharedTargetProduct.approvalStatus === 'approved');
      return isAllowed ? [sharedTargetProduct] : [];
    }

    const list = sharedTargetProduct && !products.some(p => p.id === sharedTargetProduct.id)
      ? [sharedTargetProduct, ...products]
      : products;

    return list.filter(product =>
      product.inStock !== false &&
      !product.isAbandoned &&
      ((sharedTargetIsTempPreview && sharedTargetProduct?.id === product.id) ||
        !product.approvalStatus ||
        product.approvalStatus === 'approved')
    );
  }, [isSingleProductGuestMode, products, sharedTargetProduct, sharedTargetIsTempPreview]);

  const previewItems = useMemo(() => {
    const list: OrderPreviewItem[] = [];
    selectedIds.forEach(cartKey => {
      const [id, variantName] = cartKey.split('|');
      const product = baseVisibleProducts.find(p => p.id === id);
      if (product) {
        const details = selectedVariants[cartKey];
        list.push({
          cartKey,
          product,
          variantName: details?.variantName || variantName,
          imageUrl: details?.imageUrl || product.imageUrl,
        });
      }
    });
    return list;
  }, [selectedIds, baseVisibleProducts, selectedVariants]);

  // Auto-resume order preview when an already-approved user returns from /login?intent=order
  useEffect(() => {
    if (isVisitorGuest || loading || selectedIds.size === 0 || baseVisibleProducts.length === 0) return;
    const pending = loadPendingOrderFlow();
    if (pending?.pendingSubmit) {
      clearPendingOrderFlow();
      setShowPreviewModal(true);
    }
  }, [isVisitorGuest, loading, selectedIds.size, baseVisibleProducts.length]);

  const [activeView, setActiveView] = useState<'products' | 'orders' | 'profile'>('products');
  
  // Dynamic window/tab title
  useEffect(() => {
    if (targetProductId) {
      const activeProduct = sharedTargetProduct || products.find(
        p => p.id === targetProductId || (p.code && p.code.toLowerCase() === targetProductId.toLowerCase())
      );
      if (activeProduct) {
        document.title = `${activeProduct.nameEn}${activeProduct.code ? ` (${activeProduct.code})` : ''} - Balaji Textiles`;
        return;
      }
    }
    const viewTitles: Record<string, string> = {
      products: 'Balaji Textiles - Shop Products',
      orders: 'Balaji Textiles - My Orders',
      profile: 'Balaji Textiles - My Profile'
    };
    document.title = viewTitles[activeView] || 'Balaji Textiles';
  }, [activeView, targetProductId, sharedTargetProduct, products]);


  // Profile edit states
  const [profileFields, setProfileFields] = useState<ProfileField[]>([]);
  const [profileValues, setProfileValues] = useState<Record<string, string>>({});
  const [editName, setEditName] = useState(profileName || user?.displayName || '');
  const [loadingProfile, setLoadingProfile] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [profileSuccess, setProfileSuccess] = useState(false);

  const t = (key: any) => getTranslation(lang, key);

  useEffect(() => {
    if (activeView === 'profile') {
      const fetchProfileFields = async () => {
        setLoadingProfile(true);
        try {
          const fields = await getProfileFields();
          setProfileFields(fields);
          
          const vals: Record<string, string> = {};
          fields.forEach(f => {
            vals[f.id || ''] = userProfile?.customDetails?.[f.id || ''] || '';
          });
          setProfileValues(vals);
          setEditName(userProfile?.name || user?.displayName || '');
        } catch (err) {
          console.error("Error fetching profile fields:", err);
        } finally {
          setLoadingProfile(false);
        }
      };
      fetchProfileFields();
    }
  }, [activeView, userProfile, user]);

  const handleProfileFieldChange = (fieldId: string, val: string) => {
    setProfileValues(prev => ({
      ...prev,
      [fieldId]: val
    }));
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfileError(null);
    setProfileSuccess(false);

    if (!editName.trim()) {
      setProfileError(t('nameRequired'));
      return;
    }

    for (const field of profileFields) {
      if (field.required && !profileValues[field.id || '']?.trim()) {
        setProfileError(t('fillRequiredWarning'));
        return;
      }
    }

    setSavingProfile(true);
    try {
      if (user) {
        await completeUserProfileRegistration(user.uid, profileValues, editName);
        await refreshProfile();
        setProfileSuccess(true);
        setTimeout(() => setProfileSuccess(false), 3000);
      }
    } catch (err: any) {
      console.error("Failed to save profile:", err);
      setProfileError(err.message || t('errorOccurred'));
    } finally {
      setSavingProfile(false);
    }
  };

  // Load products from database (skipped in guest single-product mode so only the shared item loads)
  useEffect(() => {
    if (typeof window !== 'undefined') {
      try {
        if (!isSingleProductGuestMode) {
          const cachedProds = localStorage.getItem('cached_catalog_products');
          if (cachedProds) {
            dispatch(setLocalCachedProducts(JSON.parse(cachedProds)));
          }
        }
        const cachedSettings = localStorage.getItem('cached_global_settings');
        if (cachedSettings) {
          dispatch(setLocalCachedSettings(JSON.parse(cachedSettings)));
        }
      } catch (e) {}
    }
    if (!isSingleProductGuestMode) {
      dispatch(fetchPublicProductsThunk());
    }
    dispatch(loadGlobalSettingsThunk());
  }, [dispatch, isSingleProductGuestMode]);

  const handleLoadMoreProducts = () => {
    if (loadingMore || !hasMore || !lastVisible) return;
    dispatch(fetchMoreProductsThunk(lastVisible));
  };

  const fetchUserOrders = () => {
    if (user) {
      dispatch(fetchUserOrdersThunk(user.uid));
    }
  };

  useEffect(() => {
    if (user && activeView === 'orders') {
      fetchUserOrders();
    }
  }, [user, activeView]);

  const handleCancelOrder = async (orderId: string) => {
    try {
      await dispatch(cancelOrderThunk(orderId)).unwrap();
    } catch (err) {
      console.error("Failed to cancel order:", err);
      alert("Failed to cancel order. Please try again.");
    }
  };

  const handleUpdateOrder = async (orderId: string, updatedItems: OrderItem[]) => {
    try {
      await dispatch(updateOrderThunk({ orderId, updatedItems })).unwrap();
    } catch (err) {
      console.error("Failed to update order:", err);
      alert("Failed to update order. Please try again.");
    }
  };

  const toggleLanguage = () => {
    setLang(prev => prev === 'en' ? 'hi' : 'en');
  };

  const handleToggleProduct = (id: string, variantName?: string, imageUrl?: string) => {
    const cartKey = id + '|' + (variantName || '');
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(cartKey)) {
        next.delete(cartKey);
        setSelectedVariants(prevVars => {
          const nextVars = { ...prevVars };
          delete nextVars[cartKey];
          return nextVars;
        });
      } else {
        next.add(cartKey);
        setSelectedVariants(prevVars => ({
          ...prevVars,
          [cartKey]: { variantName, imageUrl }
        }));
      }
      return next;
    });
  };

  const buildOrderSnapshots = (): PendingOrderItemSnapshot[] => {
    const snapshots: PendingOrderItemSnapshot[] = [];
    selectedIds.forEach(cartKey => {
      const [id, variantName] = cartKey.split('|');
      const product = baseVisibleProducts.find(p => p.id === id);
      if (product) {
        const details = selectedVariants[cartKey];
        const variant = details?.variantName || variantName;
        const matchingVariant = product.variants?.find(v =>
          (variant && (v.name === variant || v.designNo === variant)) ||
          (details?.imageUrl && v.imageIndex !== undefined && product.images?.[v.imageIndex]?.url === details.imageUrl)
        );
        const designNo = matchingVariant?.designNo?.trim() || product.design?.trim() || variant || 'Standard';
        snapshots.push({
          cartKey,
          productId: product.id || id,
          nameEn: product.nameEn,
          code: product.code || undefined,
          designNo,
          variantName: variant || undefined,
          price: product.price,
          unit: product.unit,
          priceRangePct: product.priceRangePct,
          minPrice: (product as any).minPrice,
          maxPrice: (product as any).maxPrice,
          imageUrl: details?.imageUrl || product.imageUrl || undefined,
          productUrl: getProductShareUrl(product),
        });
      }
    });
    return snapshots;
  };

  const handlePlaceOrder = async () => {
    if (selectedIds.size === 0) return;

    // For unauthenticated guests: save selections & route to Gmail Login -> Details -> WhatsApp (9897592467)
    if (isVisitorGuest) {
      const snapshots = buildOrderSnapshots();
      savePendingOrderFlow({
        pendingSubmit: true,
        items: snapshots,
        savedAt: new Date().toISOString(),
      });
      setShowPreviewModal(false);
      router.push(buildLoginUrl('order'));
      return;
    }

    if (!user) return;

    try {
      const items: OrderItem[] = [];
      const snapshots = buildOrderSnapshots();
      selectedIds.forEach(cartKey => {
        const [id, variantName] = cartKey.split('|');
        const product = baseVisibleProducts.find(p => p.id === id && (!p.approvalStatus || p.approvalStatus === 'approved'));
        if (product) {
          const details = selectedVariants[cartKey];
          const variant = details?.variantName || variantName;
          const matchingVariant = product.variants?.find(v =>
            (variant && (v.name === variant || v.designNo === variant)) ||
            (details?.imageUrl && v.imageIndex !== undefined && product.images?.[v.imageIndex]?.url === details.imageUrl)
          );
          const itemLocation = matchingVariant?.location || product.location || '';
          const itemDesignNo = matchingVariant?.designNo?.trim() || product.design?.trim() || '';

          const item: OrderItem = {
            productId: product.id || '',
            nameEn: product.nameEn,
            nameHi: product.nameHi,
            price: product.price,
            unit: product.unit,
            quantity: 1,
            code: product.code || '',
            design: product.design || '',
            location: itemLocation,
            designNo: itemDesignNo,
            brand: product.brand || '',
            selectedImageUrl: details?.imageUrl || product.imageUrl || '',
          };
          // Only include optional fields when they have real values (Firestore rejects undefined)
          if (variant) item.selectedVariant = variant;
          if (product.priceRangePct !== undefined) item.priceRangePct = product.priceRangePct;
          if ((product as any).minPrice !== undefined) item.minPrice = (product as any).minPrice;
          if ((product as any).maxPrice !== undefined) item.maxPrice = (product as any).maxPrice;
          items.push(item);
        }
      });

      let userFirmName = '';
      if (userProfile?.customDetails) {
        userFirmName = Object.values(userProfile.customDetails)[0] || '';
      }
      if (!userFirmName && userProfile?.requestedFirmName) {
        userFirmName = userProfile.requestedFirmName;
      }

      await dispatch(createOrderThunk({
        userUid: user.uid,
        userName: profileName || user.displayName || 'Client',
        userEmail: user.email || '',
        userFirmName,
        items
      })).unwrap();

      const waUrl = buildOrderWhatsAppUrl({
        items: snapshots,
        customerName: profileName || user.displayName || 'Client',
        customerEmail: user.email || '',
        firmName: userFirmName,
        priceRangePct: globalSettings?.priceRangePct || 5,
      });
      setLastOrderWhatsAppUrl(waUrl);
      clearPendingOrderFlow();
      setShowSuccessModal(true);
      setSelectedIds(new Set());
      setSelectedVariants({});
      fetchUserOrders();
    } catch (err) {
      console.error("Order submission failed:", err);
      alert("Failed to submit order request. Please try again or call us.");
    }
  };

  // Helper to get Category/Product Icons for Retail Store
  const getProductIcon = (category: string, size = "w-6 h-6") => {
    switch (category.toLowerCase()) {
      case 'electronics':
        return <Smartphone className={size} />;
      case 'fashion':
        return <Shirt className={size} />;
      case 'home & kitchen':
        return <HomeIcon className={size} />;
      case 'beauty & care':
        return <Sparkles className={size} />;
      case 'furniture & decor':
        return <Bed className={size} />;
      case 'fitness':
        return <Activity className={size} />;
      default:
        return <Package className={size} />;
    }
  };

  // Prioritize target product at index 0 for instant display in Insta reel & grid
  const visibleProducts = useMemo(() => {
    if (!targetProductId) return baseVisibleProducts;

    const targetIdx = baseVisibleProducts.findIndex(
      p => p.id === targetProductId || (p.code && p.code.toLowerCase() === targetProductId.toLowerCase())
    );

    if (targetIdx <= 0) return baseVisibleProducts;

    const target = baseVisibleProducts[targetIdx];
    const rest = baseVisibleProducts.filter((_, idx) => idx !== targetIdx);
    return [target, ...rest];
  }, [baseVisibleProducts, targetProductId]);

  const filteredProducts = useMemo(() => {
    return visibleProducts.filter(product => {
      const name = lang === 'en' ? product.nameEn : product.nameHi;
      const desc = lang === 'en' ? product.descEn : product.descHi;
      const q = searchQuery.toLowerCase().trim();
      return !q ||
             name.toLowerCase().includes(q) || 
             desc.toLowerCase().includes(q) ||
             product.category.toLowerCase().includes(q) ||
             (product.code && product.code.toLowerCase().includes(q));
    });
  }, [visibleProducts, lang, searchQuery]);

  return (
    <div className={`min-h-screen flex flex-col font-sans transition-colors duration-300 ${activeView === 'products' ? 'bg-black md:bg-slate-50 md:dark:bg-zinc-950 pb-0 md:pb-24' : 'bg-slate-50 dark:bg-zinc-950 pb-36 sm:pb-24'}`}>
      
      {/* Visual Header */}
      <header className={`sticky top-0 z-40 py-3 px-4 sm:py-4 sm:px-6 flex items-center justify-between backdrop-blur-md transition-all ${activeView === 'products' ? 'bg-black/50 md:bg-white/80 md:dark:bg-zinc-900/80 border-b border-white/10 md:border-slate-200 md:dark:border-zinc-800 md:shadow-sm' : 'bg-white/80 dark:bg-zinc-900/80 border-b border-slate-200 dark:border-zinc-800 shadow-sm'}`}>
        
        {/* Brand */}
        <div className="flex items-center gap-2 sm:gap-3">
          <div className={`p-2 sm:p-2.5 rounded-xl sm:rounded-2xl text-white shadow-md animate-pulse ${activeView === 'products' ? 'bg-white/20 md:bg-[#5d51e8] shadow-white/10 md:shadow-[#5d51e8]/20' : 'bg-[#5d51e8] shadow-[#5d51e8]/20'}`}>
            <ShoppingCart className="w-5 h-5 sm:w-6 sm:h-6" />
          </div>
          <div>
            <h1 className={`font-black text-base sm:text-xl tracking-tight leading-none ${activeView === 'products' ? 'text-white md:text-slate-955 md:dark:text-white' : 'text-slate-955 dark:text-white'}`}>
              Balaji Textiles
            </h1>
            <span className={`text-[8px] sm:text-[10px] uppercase tracking-wider font-extrabold px-2 py-0.5 rounded-full mt-0.5 sm:mt-1 inline-block ${activeView === 'products' ? 'text-emerald-300 bg-emerald-900/30 md:text-emerald-600 md:bg-emerald-50 md:dark:bg-emerald-955/30' : 'text-emerald-600 bg-emerald-50 dark:bg-emerald-955/30'}`}>
              Premium Storefront
            </span>
          </div>
        </div>

        {/* Action Controls */}
        <div className="flex items-center gap-2 sm:gap-3">
          {/* Desktop Header Navigation - hidden on mobile */}
          {isVisitorGuest ? (
            <div className="hidden md:flex items-center gap-2 mr-2">
              <Link
                href={buildLoginUrl('browse')}
                className="flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-black transition-all cursor-pointer bg-[#5d51e8] hover:bg-[#4b3fd3] text-white shadow-md shadow-[#5d51e8]/25 active:scale-95"
                title="Sign In / Register"
              >
                <LogIn className="w-3.5 h-3.5" />
                <span>Sign In / Register</span>
              </Link>
            </div>
          ) : (
            <div className="hidden md:flex items-center gap-2 mr-2">
              <button
                type="button"
                onClick={() => setActiveView('products')}
                className={`flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-black transition-all cursor-pointer ${
                  activeView === 'products'
                    ? 'bg-[#5d51e8] text-white shadow-md shadow-[#5d51e8]/25'
                    : 'bg-slate-100 hover:bg-slate-200 text-slate-600 dark:bg-zinc-805 dark:text-zinc-305 dark:hover:bg-zinc-700'
                }`}
                title="Shop Products"
              >
                <Package className="w-3.5 h-3.5" />
                <span>Shop</span>
              </button>
              
              <button
                type="button"
                onClick={() => {
                  setActiveView('orders');
                  fetchUserOrders();
                }}
                className={`flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-black transition-all cursor-pointer ${
                  activeView === 'orders'
                    ? 'bg-[#5d51e8] text-white shadow-md shadow-[#5d51e8]/25'
                    : 'bg-slate-100 hover:bg-slate-200 text-slate-600 dark:bg-zinc-805 dark:text-zinc-305 dark:hover:bg-zinc-700'
                }`}
                title="My Orders"
              >
                <ClipboardList className="w-3.5 h-3.5" />
                <span>Orders</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveView('profile')}
                className={`flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-black transition-all cursor-pointer ${
                  activeView === 'profile'
                    ? 'bg-[#5d51e8] text-white shadow-md shadow-[#5d51e8]/25'
                    : 'bg-slate-100 hover:bg-slate-200 text-slate-600 dark:bg-zinc-805 dark:text-zinc-305 dark:hover:bg-zinc-700'
                }`}
                title="My Profile"
              >
                <User className="w-3.5 h-3.5" />
                <span>Profile</span>
              </button>

              {userProfile?.role === 'admin' && (
                <button
                  type="button"
                  onClick={handleOpenAdminPanel}
                  disabled={openingAdmin}
                  className="flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-black transition-all cursor-pointer bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-600 hover:to-amber-700 text-white shadow-md shadow-amber-500/25 active:scale-95 disabled:opacity-50"
                  title="Admin Portal"
                >
                  {openingAdmin ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Shield className="w-3.5 h-3.5" />
                  )}
                  <span>Admin Portal</span>
                </button>
              )}
            </div>
          )}

          {/* Desktop Sign Out */}
          {!isVisitorGuest && (
            <button 
              type="button"
              onClick={handleSignOutClick}
              className="hidden md:flex p-2 text-slate-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-950/20 rounded-full transition-colors cursor-pointer"
              title="Sign Out"
            >
              <LogOut className="w-5 h-5" />
            </button>
          )}

          {/* Mobile Header Search Button */}
          {activeView === 'products' && !isSingleProductGuestMode && (
            <button
              type="button"
              onClick={() => {
                const searchBtn = document.querySelector('button[title="Search catalog"]') as HTMLButtonElement;
                if (searchBtn) searchBtn.click();
              }}
              className="md:hidden w-10 h-10 border border-white/20 bg-white/10 backdrop-blur-md rounded-full flex items-center justify-center text-white shadow-md active:scale-95 transition-all cursor-pointer hover:bg-white/20"
              title="Quick Search"
            >
              <Search className="w-4.5 h-4.5" />
            </button>
          )}

          {/* Mobile Hamburger Menu Button */}
          <button
            type="button"
            onClick={() => setShowMobileMenu(true)}
            className={`md:hidden w-10 h-10 border rounded-full flex items-center justify-center shadow-md hover:shadow-lg active:scale-95 transition-all cursor-pointer ${
              activeView === 'products' 
                ? 'bg-white/10 border-white/20 backdrop-blur-md' 
                : 'bg-white dark:bg-zinc-800 border-slate-200 dark:border-zinc-700'
            }`}
            title="Menu"
          >
            <Menu className={`w-5 h-5 ${activeView === 'products' ? 'text-white' : 'text-slate-700 dark:text-slate-200'}`} />
          </button>
        </div>
      </header>

      {/* Mobile Top Dropdown Menu */}
      {showMobileMenu && (
        <div className="md:hidden fixed inset-0 z-50">
          {/* Backdrop */}
          <div 
            className="absolute inset-0 bg-black/40 backdrop-blur-sm animate-in fade-in duration-200"
            onClick={() => setShowMobileMenu(false)}
          />
          
          {/* Top Sheet */}
          <div className="absolute top-0 left-0 right-0 bg-white dark:bg-zinc-900 rounded-b-[2rem] shadow-2xl animate-in slide-in-from-top duration-300">
            {/* Header with close */}
            <div className="flex items-center justify-between px-6 pt-5 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="bg-[#5d51e8] p-2 rounded-xl text-white shadow-md shadow-[#5d51e8]/20">
                  <ShoppingCart className="w-4 h-4" />
                </div>
                <h3 className="text-sm font-black text-slate-900 dark:text-white">Balaji Textiles</h3>
              </div>
              <button
                type="button"
                onClick={() => setShowMobileMenu(false)}
                className="w-9 h-9 flex items-center justify-center rounded-full bg-slate-100 dark:bg-zinc-800 text-slate-500 dark:text-zinc-400 hover:bg-slate-200 dark:hover:bg-zinc-700 cursor-pointer transition-colors active:scale-95"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Navigation Items */}
            <div className="px-4 pb-5 space-y-1.5">
              {isVisitorGuest ? (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveView('products');
                      setShowMobileMenu(false);
                    }}
                    className="w-full flex items-center gap-4 px-4 py-3.5 rounded-2xl text-left transition-all active:scale-[0.98] cursor-pointer bg-[#5d51e8]/10 border border-[#5d51e8]/20"
                  >
                    <div className="w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0 bg-[#5d51e8] text-white shadow-md shadow-[#5d51e8]/20">
                      <Package className="w-5 h-5" />
                    </div>
                    <div>
                      <p className="text-sm font-black text-[#5d51e8]">Shop Products</p>
                      <p className="text-[11px] font-semibold text-slate-400 dark:text-zinc-500">Browse live catalog & designs</p>
                    </div>
                  </button>

                  <div className="border-t border-slate-100 dark:border-zinc-800 my-2" />

                  <Link
                    href={buildLoginUrl('browse')}
                    onClick={() => setShowMobileMenu(false)}
                    className="w-full flex items-center gap-4 px-4 py-3.5 rounded-2xl text-left transition-all active:scale-[0.98] cursor-pointer bg-gradient-to-r from-[#5d51e8] to-[#4b3fd3] text-white shadow-md shadow-[#5d51e8]/25"
                  >
                    <div className="w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0 bg-white/20 text-white">
                      <LogIn className="w-5 h-5" />
                    </div>
                    <div>
                      <p className="text-sm font-black text-white">Sign In / Register</p>
                      <p className="text-[11px] font-semibold text-white/80">Access B2B orders & wholesale profile</p>
                    </div>
                  </Link>
                </>
              ) : (
                <>
                  {userProfile?.role === 'admin' && (
                    <button
                      type="button"
                      onClick={() => {
                        setShowMobileMenu(false);
                        handleOpenAdminPanel();
                      }}
                      disabled={openingAdmin}
                      className="w-full flex items-center gap-4 px-4 py-3.5 rounded-2xl text-left transition-all active:scale-[0.98] cursor-pointer bg-gradient-to-r from-amber-500/15 to-amber-600/10 border border-amber-500/30"
                    >
                      <div className="w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0 bg-amber-500 text-white shadow-md shadow-amber-500/20">
                        {openingAdmin ? (
                          <Loader2 className="w-5 h-5 animate-spin" />
                        ) : (
                          <Shield className="w-5 h-5" />
                        )}
                      </div>
                      <div>
                        <p className="text-sm font-black text-amber-600 dark:text-amber-400">Admin Portal</p>
                        <p className="text-[11px] font-semibold text-slate-500 dark:text-zinc-400">Access administrator management dashboard</p>
                      </div>
                    </button>
                  )}
                  {[
                    { key: 'products' as const, icon: Package, label: 'Shop Products', desc: 'Browse & add items to your order' },
                    { key: 'orders' as const, icon: ClipboardList, label: 'My Orders', desc: 'Track your order history & status' },
                    { key: 'profile' as const, icon: User, label: 'My Profile', desc: 'View & edit your profile details' },
                  ].map((item) => {
                    const isActive = activeView === item.key;
                    return (
                      <button
                        key={item.key}
                        type="button"
                        onClick={() => {
                          setActiveView(item.key);
                          if (item.key === 'orders') fetchUserOrders();
                          setShowMobileMenu(false);
                        }}
                        className={`w-full flex items-center gap-4 px-4 py-3.5 rounded-2xl text-left transition-all active:scale-[0.98] cursor-pointer ${
                          isActive
                            ? 'bg-[#5d51e8]/10 border border-[#5d51e8]/20'
                            : 'hover:bg-slate-50 dark:hover:bg-zinc-800/50 border border-transparent'
                        }`}
                      >
                        <div className={`w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0 ${
                          isActive
                            ? 'bg-[#5d51e8] text-white shadow-md shadow-[#5d51e8]/20'
                            : 'bg-slate-100 dark:bg-zinc-800 text-slate-500 dark:text-zinc-400'
                        }`}>
                          <item.icon className="w-5 h-5" />
                        </div>
                        <div>
                          <p className={`text-sm font-black ${
                            isActive ? 'text-[#5d51e8]' : 'text-slate-800 dark:text-slate-200'
                          }`}>{item.label}</p>
                          <p className="text-[11px] font-semibold text-slate-400 dark:text-zinc-500">{item.desc}</p>
                        </div>
                        {isActive && (
                          <div className="ml-auto w-2 h-2 rounded-full bg-[#5d51e8] animate-pulse" />
                        )}
                      </button>
                    );
                  })}

                  {/* Divider */}
                  <div className="border-t border-slate-100 dark:border-zinc-800 my-2" />

                  {/* Sign Out */}
                  <button
                    type="button"
                    onClick={() => {
                      setShowMobileMenu(false);
                      handleSignOutClick();
                    }}
                    className="w-full flex items-center gap-4 px-4 py-3.5 rounded-2xl text-left hover:bg-red-50 dark:hover:bg-red-950/10 transition-all active:scale-[0.98] cursor-pointer border border-transparent"
                  >
                    <div className="w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0 bg-red-50 dark:bg-red-950/20 text-red-500">
                      <LogOut className="w-5 h-5" />
                    </div>
                    <div>
                      <p className="text-sm font-black text-red-600 dark:text-red-400">Sign Out</p>
                      <p className="text-[11px] font-semibold text-slate-400 dark:text-zinc-500">Log out from your account</p>
                    </div>
                  </button>
                </>
              )}
            </div>

            {/* Handle bar at bottom */}
            <div className="flex justify-center pb-3">
              <div className="w-10 h-1 bg-slate-200 dark:bg-zinc-700 rounded-full" />
            </div>
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <main className={`flex-grow w-full mx-auto ${activeView === 'products' ? 'max-w-none p-0 md:max-w-5xl md:p-5 md:sm:p-8 md:space-y-6' : 'max-w-5xl p-5 sm:p-8 space-y-6'}`}>
        
        {activeView === 'profile' ? (
          isVisitorGuest ? (
            <div className="py-20 text-center bg-white dark:bg-zinc-900 rounded-3xl border border-slate-200 dark:border-zinc-800 p-8 max-w-md mx-auto space-y-4 shadow-sm">
              <div className="w-14 h-14 rounded-2xl bg-[#5d51e8]/10 text-[#5d51e8] flex items-center justify-center mx-auto">
                <User className="w-7 h-7" />
              </div>
              <h3 className="text-lg font-black text-slate-800 dark:text-white">Sign In to View Profile</h3>
              <p className="text-xs font-semibold text-slate-500 dark:text-zinc-400">
                Please log in with your client account to view firm details, registration documents, and billing profile.
              </p>
              <Link
                href="/login"
                className="inline-flex items-center justify-center gap-2 w-full py-3 px-6 rounded-2xl bg-[#5d51e8] hover:bg-[#4b3fd3] text-white text-xs font-black shadow-md shadow-[#5d51e8]/25 transition-all"
              >
                <LogIn className="w-4 h-4" />
                <span>Sign In / Register</span>
              </Link>
            </div>
          ) : (
            <ClientProfileTab
              user={user}
              userProfile={userProfile}
              editName={editName}
              onEditNameChange={setEditName}
              profileFields={profileFields}
              profileValues={profileValues}
              onProfileFieldChange={handleProfileFieldChange}
              onSave={handleSaveProfile}
              savingProfile={savingProfile}
              profileError={profileError}
              profileSuccess={profileSuccess}
              lang={lang}
              t={t}
              onRefreshProfile={refreshProfile}
            />
          )
        ) : activeView === 'orders' ? (
          isVisitorGuest ? (
            <div className="py-20 text-center bg-white dark:bg-zinc-900 rounded-3xl border border-slate-200 dark:border-zinc-800 p-8 max-w-md mx-auto space-y-4 shadow-sm">
              <div className="w-14 h-14 rounded-2xl bg-[#5d51e8]/10 text-[#5d51e8] flex items-center justify-center mx-auto">
                <ClipboardList className="w-7 h-7" />
              </div>
              <h3 className="text-lg font-black text-slate-800 dark:text-white">Sign In to View Orders</h3>
              <p className="text-xs font-semibold text-slate-500 dark:text-zinc-400">
                Please log in with your account to track your order history, delivery notes, and release statuses.
              </p>
              <Link
                href="/login"
                className="inline-flex items-center justify-center gap-2 w-full py-3 px-6 rounded-2xl bg-[#5d51e8] hover:bg-[#4b3fd3] text-white text-xs font-black shadow-md shadow-[#5d51e8]/25 transition-all"
              >
                <LogIn className="w-4 h-4" />
                <span>Sign In / Register</span>
              </Link>
            </div>
          ) : (
            <ClientOrdersList
              orders={userOrders}
              onCancelOrder={handleCancelOrder}
              onUpdateOrder={handleUpdateOrder}
              priceRangePct={globalSettings?.priceRangePct || 5}
            />
          )
        ) : (
          <ClientProductGrid
            products={visibleProducts}
            filteredProducts={filteredProducts}
            initialProductId={targetProductId || undefined}
            singleProductMode={isSingleProductGuestMode}
            sharedProductNotFound={sharedProductNotFound}
            onRequireLogin={(intent) => router.push(buildLoginUrl(intent))}
            loading={isSingleProductGuestMode ? loadingSharedProduct : loading}
            searchQuery={searchQuery}
            onSearchChange={setSearchQuery}
            selectedIds={selectedIds}
            onToggleProduct={handleToggleProduct}
            onPlaceOrder={handlePlaceOrder}
            onPreviewOrder={() => setShowPreviewModal(true)}
            submittingOrder={submittingOrder}
            lang={lang}
            t={t}
            profileName={profileName}
            getProductIcon={getProductIcon}
            categoriesList={globalSettings?.categories || []}
            priceRangePct={globalSettings?.priceRangePct || 5}
            onLoadMore={handleLoadMoreProducts}
            hasMore={hasMore}
          />
        )}
      </main>

      {/* Order Preview Modal */}
      <OrderPreviewModal
        isOpen={showPreviewModal}
        onClose={() => setShowPreviewModal(false)}
        items={previewItems}
        onRemoveItem={(cartKey) => {
          setSelectedIds(prev => {
            const next = new Set(prev);
            next.delete(cartKey);
            return next;
          });
          setSelectedVariants(prev => {
            const next = { ...prev };
            delete next[cartKey];
            return next;
          });
        }}
        onConfirmOrder={async () => {
          await handlePlaceOrder();
          setShowPreviewModal(false);
        }}
        isGuest={isVisitorGuest}
        submittingOrder={submittingOrder}
        lang={lang}
        priceRangePct={globalSettings?.priceRangePct || 5}
      />

      {/* Success Popup Modal */}
      <OrderSuccessModal
        isOpen={showSuccessModal}
        onClose={() => setShowSuccessModal(false)}
        title={t('orderSuccessTitle')}
        message={t('orderSuccessSub')}
        okText={t('okBtn')}
        whatsAppUrl={lastOrderWhatsAppUrl}
      />

      {/* Confirm Sign Out Modal */}
      <ConfirmModal
        isOpen={showSignOutModal}
        onClose={() => setShowSignOutModal(false)}
        onConfirm={handleConfirmSignOut}
        title="Sign Out"
        message="Are you sure you want to sign out from your account?"
        confirmText="Yes, Sign Out"
        cancelText="Cancel"
      />
    </div>
  );
}
