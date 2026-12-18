import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { Search, ShoppingCart, Loader2, Check, SlidersHorizontal, RotateCcw, X, ChevronUp, ChevronLeft, ChevronRight, PackageX, Sparkles, Eye, Share2, ZoomIn, Lock, LogIn } from 'lucide-react';
import { Product, ProductVariant, getPriceRange } from '../../lib/db';
import { useAuth } from '../../context/AuthContext';
import ProductPreview from '../molecules/ProductPreview';
import ProductDetailSheet from './ProductDetailSheet';
import ShareProductModal from './ShareProductModal';
import { transformImageUrl, getSizedImageUrl } from '../../lib/image';
import InteractiveImageZoomModal from '../ui/InteractiveImageZoomModal';
import Loader from '../atoms/Loader';

const triggerHaptic = (type: 'light' | 'double' | 'success') => {
  if (typeof window !== 'undefined' && typeof navigator !== 'undefined' && navigator.vibrate) {
    if (type === 'light') {
      navigator.vibrate(10);
    } else if (type === 'double') {
      navigator.vibrate([12, 50, 12]);
    } else if (type === 'success') {
      navigator.vibrate([15, 30, 10]);
    }
  }
};

// ──────────────────────────────────────────────
// ReelProductCard — single full-screen product
// Vertical scroll = next product, Horizontal swipe = next variant image
// ──────────────────────────────────────────────
function ReelProductCard({
  product,
  idx,
  totalProducts,
  selectedIds,
  onToggleProduct,
  getProductIcon,
  lang,
  showFiltersPanel,
  setShowFiltersPanel,
  showSearchInput,
  setShowSearchInput,
  searchQuery,
  onSearchChange,
  isFilterActive,
  priceRangePct = 0,
  activeReelIdx,
  readOnly = false,
  onShareProduct,
  showSwipeLoginHint = false,
}: {
  product: Product;
  idx: number;
  totalProducts: number;
  selectedIds: Set<string>;
  onToggleProduct: (id: string, variantName?: string, imageUrl?: string) => void;
  getProductIcon: (category: string, size?: string) => React.ReactNode;
  lang: 'en' | 'hi';
  showFiltersPanel: boolean;
  setShowFiltersPanel: React.Dispatch<React.SetStateAction<boolean>>;
  showSearchInput: boolean;
  setShowSearchInput: React.Dispatch<React.SetStateAction<boolean>>;
  searchQuery: string;
  onSearchChange: (val: string) => void;
  isFilterActive: boolean;
  priceRangePct?: number;
  activeReelIdx: number;
  readOnly?: boolean;
  onShareProduct: (product: Product) => void;
  showSwipeLoginHint?: boolean;
}) {
  const [activeImgIdx, setActiveImgIdx] = useState(0);
  const touchStartX = useRef(0);
  const touchStartY = useRef(0);
  const swiping = useRef(false);
  const lastTapRef = useRef<number>(0);
  const cardRef = useRef<HTMLDivElement | null>(null);

  // Build full images list
  const imagesList = product.images && product.images.length > 0
    ? product.images
    : (product.imageUrl ? [{ url: product.imageUrl, label: 'Main Image' }] : []);

  const hasMultipleImages = imagesList.length > 1;

  const visibleVariants = (product.variants || []).filter(v => v.inStock !== false && !v.isAbandoned);

  // Find which variant matches the current image index
  const activeVariant: ProductVariant | undefined =
    visibleVariants.find(v => v.imageIndex === activeImgIdx) || visibleVariants[0] || undefined;

  const isSelected = selectedIds.has((product.id || '') + '|' + (activeVariant?.name || ''));
  const [showZoomModal, setShowZoomModal] = useState(false);

  const handleShare = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!product?.id) return;
    onShareProduct(product);
  };

  // Touch handlers for horizontal swipe
  const handleTouchStart = (e: React.TouchEvent) => {
    touchStartX.current = e.touches[0].clientX;
    touchStartY.current = e.touches[0].clientY;
    swiping.current = false;
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    const deltaX = e.changedTouches[0].clientX - touchStartX.current;
    const deltaY = e.changedTouches[0].clientY - touchStartY.current;

    // Trigger horizontal swipe if horizontal movement > vertical movement and > 30px
    if (Math.abs(deltaX) > Math.abs(deltaY) && Math.abs(deltaX) > 30) {
      e.stopPropagation();
      if (deltaX < 0 && activeImgIdx < imagesList.length - 1) {
        // Swipe left → next image
        setActiveImgIdx(prev => prev + 1);
      } else if (deltaX > 0 && activeImgIdx > 0) {
        // Swipe right → prev image
        setActiveImgIdx(prev => prev - 1);
      }
    } else if (Math.abs(deltaX) < 20 && Math.abs(deltaY) < 20) {
      // Tap detected (low/no movement)
      if (!readOnly) {
        e.preventDefault();
        handleAddToCart('light');
      }
    }
  };

  const currentImageUrl = imagesList[activeImgIdx]
    ? getSizedImageUrl(imagesList[activeImgIdx].url, 'reel')
    : '';
  const zoomImageUrl = imagesList[activeImgIdx]
    ? getSizedImageUrl(imagesList[activeImgIdx].url, 'zoom')
    : '';
  const isWeb = currentImageUrl.startsWith('http') || currentImageUrl.startsWith('https') || currentImageUrl.startsWith('data:image/');

  const handleAddToCart = (hapticType: 'light' | 'double' | 'success' = 'light') => {
    const variantName = activeVariant?.name;
    const selectUrl = imagesList[activeImgIdx]?.url || product.imageUrl;
    onToggleProduct(product.id || '', variantName, selectUrl);
    triggerHaptic(hapticType);
  };

  return (
    <div
      ref={cardRef}
      className="relative w-full flex-shrink-0"
      style={{
        height: '100dvh',
        scrollSnapAlign: 'start',
        scrollSnapStop: 'always',
      }}
    >
      {/* Full-screen product image — pointer-events-none/select-none stops native drag from breaking gestures */}
      {isWeb ? (
        <div
          className={`absolute inset-0 w-full h-full overflow-hidden flex items-center justify-center bg-black/95 ${idx === activeReelIdx && hasMultipleImages ? 'animate-peek' : ''
            }`}
          style={{ touchAction: 'manipulation' }}
          onTouchStart={handleTouchStart}
          onTouchEnd={handleTouchEnd}
          onClick={() => {
            if (!readOnly) {
              handleAddToCart('light');
            }
          }}
        >
          {/* Background CSS blur using the cached image URL without duplicate <img> decoding pass */}
          <div
            className="absolute inset-0 w-full h-full bg-cover bg-center blur-xl opacity-40 scale-110 pointer-events-none select-none accelerate-gpu"
            style={{ backgroundImage: `url("${currentImageUrl}")` }}
          />
          {/* Crisp centered foreground copy with priority preloading & async decoding */}
          <img
            src={currentImageUrl}
            alt={product.nameEn}
            className="relative z-10 max-w-full max-h-full object-contain pointer-events-none select-none"
            loading={idx === activeReelIdx || Math.abs(idx - activeReelIdx) <= 1 ? "eager" : "lazy"}
            decoding="async"
            // @ts-ignore
            fetchPriority={idx === activeReelIdx ? 'high' : Math.abs(idx - activeReelIdx) <= 1 ? 'low' : 'auto'}
            draggable={false}
          />
        </div>
      ) : (
        <div
          className="absolute inset-0 w-full h-full bg-gradient-to-br from-indigo-600 to-purple-700 flex items-center justify-center"
          style={{ touchAction: 'manipulation' }}
          onTouchStart={handleTouchStart}
          onTouchEnd={handleTouchEnd}
          onClick={() => {
            if (!readOnly) {
              handleAddToCart('light');
            }
          }}
        >
          <span className="text-white/30 text-6xl font-black uppercase">{product.category}</span>
        </div>
      )}

      {/* Gradient overlays */}
      <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/25 to-transparent pointer-events-none" />
      <div className="absolute inset-0 bg-gradient-to-b from-black/30 via-transparent to-transparent pointer-events-none" />

      {/* ── Top Card Select Button ── */}
      {!readOnly && (
        <div className="absolute left-4 top-28 z-45 flex flex-row gap-2">
          <button
            onClick={(e) => {
              e.stopPropagation();
              handleAddToCart('double');
            }}
            className={`h-9 px-3.5 rounded-full flex items-center justify-center gap-1.5 border-2 transition-all cursor-pointer shadow-xl active:scale-95 ${isSelected
                ? 'bg-gradient-to-tr from-[#ec4899] to-[#f43f5e] text-white border-[#ec4899] scale-105 shadow-pink-500/30 font-black'
                : 'bg-black/50 backdrop-blur-md border-pink-500/30 text-pink-200 hover:text-white font-extrabold'
              }`}
            title="Select item"
          >
            <Check className="w-3.5 h-3.5 stroke-[3]" />
            <span className="text-[9px] uppercase tracking-wider">{isSelected ? 'Selected' : 'Select'}</span>
          </button>
        </div>
      )}

      {/* Left/Right tap zones for image navigation */}
      {hasMultipleImages && (
        <>
          {activeImgIdx > 0 && (
            <button
              onClick={() => setActiveImgIdx(prev => prev - 1)}
              className="absolute left-2 top-1/2 -translate-y-1/2 z-40 w-9 h-9 rounded-full bg-black/25 backdrop-blur-md flex items-center justify-center text-white/70 active:scale-90 transition-transform"
            >
              <ChevronLeft className="w-5 h-5" />
            </button>
          )}
          {activeImgIdx < imagesList.length - 1 && (
            <button
              onClick={() => setActiveImgIdx(prev => prev + 1)}
              className="absolute right-2 top-1/2 -translate-y-1/2 z-40 w-9 h-9 rounded-full bg-black/25 backdrop-blur-md flex items-center justify-center text-white/70 active:scale-90 transition-transform"
            >
              <ChevronRight className="w-5 h-5" />
            </button>
          )}
        </>
      )}

      {/* Active variant label — floating pill */}
      {activeVariant && (
        <div
          key={activeVariant.name}
          className="absolute top-20 left-1/2 z-40 bg-gradient-to-r from-[#5d51e8] to-[#8b5cf6] text-white text-[11px] font-black px-4 py-1.5 rounded-full shadow-lg shadow-purple-500/30 animate-spring-pop"
        >
          {activeVariant.name}
        </div>
      )}


      {/* Bottom overlay with product info */}
      <div className="absolute bottom-0 left-0 right-0 z-40 p-5 pb-6 flex flex-col max-h-[60dvh]">

        {/* Scrollable product details wrapper (name, desc, variants) */}
        <div className="overflow-y-auto scrollbar-none space-y-2.5 mb-2.5 pr-1">
          {/* Category badge — vibrant color */}
          <div className="inline-flex items-center gap-1.5 bg-gradient-to-r from-[#5d51e8]/40 to-[#8b5cf6]/40 backdrop-blur-md border border-[#8b5cf6]/30 text-[#c4b5fd] rounded-full px-3 py-1">
            {getProductIcon(product.category, "w-3.5 h-3.5")}
            <span className="text-[10px] font-black uppercase tracking-wider">
              {product.category}
            </span>
          </div>

          {/* Product Brand badge */}
          {product.brand && (
            <div className="inline-flex items-center gap-1.5 flex-wrap ml-2">
              <span className="bg-amber-400 text-slate-950 px-2.5 py-1 rounded-lg text-[10px] sm:text-xs font-black uppercase tracking-wide shadow-lg border border-amber-300">
                Brand: {product.brand}
              </span>
            </div>
          )}

          {/* Product Name — line-clamped to max 2 lines with responsive font */}
          <h2 className="text-xl sm:text-2xl font-black leading-tight drop-shadow-lg bg-gradient-to-r from-white via-white to-[#c4b5fd] bg-clip-text text-transparent line-clamp-2">
            {product.nameEn}
          </h2>

          {/* Description — soft blue tint */}
          {product.descEn && (
            <p className="text-xs font-bold text-blue-200/50 line-clamp-2 leading-relaxed max-w-[90%]">
              {product.descEn}
            </p>
          )}

          {/* Price — vibrant green accent */}
          <div className="flex items-baseline gap-1.5">
            <span className="text-xl font-black text-emerald-400 drop-shadow-md">
              {getPriceRange(product.price, (product.priceRangePct !== undefined && product.priceRangePct !== null) ? product.priceRangePct : priceRangePct, (product as any).minPrice, (product as any).maxPrice)}
            </span>
            <span className="text-xs font-extrabold text-emerald-400/40">
              / {product.unit}
            </span>
          </div>

          {/* Variant chips — horizontal scroll flex-nowrap to easily handle 20+ variants */}
          {visibleVariants && visibleVariants.length > 0 && (
            <div className="flex items-center gap-2.5 overflow-x-auto scrollbar-none pb-1 flex-row flex-nowrap">
              {visibleVariants.map((v) => {
                const isActiveVar = activeVariant?.id === v.id;
                const varImg = imagesList[v.imageIndex];
                const varImgUrl = varImg ? getSizedImageUrl(varImg.url, 'thumb') : '';
                const isVarImgWeb = varImgUrl && (varImgUrl.startsWith('http') || varImgUrl.startsWith('https') || varImgUrl.startsWith('data:image/'));

                return (
                  <button
                    key={v.id}
                    onClick={() => {
                      if (v.imageIndex >= 0 && v.imageIndex < imagesList.length) {
                        setActiveImgIdx(v.imageIndex);
                        triggerHaptic('light');
                      }
                    }}
                    className={`flex-shrink-0 flex items-center justify-center transition-all cursor-pointer relative overflow-hidden ${isActiveVar
                        ? 'w-11 h-11 rounded-full ring-2 ring-white scale-110 shadow-lg'
                        : 'w-9 h-9 rounded-full opacity-60 hover:opacity-100 border border-white/10'
                      }`}
                    title={v.name}
                  >
                    {isVarImgWeb ? (
                      <img
                        src={varImgUrl}
                        alt={v.name}
                        className="w-full h-full object-cover rounded-full"
                        loading="lazy"
                        decoding="async"
                      />
                    ) : (
                      <div className="w-full h-full bg-gradient-to-br from-indigo-500 to-purple-600 rounded-full flex items-center justify-center text-[10px] font-black text-white uppercase">
                        {v.name}
                      </div>
                    )}
                    {/* Subtle inner border overlay */}
                    <div className="absolute inset-0 rounded-full border border-white/10 pointer-events-none" />
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Add to Cart button or Stock status */}
        {readOnly ? (
          <div className="flex items-center gap-2 w-full flex-shrink-0">
            <div className={`flex-1 py-3.5 rounded-2xl text-xs font-black flex items-center justify-center gap-2 ${product.inStock
                ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20'
                : 'bg-red-500/10 text-red-400 border border-red-500/20'
              }`}>
              <span className="w-1.5 h-1.5 rounded-full bg-current animate-pulse" />
              <span>{product.inStock ? 'In Stock' : 'Out of Stock'}</span>
            </div>
            <button
              type="button"
              onClick={handleShare}
              className="p-3.5 rounded-2xl bg-white/10 hover:bg-white/20 backdrop-blur-md text-white border border-white/15 transition-all active:scale-90 cursor-pointer flex-shrink-0"
              title="Share Product"
            >
              <Share2 className="w-4 h-4" />
            </button>
            {isWeb && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setShowZoomModal(true);
                }}
                className="p-3.5 rounded-2xl bg-white/10 hover:bg-white/20 backdrop-blur-md text-white border border-white/15 transition-all active:scale-90 cursor-pointer flex-shrink-0"
                title="HD Zoom In / Out (+ / - / %)"
              >
                <ZoomIn className="w-4 h-4 text-white" />
              </button>
            )}
          </div>
        ) : (
          <div className="flex items-center gap-2 w-full flex-shrink-0">
            <button
              onClick={() => handleAddToCart('success')}
              className={`flex-1 py-3.5 rounded-2xl text-xs font-black flex items-center justify-center gap-2 cursor-pointer transition-all active:scale-[0.97] ${isSelected
                  ? 'bg-white text-[#5d51e8] shadow-lg'
                  : 'bg-gradient-to-r from-[#5d51e8] to-[#7c3aed] text-white shadow-lg shadow-[#5d51e8]/30'
                }`}
            >
              {isSelected ? (
                <>
                  <Check className="w-4 h-4" />
                  <span>Selected{activeVariant ? ` · ${activeVariant.name}` : ''}</span>
                </>
              ) : (
                <>
                  <ShoppingCart className="w-4 h-4" />
                  <span>Add to Cart{activeVariant ? ` · ${activeVariant.name}` : ''}</span>
                </>
              )}
            </button>
            <button
              type="button"
              onClick={handleShare}
              className="p-3.5 rounded-2xl bg-white/10 hover:bg-white/20 backdrop-blur-md text-white border border-white/15 transition-all active:scale-90 cursor-pointer flex-shrink-0"
              title="Share Product"
            >
              <Share2 className="w-4 h-4" />
            </button>
            {isWeb && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setShowZoomModal(true);
                }}
                className="p-3.5 rounded-2xl bg-white/10 hover:bg-white/20 backdrop-blur-md text-white border border-white/15 transition-all active:scale-90 cursor-pointer flex-shrink-0"
                title="HD Zoom In / Out (+ / - / %)"
              >
                <ZoomIn className="w-4 h-4 text-white" />
              </button>
            )}
          </div>
        )}

        {showSwipeLoginHint && (
          <div className="mt-2.5 flex items-center justify-center gap-1 text-[10px] font-bold text-white/60 pointer-events-none">
            <ChevronUp className="w-3.5 h-3.5 animate-bounce" />
            <span>Swipe up to sign in with Gmail &amp; see full catalog</span>
          </div>
        )}
      </div>

      {/* Interactive HD Zoom Canvas Modal */}
      {showZoomModal && isWeb && (
        <InteractiveImageZoomModal
          imageUrl={zoomImageUrl}
          title={product.nameEn}
          subtitle={`Code: ${product.code || product.id} • ${product.category}${activeVariant ? ` • ${activeVariant.name}` : ''}`}
          onClose={() => setShowZoomModal(false)}
        />
      )}
    </div>
  );
}

interface ClientProductGridProps {
  products: Product[];
  filteredProducts: Product[];
  loading: boolean;
  searchQuery: string;
  onSearchChange: (val: string) => void;
  selectedIds: Set<string>;
  onToggleProduct: (id: string, variantName?: string, imageUrl?: string) => void;
  onPlaceOrder: () => void;
  onPreviewOrder?: () => void;
  submittingOrder: boolean;
  lang: 'en' | 'hi';
  t: (key: string) => string;
  profileName: string;
  getProductIcon: (category: string, size?: string) => React.ReactNode;
  categoriesList: string[];
  priceRangePct: number;
  onLoadMore?: () => void;
  hasMore?: boolean;
  readOnly?: boolean;
  onFlagStock?: (product: Product) => void;
  flaggingProductId?: string | null;
  initialProductId?: string;
  singleProductMode?: boolean;
  onRequireLogin?: (intent?: 'browse' | 'order') => void;
  sharedProductNotFound?: boolean;
}

// Hook for detecting mobile viewport
function useIsMobile(breakpoint = 768) {
  const [isMobile, setIsMobile] = useState(false);
  useEffect(() => {
    const check = () => setIsMobile(window.innerWidth <= breakpoint);
    check();
    window.addEventListener('resize', check);
    return () => window.removeEventListener('resize', check);
  }, [breakpoint]);
  return isMobile;
}

export default function ClientProductGrid({
  products,
  filteredProducts,
  loading,
  searchQuery,
  onSearchChange,
  selectedIds,
  onToggleProduct,
  onPlaceOrder,
  onPreviewOrder,
  submittingOrder,
  lang,
  t,
  profileName,
  getProductIcon,
  categoriesList = [],
  priceRangePct = 0,
  onLoadMore,
  hasMore = false,
  readOnly = false,
  onFlagStock,
  flaggingProductId = null,
  initialProductId,
  singleProductMode = false,
  onRequireLogin,
  sharedProductNotFound = false,
}: ClientProductGridProps) {
  const { signInWithGoogle } = useAuth();
  const isMobile = useIsMobile();
  const [visibleCount, setVisibleCount] = useState(12);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const [shareModalProduct, setShareModalProduct] = useState<Product | null>(null);
  const [googleGateLoading, setGoogleGateLoading] = useState(false);
  const [googleGateError, setGoogleGateError] = useState<string | null>(null);

  const handleGoogleGateLogin = async () => {
    setGoogleGateLoading(true);
    setGoogleGateError(null);
    try {
      await signInWithGoogle();
    } catch (err: any) {
      if (err?.code !== 'auth/popup-closed-by-user') {
        setGoogleGateError(err?.message || 'Google Sign-In failed. Please use the Login page.');
      }
    } finally {
      setGoogleGateLoading(false);
    }
  };

  const handleShareProduct = (product: Product, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!product?.id) return;
    setShareModalProduct(product);
  };

  // States for detail modal
  const [detailProduct, setDetailProduct] = useState<Product | null>(null);
  const [isDetailOpen, setIsDetailOpen] = useState(false);
  const initialOpenedRef = useRef<string | null>(null);

  // Dynamically calculate minimum and maximum price in catalog in a single O(N) pass
  const { absoluteMinPrice, absoluteMaxPrice } = useMemo(() => {
    if (products.length === 0) {
      return { absoluteMinPrice: 0, absoluteMaxPrice: 150000 };
    }
    let min = products[0].price;
    let max = products[0].price;
    for (let i = 1; i < products.length; i++) {
      const p = products[i].price;
      if (p < min) min = p;
      if (p > max) max = p;
    }
    return { absoluteMinPrice: min, absoluteMaxPrice: max };
  }, [products]);

  const [selectedCategory, setSelectedCategory] = useState('All');
  const [priceFilter, setPriceFilter] = useState(absoluteMaxPrice);
  const [minPriceFilter, setMinPriceFilter] = useState(absoluteMinPrice);
  const [showFiltersPanel, setShowFiltersPanel] = useState(false);
  const [showSearchInput, setShowSearchInput] = useState(false);

  const isFilterActive = selectedCategory !== 'All' || !!searchQuery || priceFilter < absoluteMaxPrice || minPriceFilter > absoluteMinPrice;

  // Bottom Sheet drag state
  const [dragY, setDragY] = useState(0);
  const dragStartY = useRef(0);

  const handleDragStart = (e: React.TouchEvent) => {
    dragStartY.current = e.touches[0].clientY;
  };

  const handleDragMove = (e: React.TouchEvent) => {
    const currentY = e.touches[0].clientY;
    const diffY = currentY - dragStartY.current;
    if (diffY > 0) {
      setDragY(diffY);
    }
  };

  const handleDragEnd = () => {
    if (dragY > 80) {
      setShowFiltersPanel(false);
    }
    setDragY(0);
  };

  // Mobile reels state
  const [activeReelIdx, setActiveReelIdx] = useState(0);
  const reelsContainerRef = useRef<HTMLDivElement | null>(null);

  // Reset price range when products list changes
  useEffect(() => {
    if (products.length > 0) {
      setPriceFilter(absoluteMaxPrice);
      setMinPriceFilter(absoluteMinPrice);
    }
  }, [products, absoluteMinPrice, absoluteMaxPrice]);

  // Combined product filtering logic (memoized to prevent unstable array refs & scroll resets)
  const finalFilteredProducts = useMemo(() => {
    if (singleProductMode) {
      return products;
    }
    return products.filter(product => {
      const name = lang === 'en' ? product.nameEn : product.nameHi;
      const desc = lang === 'en' ? product.descEn : product.descHi;
      const q = searchQuery.toLowerCase().trim();
      const matchesSearch =
        !q ||
        name.toLowerCase().includes(q) ||
        desc.toLowerCase().includes(q) ||
        product.category.toLowerCase().includes(q) ||
        (product.code && product.code.toLowerCase().includes(q)) ||
        (product.design && product.design.toLowerCase().includes(q)) ||
        (product.brand && product.brand.toLowerCase().includes(q));
      const matchesCategory =
        selectedCategory === 'All' ||
        product.category.toLowerCase() === selectedCategory.toLowerCase();
      const matchesPrice = product.price >= minPriceFilter && product.price <= priceFilter;
      return matchesSearch && matchesCategory && matchesPrice;
    });
  }, [singleProductMode, products, lang, searchQuery, selectedCategory, minPriceFilter, priceFilter]);

  // Focus / open targeted product from shared deep link ONCE (never resets scroll on subsequent re-renders)
  useEffect(() => {
    if (!initialProductId) {
      initialOpenedRef.current = null;
      return;
    }
    if (initialOpenedRef.current === initialProductId) return;
    if (finalFilteredProducts.length === 0) return;

    const matchIdx = finalFilteredProducts.findIndex(
      p => p.id === initialProductId || (p.code && p.code.toLowerCase() === initialProductId.toLowerCase())
    );
    if (matchIdx === -1) return;

    initialOpenedRef.current = initialProductId;

    if (isMobile) {
      if (reelsContainerRef.current) {
        const slideHeight = reelsContainerRef.current.clientHeight || window.innerHeight;
        reelsContainerRef.current.scrollTop = matchIdx * slideHeight;
      }
      setActiveReelIdx(matchIdx);
    } else if (!singleProductMode) {
      setDetailProduct(finalFilteredProducts[matchIdx]);
      setIsDetailOpen(true);
    }
  }, [initialProductId, isMobile, finalFilteredProducts, singleProductMode]);

  // Predictive prefetching for smooth reels navigation and variant selection
  useEffect(() => {
    if (!isMobile || finalFilteredProducts.length === 0) return;

    const urlsToPreload = new Set<string>();

    // 1. Preload the next product's main image
    const nextProduct = finalFilteredProducts[activeReelIdx + 1];
    if (nextProduct) {
      const nextUrl = nextProduct.images && nextProduct.images.length > 0
        ? nextProduct.images[0].url
        : nextProduct.imageUrl;
      if (nextUrl) urlsToPreload.add(transformImageUrl(nextUrl));
    }

    // 2. Preload the active product's variant images (for instant horizontal switching)
    const currentProduct = finalFilteredProducts[activeReelIdx];
    if (currentProduct && currentProduct.images) {
      currentProduct.images.slice(1).forEach(img => {
        urlsToPreload.add(transformImageUrl(img.url));
      });
    }

    // 3. Preload the next-next product's main image
    const nextNextProduct = finalFilteredProducts[activeReelIdx + 2];
    if (nextNextProduct) {
      const nextNextUrl = nextNextProduct.images && nextNextProduct.images.length > 0
        ? nextNextProduct.images[0].url
        : nextNextProduct.imageUrl;
      if (nextNextUrl) urlsToPreload.add(transformImageUrl(nextNextUrl));
    }

    // Trigger background loading
    urlsToPreload.forEach(url => {
      if (url.startsWith('http') || url.startsWith('data:')) {
        const img = new Image();
        img.src = url;
      }
    });
  }, [activeReelIdx, finalFilteredProducts, isMobile]);

  // Reset page limit when filters/search changes
  useEffect(() => {
    setVisibleCount(12);
  }, [searchQuery, selectedCategory, priceFilter]);

  // Infinite Scroll logic via IntersectionObserver (desktop only)
  useEffect(() => {
    if (isMobile) return;
    const observer = new IntersectionObserver((entries) => {
      const target = entries[0];
      if (target.isIntersecting) {
        setVisibleCount((prev) => Math.min(prev + 12, finalFilteredProducts.length));
      }
    }, {
      rootMargin: '200px',
    });

    const currentSentinel = sentinelRef.current;
    if (currentSentinel) {
      observer.observe(currentSentinel);
    }

    return () => {
      if (currentSentinel) {
        observer.unobserve(currentSentinel);
      }
    };
  }, [finalFilteredProducts.length, isMobile]);

  const paginatedProducts = finalFilteredProducts.slice(0, visibleCount);

  const handleCardClick = (product: Product) => {
    setDetailProduct(product);
    setIsDetailOpen(true);
  };

  // Track active reel via scroll position
  const handleReelScroll = useCallback(() => {
    const container = reelsContainerRef.current;
    if (!container) return;
    const scrollTop = container.scrollTop;
    const height = container.clientHeight;
    if (!height) return;

    const maxIdx = singleProductMode
      ? finalFilteredProducts.length // Includes Slide 1 = Gmail Login Gate
      : Math.max(0, finalFilteredProducts.length - 1);
    const idx = Math.round(scrollTop / height);
    const active = Math.max(0, Math.min(idx, maxIdx));
    setActiveReelIdx(active);

    // Trigger loading next batch when close to the bottom (full catalog mode only)
    if (!singleProductMode && active >= finalFilteredProducts.length - 3 && hasMore && onLoadMore) {
      onLoadMore();
    }
  }, [finalFilteredProducts.length, hasMore, onLoadMore, singleProductMode]);

  // Helper: get product image URL
  const getProductImageUrl = (product: Product): string => {
    if (product.images && product.images.length > 0) {
      return transformImageUrl(product.images[0].url);
    }
    return product.imageUrl ? transformImageUrl(product.imageUrl) : '';
  };

  const isWebImageUrl = (url: string) =>
    url.startsWith('http') || url.startsWith('https') || url.startsWith('data:image/');

  // ──────────────────────────────────────────────
  // MOBILE REELS VIEW
  // ──────────────────────────────────────────────
  if (isMobile) {
    if (loading) {
      return <Loader variant="fullscreen" text={lang === 'en' ? 'Loading products...' : 'उत्पाद लोड हो रहे हैं...'} />;
    }



    return (
      <>
        {/* ── Top Mobile Bar: Single-Product Guest Banner OR Full Search/Filter/Counter ── */}
        {singleProductMode ? (
          <div className="fixed top-16 left-3.5 right-3.5 z-45 flex items-center justify-between gap-2">
            <div className="inline-flex items-center gap-1.5 bg-black/70 backdrop-blur-2xl border border-white/15 px-3 py-2 rounded-2xl shadow-xl">
              <Sparkles className="w-3.5 h-3.5 text-amber-300 flex-shrink-0" />
              <span className="text-[11px] font-black text-white">Shared Product</span>
            </div>
            <button
              type="button"
              onClick={handleGoogleGateLogin}
              disabled={googleGateLoading}
              className="inline-flex items-center gap-1.5 bg-white text-slate-900 hover:bg-slate-100 px-3.5 py-2 rounded-2xl text-[11px] font-black shadow-xl active:scale-95 transition-all cursor-pointer disabled:opacity-60"
            >
              {googleGateLoading ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#5d51e8]" />
              ) : (
                <LogIn className="w-3.5 h-3.5 text-[#5d51e8]" />
              )}
              <span>Sign in with Gmail</span>
            </button>
          </div>
        ) : (
          <div className="fixed top-16 left-3.5 right-3.5 z-45 flex items-center gap-2">
            {/* Always-Open Search Input Bar */}
            <div className="flex-1 flex items-center gap-2 bg-black/65 backdrop-blur-2xl border border-cyan-500/35 hover:border-cyan-400 focus-within:border-cyan-400 focus-within:ring-2 focus-within:ring-cyan-500/25 px-3.5 py-2.5 rounded-2xl shadow-2xl transition-all">
              <Search className="w-4 h-4 text-cyan-400 flex-shrink-0" />
              <input
                type="text"
                placeholder={lang === 'en' ? 'Search saree code, design, name...' : 'साड़ी कोड, डिजाइन या नाम खोजें...'}
                value={searchQuery}
                onChange={(e) => onSearchChange(e.target.value)}
                className="w-full bg-transparent text-white text-xs font-bold placeholder-white/40 outline-none"
              />
              {searchQuery && (
                <button
                  onClick={() => onSearchChange('')}
                  className="p-1 rounded-full text-white/50 hover:text-white active:scale-90 transition-transform"
                  title="Clear search"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {/* Filter Toggle Button */}
            <button
              onClick={(e) => {
                e.stopPropagation();
                setShowFiltersPanel(prev => !prev);
                triggerHaptic('light');
              }}
              className={`w-10 h-10 rounded-2xl flex flex-col items-center justify-center border transition-all active:scale-90 shadow-xl cursor-pointer flex-shrink-0 relative ${showFiltersPanel
                  ? 'bg-gradient-to-tr from-[#8b5cf6] to-[#6366f1] border-[#8b5cf6] text-white shadow-purple-500/30'
                  : 'bg-black/65 backdrop-blur-2xl border-purple-500/35 text-purple-200 hover:text-white'
                }`}
              title="Filter category & price"
            >
              {showFiltersPanel ? <X className="w-4 h-4 stroke-[2.5]" /> : <SlidersHorizontal className="w-4 h-4 stroke-[2.5]" />}
              <span className="text-[6px] font-black uppercase tracking-tight leading-none">Filter</span>
              {isFilterActive && !showFiltersPanel && (
                <div className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 bg-purple-400 rounded-full border-2 border-black animate-pulse" />
              )}
            </button>

            {/* Product Counter */}
            <div className="bg-black/65 backdrop-blur-2xl text-amber-200 text-[10px] font-black px-2.5 py-2.5 rounded-2xl border border-amber-400/30 shadow-xl tabular-nums flex-shrink-0">
              {Math.min(activeReelIdx + 1, finalFilteredProducts.length)}/{finalFilteredProducts.length}
            </div>
          </div>
        )}

        {/* ── Filter Bottom Sheet (slides up on tap, swipe-to-dismiss) ── */}
        {showFiltersPanel && (
          <div
            className="fixed bottom-0 left-0 right-0 z-[70] bg-zinc-950/95 backdrop-blur-2xl rounded-t-[2.5rem] border-t border-white/10 p-6 pb-14 shadow-2xl animate-in slide-in-from-bottom duration-300 max-h-[85vh] overflow-y-auto"
            onTouchStart={handleDragStart}
            onTouchMove={handleDragMove}
            onTouchEnd={handleDragEnd}
            style={{
              transform: `translateY(${dragY}px)`,
              transition: dragY === 0 ? 'transform 0.3s cubic-bezier(0.25, 1, 0.5, 1)' : 'none'
            }}
          >
            {/* Drag Handle Bar */}
            <div className="flex justify-center pb-5 cursor-grab active:cursor-grabbing">
              <div className="w-12 h-1.5 bg-white/20 rounded-full" />
            </div>

            {/* Search */}
            <div className="flex items-center gap-2.5 bg-white/10 rounded-2xl px-4 py-3 border border-white/10">
              <Search className="w-4 h-4 text-white/40 flex-shrink-0" />
              <input
                type="text"
                placeholder="Search products..."
                value={searchQuery}
                onChange={(e) => onSearchChange(e.target.value)}
                className="flex-grow bg-transparent text-white text-xs font-bold placeholder-white/30 outline-none"
                autoFocus
              />
              {searchQuery && (
                <button onClick={() => onSearchChange('')} className="text-white/40 active:scale-90">
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            {/* Categories */}
            <div className="space-y-2 mt-4">
              <span className="text-[9px] font-black uppercase tracking-widest text-white/40">Category</span>
              <div className="flex flex-wrap gap-2">
                {['All', ...categoriesList].map((cat) => {
                  const isSel = selectedCategory.toLowerCase() === cat.toLowerCase();
                  return (
                    <button
                      key={cat}
                      onClick={() => setSelectedCategory(cat)}
                      className={`px-3 py-1.5 rounded-full text-[10px] font-bold transition-all cursor-pointer ${isSel
                          ? 'bg-[#5d51e8] text-white'
                          : 'bg-white/10 text-white/70 hover:bg-white/15'
                        }`}
                    >
                      {cat}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Price range */}
            <div className="grid grid-cols-2 gap-4 mt-4">
              {/* Min Price Slider & Number Input */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-1 text-[9px] font-black uppercase tracking-widest">
                  <span className="text-white/40">Min Price</span>
                  <div className="flex items-center gap-1 bg-white/10 border border-white/15 rounded-lg px-2 py-0.5 focus-within:border-[#5d51e8]">
                    <span className="text-white/50 text-[10px]">₹</span>
                    <input
                      type="number"
                      min={absoluteMinPrice}
                      max={priceFilter}
                      value={minPriceFilter}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        if (!isNaN(val)) {
                          setMinPriceFilter(Math.min(Math.max(val, absoluteMinPrice), priceFilter));
                        }
                      }}
                      className="w-14 bg-transparent text-right text-[#a89aff] text-[10px] font-black outline-none"
                    />
                  </div>
                </div>
                <input
                  type="range"
                  min={absoluteMinPrice}
                  max={absoluteMaxPrice}
                  step={50}
                  value={minPriceFilter}
                  onChange={(e) => setMinPriceFilter(Math.min(Number(e.target.value), priceFilter))}
                  className="w-full accent-[#5d51e8] cursor-pointer"
                />
                <div className="flex justify-between text-[9px] font-bold text-white/20">
                  <span>₹{absoluteMinPrice.toLocaleString('en-IN')}</span>
                  <span>₹{absoluteMaxPrice.toLocaleString('en-IN')}</span>
                </div>
              </div>

              {/* Max Price Slider & Number Input */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-1 text-[9px] font-black uppercase tracking-widest">
                  <span className="text-white/40">Max Price</span>
                  <div className="flex items-center gap-1 bg-white/10 border border-white/15 rounded-lg px-2 py-0.5 focus-within:border-[#5d51e8]">
                    <span className="text-white/50 text-[10px]">₹</span>
                    <input
                      type="number"
                      min={minPriceFilter}
                      max={absoluteMaxPrice}
                      value={priceFilter}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        if (!isNaN(val)) {
                          setPriceFilter(Math.max(Math.min(val, absoluteMaxPrice), minPriceFilter));
                        }
                      }}
                      className="w-14 bg-transparent text-right text-[#a89aff] text-[10px] font-black outline-none"
                    />
                  </div>
                </div>
                <input
                  type="range"
                  min={absoluteMinPrice}
                  max={absoluteMaxPrice}
                  step={50}
                  value={priceFilter}
                  onChange={(e) => setPriceFilter(Math.max(Number(e.target.value), minPriceFilter))}
                  className="w-full accent-[#5d51e8] cursor-pointer"
                />
                <div className="flex justify-between text-[9px] font-bold text-white/20">
                  <span>₹{absoluteMinPrice.toLocaleString('en-IN')}</span>
                  <span>₹{absoluteMaxPrice.toLocaleString('en-IN')}</span>
                </div>
              </div>
            </div>

            {/* Actions row */}
            <div className="flex items-center gap-3 pt-3 mt-4">
              <button
                onClick={() => {
                  setSelectedCategory('All');
                  setPriceFilter(absoluteMaxPrice);
                  setMinPriceFilter(absoluteMinPrice);
                  onSearchChange('');
                }}
                className="flex-1 py-3 rounded-xl bg-white/10 text-white/60 text-xs font-black flex items-center justify-center gap-1.5 active:scale-95 transition-transform cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reset</span>
              </button>
              <button
                onClick={() => setShowFiltersPanel(false)}
                className="flex-1 py-3 rounded-xl bg-[#5d51e8] text-white text-xs font-black flex items-center justify-center gap-1.5 active:scale-95 transition-transform shadow-lg shadow-[#5d51e8]/25 cursor-pointer"
              >
                <Check className="w-3.5 h-3.5" />
                <span>Apply</span>
              </button>
            </div>
          </div>
        )}

        {/* Backdrop overlay when filter is open */}
        {showFiltersPanel && (
          <div
            className="fixed inset-0 z-[65] bg-black/60 backdrop-blur-sm"
            onClick={() => setShowFiltersPanel(false)}
          />
        )}

        {/* Full-Screen Snap Scroll Container OR Premium Empty State */}
        {finalFilteredProducts.length === 0 ? (
          <div className="fixed inset-0 pt-28 pb-16 px-6 flex flex-col items-center justify-center bg-gradient-to-b from-zinc-950 via-black to-zinc-950 text-center z-30 overflow-y-auto">
            {/* Glowing Icon Badge */}
            <div className="relative mb-5">
              <div className="absolute inset-0 bg-cyan-500/20 rounded-full blur-2xl animate-pulse" />
              <div className="relative w-20 h-20 rounded-3xl bg-gradient-to-br from-zinc-900 to-black border border-cyan-500/30 flex items-center justify-center shadow-2xl shadow-cyan-500/10">
                <PackageX className="w-10 h-10 text-cyan-400" />
              </div>
            </div>

            {/* Title & Description */}
            <h3 className="text-lg font-black text-white tracking-tight mb-2">
              {singleProductMode
                ? 'Shared Product Unavailable'
                : (lang === 'en' ? 'No Matching Products Found' : 'कोई उत्पाद नहीं मिला')}
            </h3>
            <p className="text-xs font-extrabold text-white/50 leading-relaxed max-w-xs mb-6">
              {singleProductMode ? (
                <>This product link may be out of stock, removed, or invalid. Sign in with Gmail to explore our live catalog.</>
              ) : searchQuery ? (
                <>We couldn't find anything matching <span className="text-cyan-300 font-extrabold">"{searchQuery}"</span>. Try checking for typos or searching by saree code, design name, or category.</>
              ) : (
                <>No products match your current filters. Try resetting category or price range.</>
              )}
            </p>

            {singleProductMode && (
              <button
                type="button"
                onClick={handleGoogleGateLogin}
                disabled={googleGateLoading}
                className="mb-6 px-6 py-3 rounded-full bg-white text-slate-900 font-black text-xs shadow-lg flex items-center gap-2 active:scale-95 transition-all cursor-pointer disabled:opacity-60"
              >
                {googleGateLoading ? <Loader2 className="w-4 h-4 animate-spin text-[#5d51e8]" /> : <LogIn className="w-4 h-4 text-[#5d51e8]" />}
                <span>Continue with Gmail</span>
              </button>
            )}

            {/* Action Buttons */}
            <div className="flex flex-wrap items-center justify-center gap-3 mb-8">
              {searchQuery && (
                <button
                  onClick={() => onSearchChange('')}
                  className="px-5 py-2.5 rounded-full bg-gradient-to-r from-cyan-500 to-blue-600 text-white text-xs font-extrabold flex items-center gap-2 shadow-lg shadow-cyan-500/25 active:scale-95 transition-all cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>Clear Search Query</span>
                </button>
              )}

              {isFilterActive && (
                <button
                  onClick={() => {
                    setSelectedCategory('All');
                    setPriceFilter(absoluteMaxPrice);
                    setMinPriceFilter(absoluteMinPrice);
                    onSearchChange('');
                  }}
                  className="px-5 py-2.5 rounded-full bg-white/10 hover:bg-white/15 border border-white/15 text-white text-xs font-extrabold flex items-center gap-2 active:scale-95 transition-all cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Reset All Filters</span>
                </button>
              )}
            </div>

            {/* Popular Suggestions */}
            {categoriesList && categoriesList.length > 0 && (
              <div className="w-full max-w-xs space-y-2.5 border-t border-white/10 pt-5">
                <span className="text-[10px] font-black uppercase tracking-widest text-white/40 block">
                  Popular Categories
                </span>
                <div className="flex flex-wrap justify-center gap-2">
                  {categoriesList.slice(0, 6).map((cat) => (
                    <button
                      key={cat}
                      onClick={() => {
                        setSelectedCategory(cat);
                        onSearchChange('');
                      }}
                      className="px-3.5 py-1.5 rounded-full bg-white/5 border border-white/10 hover:border-cyan-500/40 text-cyan-200/90 text-[11px] font-bold active:scale-95 transition-all cursor-pointer"
                    >
                      {cat}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        ) : (
          <div
            ref={reelsContainerRef}
            onScroll={handleReelScroll}
            className="fixed inset-0 overflow-y-auto z-30"
            style={{
              scrollSnapType: 'y mandatory',
              WebkitOverflowScrolling: 'touch',
            }}
          >
            {finalFilteredProducts.map((product, idx) => {
              // Mobile Viewport Virtualization: Only mount full card DOM for active slide & immediate neighbors
              const isNearViewport = Math.abs(idx - activeReelIdx) <= 2;
              if (!isNearViewport) {
                return (
                  <div
                    key={product.id}
                    className="w-full flex-shrink-0"
                    style={{
                      height: '100dvh',
                      scrollSnapAlign: 'start',
                      scrollSnapStop: 'always',
                    }}
                  />
                );
              }

              return (
                <ReelProductCard
                  key={product.id}
                  product={product}
                  idx={idx}
                  totalProducts={finalFilteredProducts.length}
                  selectedIds={selectedIds}
                  onToggleProduct={onToggleProduct}
                  getProductIcon={getProductIcon}
                  lang={lang}
                  showFiltersPanel={showFiltersPanel}
                  setShowFiltersPanel={setShowFiltersPanel}
                  showSearchInput={showSearchInput}
                  setShowSearchInput={setShowSearchInput}
                  searchQuery={searchQuery}
                  onSearchChange={onSearchChange}
                  isFilterActive={isFilterActive}
                  priceRangePct={priceRangePct}
                  activeReelIdx={activeReelIdx}
                  readOnly={readOnly}
                  onShareProduct={(p) => setShareModalProduct(p)}
                  showSwipeLoginHint={singleProductMode && idx === 0}
                />
              );
            })}

            {/* Slide 1 (Guest Single-Product Mode): Scroll-Up Gmail Login Gate */}
            {singleProductMode && (
              <div
                className="relative w-full flex-shrink-0 bg-gradient-to-b from-zinc-950 via-indigo-950/50 to-black flex flex-col items-center justify-center px-6 text-center"
                style={{
                  height: '100dvh',
                  scrollSnapAlign: 'start',
                  scrollSnapStop: 'always',
                }}
              >
                <div className="max-w-sm w-full bg-zinc-900/85 backdrop-blur-2xl border border-white/10 rounded-[2.2rem] p-7 shadow-2xl space-y-5">
                  <div className="mx-auto w-16 h-16 rounded-3xl bg-gradient-to-tr from-[#5d51e8] to-purple-600 text-white flex items-center justify-center shadow-lg shadow-[#5d51e8]/30">
                    <Lock className="w-8 h-8" />
                  </div>
                  <div className="space-y-2">
                    <h3 className="text-xl font-black text-white leading-tight">
                      Sign in with Gmail to Explore More
                    </h3>
                    <p className="text-xs font-semibold text-white/60 leading-relaxed">
                      Log in with your Google (Gmail) account to scroll through the full Balaji Textiles catalog and submit wholesale order requests.
                    </p>
                  </div>

                  {googleGateError && (
                    <p className="text-[11px] font-bold text-rose-400 bg-rose-950/40 border border-rose-800/50 rounded-xl px-3 py-2">
                      {googleGateError}
                    </p>
                  )}

                  <div className="space-y-2.5 pt-1">
                    <button
                      type="button"
                      onClick={handleGoogleGateLogin}
                      disabled={googleGateLoading}
                      className="w-full bg-white hover:bg-slate-100 text-slate-900 font-black text-sm py-3.5 px-5 rounded-full shadow-lg flex items-center justify-center gap-3 active:scale-[0.98] transition-all cursor-pointer disabled:opacity-60"
                    >
                      {googleGateLoading ? (
                        <Loader2 className="w-5 h-5 animate-spin text-[#5d51e8]" />
                      ) : (
                        <svg className="w-5 h-5 flex-shrink-0" viewBox="0 0 24 24">
                          <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" fill="#4285F4" />
                          <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853" />
                          <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z" fill="#FBBC05" />
                          <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z" fill="#EA4335" />
                        </svg>
                      )}
                      <span>Continue with Gmail</span>
                    </button>

                    {onRequireLogin && (
                      <button
                        type="button"
                        onClick={() => onRequireLogin('browse')}
                        className="w-full py-2.5 px-4 rounded-full bg-white/10 hover:bg-white/15 border border-white/15 text-white/85 text-xs font-extrabold transition-all active:scale-95 cursor-pointer"
                      >
                        Open Login Page
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => {
                        if (reelsContainerRef.current) {
                          reelsContainerRef.current.scrollTo({ top: 0, behavior: 'smooth' });
                        }
                      }}
                      className="w-full py-2 text-[11px] font-bold text-white/50 hover:text-white transition-colors cursor-pointer"
                    >
                      ↑ Back to Shared Product
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Floating Bottom Order Bar */}
        {selectedIds.size > 0 && !showFiltersPanel && (
          <div className="fixed bottom-0 left-0 right-0 p-3 bg-black/80 backdrop-blur-xl border-t border-white/10 z-50 animate-in slide-in-from-bottom duration-200">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <div className="bg-[#5d51e8] text-white p-2 rounded-xl flex-shrink-0">
                  <ShoppingCart className="w-4 h-4" />
                </div>
                <div className="truncate">
                  <h4 className="font-extrabold text-xs text-white leading-tight truncate">
                    {selectedIds.size} item{selectedIds.size > 1 ? 's' : ''} selected
                  </h4>
                </div>
              </div>
              <div className="flex items-center gap-2 flex-shrink-0">
                {onPreviewOrder && (
                  <button
                    type="button"
                    onClick={onPreviewOrder}
                    className="flex items-center gap-1.5 bg-white/10 hover:bg-white/20 border border-white/15 text-white font-extrabold text-xs py-2.5 px-3.5 rounded-full active:scale-95 transition-all cursor-pointer"
                    title="Preview selected order items"
                  >
                    <Eye className="w-3.5 h-3.5 text-indigo-300" />
                    <span>{lang === 'en' ? 'Preview' : 'पूर्वावलोकन'}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={onPlaceOrder}
                  disabled={submittingOrder}
                  className="flex items-center gap-1.5 bg-[#5d51e8] hover:bg-[#4b3fd3] disabled:bg-indigo-300 text-white font-black text-xs py-2.5 px-5 rounded-full shadow-lg shadow-[#5d51e8]/25 active:scale-95 transition-transform cursor-pointer"
                >
                  {submittingOrder ? (
                    <Loader2 className="w-4 h-4 animate-spin text-white" />
                  ) : (
                    <span>{t('submitOrderBtn')}</span>
                  )}
                </button>
              </div>
            </div>
          </div>
        )}
        {/* Share Cover Photo + Content Modal (Mobile) */}
        <ShareProductModal
          product={shareModalProduct}
          isOpen={Boolean(shareModalProduct)}
          onClose={() => setShareModalProduct(null)}
          priceRangePct={priceRangePct}
        />
      </>
    );
  }

  // ──────────────────────────────────────────────
  // DESKTOP GRID VIEW
  // ──────────────────────────────────────────────
  return (
    <>
      {/* Header Block: Single-Product Guest Banner OR Full Catalog Search & Filters */}
      {singleProductMode ? (
        <div className="bg-gradient-to-br from-[#5d51e8]/10 via-purple-500/5 to-transparent border border-[#5d51e8]/20 rounded-2xl sm:rounded-3xl p-5 sm:p-7 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-sm">
          <div className="text-left space-y-1">
            <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#5d51e8]/10 text-[#5d51e8] text-[10px] font-black uppercase tracking-wider">
              <Sparkles className="w-3 h-3" />
              <span>Shared Product View</span>
            </div>
            <h2 className="text-lg sm:text-2xl font-black tracking-tight text-slate-900 dark:text-white">
              Sign in with Gmail to Explore Full Catalog
            </h2>
            <p className="text-xs font-semibold text-slate-500 dark:text-zinc-400">
              {sharedProductNotFound
                ? 'This shared product could not be found. Sign in to browse all available Balaji Textiles designs.'
                : 'You are viewing a shared product link. Sign in with Gmail to scroll all designs and place orders.'}
            </p>
          </div>
          <div className="flex items-center gap-2.5 flex-shrink-0">
            <button
              type="button"
              onClick={handleGoogleGateLogin}
              disabled={googleGateLoading}
              className="inline-flex items-center gap-2.5 px-5 py-3 rounded-full bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-700 hover:border-[#5d51e8] text-slate-800 dark:text-white text-xs font-black shadow-md active:scale-95 transition-all cursor-pointer disabled:opacity-60"
            >
              {googleGateLoading ? (
                <Loader2 className="w-4 h-4 animate-spin text-[#5d51e8]" />
              ) : (
                <svg className="w-4 h-4 flex-shrink-0" viewBox="0 0 24 24">
                  <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" fill="#4285F4" />
                  <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853" />
                  <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z" fill="#FBBC05" />
                  <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z" fill="#EA4335" />
                </svg>
              )}
              <span>Continue with Gmail</span>
            </button>
          </div>
        </div>
      ) : (
      <div className="bg-gradient-to-br from-[#5d51e8]/10 via-[#5d51e8]/5 to-transparent border border-[#5d51e8]/15 rounded-2xl sm:rounded-3xl p-4 sm:p-8 space-y-5 sm:space-y-6 shadow-sm">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="text-left space-y-1 sm:space-y-1.5">
            <h2 className="text-xl sm:text-3xl font-black tracking-tight text-slate-905 dark:text-white leading-none">
              {lang === 'en' ? 'Welcome Back,' : 'स्वागत है,'} {profileName || (lang === 'en' ? 'Valued Partner' : 'साझेदार')} 👋
            </h2>
            <p className="text-xs sm:text-sm font-extrabold text-slate-400 dark:text-zinc-500">
              {lang === 'en' ? 'Explore and add products to your active order request below.' : 'नीचे अपनी सक्रिय ऑर्डर सूची में उत्पाद जोड़ें।'}
            </p>
          </div>
        </div>

        {/* Search & Filter Inline Wrapper */}
        <div className="flex items-center gap-2">
          <div className="relative flex-grow">
            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 dark:text-zinc-500" />
            <input
              type="text"
              placeholder={t('searchPlaceholder')}
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              className="w-full pl-10 pr-4 py-3 bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-2xl text-xs font-bold text-slate-800 dark:text-slate-100 placeholder-slate-400 dark:placeholder-zinc-600 outline-none focus:border-[#5d51e8] shadow-sm transition-all"
            />
            {searchQuery && (
              <button
                onClick={() => onSearchChange('')}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-655"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={() => setShowFiltersPanel(!showFiltersPanel)}
            className={`p-3 border rounded-2xl flex items-center justify-center gap-2 text-xs font-black shadow-sm transition-all cursor-pointer ${showFiltersPanel
              ? 'bg-[#5d51e8] text-white border-[#5d51e8] shadow-[#5d51e8]/20'
              : 'bg-white hover:bg-slate-50 dark:bg-zinc-900 dark:hover:bg-zinc-805 text-slate-600 dark:text-zinc-300 border-slate-200 dark:border-zinc-800'
              }`}
            title="Toggle filter controls"
          >
            <SlidersHorizontal className="w-4 h-4" />
            <span className="hidden sm:inline">
              {showFiltersPanel ? (lang === 'en' ? 'Close Filters' : 'फ़िल्टर बंद करें') : (lang === 'en' ? 'Filters' : 'फ़िल्टर')}
            </span>
          </button>
        </div>

        {showFiltersPanel && (
          <div className="pt-4 border-t border-slate-100 dark:border-zinc-800/80 grid grid-cols-1 sm:grid-cols-3 gap-4 text-left animate-in slide-in-from-top duration-200">
            {/* Min Price */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs font-black text-slate-500 uppercase tracking-wider gap-2">
                <span>{lang === 'en' ? 'Min Price' : 'न्यूनतम मूल्य'}</span>
                <div className="flex items-center gap-1 bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-700 rounded-lg px-2 py-0.5 focus-within:border-[#5d51e8]">
                  <span className="text-slate-400 text-xs">₹</span>
                  <input
                    type="number"
                    min={absoluteMinPrice}
                    max={priceFilter}
                    value={minPriceFilter}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      if (!isNaN(val)) {
                        setMinPriceFilter(Math.min(Math.max(val, absoluteMinPrice), priceFilter));
                      }
                    }}
                    className="w-16 bg-transparent text-right text-[#5d51e8] dark:text-indigo-400 font-extrabold text-xs outline-none"
                  />
                </div>
              </div>
              <input
                type="range"
                min={absoluteMinPrice}
                max={absoluteMaxPrice}
                step={50}
                value={minPriceFilter}
                onChange={(e) => setMinPriceFilter(Math.min(Number(e.target.value), priceFilter))}
                className="w-full accent-[#5d51e8] cursor-pointer"
              />
              <div className="flex justify-between text-[10px] font-bold text-slate-350 dark:text-zinc-600">
                <span>₹{absoluteMinPrice.toLocaleString('en-IN')}</span>
                <span>₹{absoluteMaxPrice.toLocaleString('en-IN')}</span>
              </div>
            </div>

            {/* Max Price */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs font-black text-slate-500 uppercase tracking-wider gap-2">
                <span>{lang === 'en' ? 'Max Price' : 'अधिकतम मूल्य'}</span>
                <div className="flex items-center gap-1 bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-700 rounded-lg px-2 py-0.5 focus-within:border-[#5d51e8]">
                  <span className="text-slate-400 text-xs">₹</span>
                  <input
                    type="number"
                    min={minPriceFilter}
                    max={absoluteMaxPrice}
                    value={priceFilter}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      if (!isNaN(val)) {
                        setPriceFilter(Math.max(Math.min(val, absoluteMaxPrice), minPriceFilter));
                      }
                    }}
                    className="w-16 bg-transparent text-right text-[#5d51e8] dark:text-indigo-400 font-extrabold text-xs outline-none"
                  />
                </div>
              </div>
              <input
                type="range"
                min={absoluteMinPrice}
                max={absoluteMaxPrice}
                step={50}
                value={priceFilter}
                onChange={(e) => setPriceFilter(Math.max(Number(e.target.value), minPriceFilter))}
                className="w-full accent-[#5d51e8] cursor-pointer"
              />
              <div className="flex justify-between text-[10px] font-bold text-slate-350 dark:text-zinc-600">
                <span>₹{absoluteMinPrice.toLocaleString('en-IN')}</span>
                <span>₹{absoluteMaxPrice.toLocaleString('en-IN')}</span>
              </div>
            </div>

            <div className="flex items-end">
              <button
                type="button"
                onClick={() => {
                  setSelectedCategory('All');
                  setPriceFilter(absoluteMaxPrice);
                  setMinPriceFilter(absoluteMinPrice);
                }}
                className="w-full sm:w-auto px-4 py-2.5 bg-slate-100 hover:bg-slate-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-slate-700 dark:text-slate-300 rounded-xl text-xs font-black flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>{lang === 'en' ? 'Reset Filters' : 'फ़िल्टर रीसेट करें'}</span>
              </button>
            </div>
          </div>
        )}

        <div className="pt-1.5">
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-none -mx-4 px-4">
            {['All', ...categoriesList].map((cat) => {
              const isActive = selectedCategory.toLowerCase() === cat.toLowerCase();
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setSelectedCategory(cat)}
                  className={`flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-black whitespace-nowrap transition-all cursor-pointer border ${isActive
                    ? 'bg-[#5d51e8] text-white border-[#5d51e8] shadow-md shadow-[#5d51e8]/20'
                    : 'bg-white hover:bg-slate-50 border-slate-200 text-slate-600 dark:bg-zinc-900 dark:hover:bg-zinc-800 dark:border-zinc-800 dark:text-zinc-300'
                    }`}
                >
                  {cat !== 'All' && getProductIcon(cat, "w-3.5 h-3.5")}
                  <span>{cat === 'All' ? (lang === 'en' ? 'All Catalog' : 'सभी उत्पाद') : cat}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>
      )}

      {loading ? (
        <Loader variant="skeleton-grid" />
      ) : paginatedProducts.length === 0 ? (
        <div className="py-20 text-center border-2 border-dashed border-slate-200 dark:border-zinc-800 rounded-3xl">
          <p className="text-sm font-bold text-slate-400 dark:text-zinc-550">
            No products match selected filters or search.
          </p>
        </div>
      ) : (
        <div className="space-y-8">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
            {paginatedProducts.map((product) => {
              const selectedCount = Array.from(selectedIds).filter(key => key.startsWith((product.id || '') + '|')).length;
              const isSelected = selectedCount > 0;
              const name = product.nameEn;
              const desc = product.descEn;
              const firstImageUrl = product.images && product.images.length > 0
                ? product.images[0].url
                : product.imageUrl;

              return (
                <div
                  key={product.id}
                  onClick={() => handleCardClick(product)}
                  className={`group relative bg-white dark:bg-zinc-900 rounded-[2rem] border-2 shadow-sm transition-all duration-300 hover:shadow-xl hover:-translate-y-1 overflow-hidden cursor-pointer text-left ${isSelected
                    ? 'border-[#5d51e8] ring-4 ring-[#5d51e8]/10'
                    : 'border-slate-100 dark:border-zinc-850 hover:border-slate-300 dark:hover:border-zinc-700'
                    }`}
                >
                  <div className="h-48 bg-slate-100 dark:bg-zinc-850 relative overflow-hidden flex items-center justify-center">
                    <ProductPreview
                      imageUrl={firstImageUrl}
                      name={name}
                      category={product.category}
                      className="w-full h-full rounded-none border-none shadow-none"
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-black/45 via-transparent to-transparent opacity-80" />
                    <button
                      type="button"
                      onClick={(e) => handleShareProduct(product, e)}
                      className="absolute top-4 left-4 w-7 h-7 rounded-full text-white backdrop-blur-md flex items-center justify-center transition-all z-20 cursor-pointer shadow-md bg-black/40 hover:bg-black/60"
                      title="Share product to WhatsApp"
                    >
                      <Share2 className="w-3.5 h-3.5" />
                    </button>
                    {!readOnly && (
                      <div className={`absolute top-4 right-4 w-7 h-7 rounded-full flex items-center justify-center border-2 transition-all z-10 ${isSelected
                        ? 'bg-[#5d51e8] text-white border-[#5d51e8] scale-110 shadow-lg'
                        : 'bg-black/30 border-white/60 text-transparent group-hover:border-white'
                        }`}>
                        <Check className="w-4 h-4 stroke-[4]" />
                      </div>
                    )}
                    <div className="absolute bottom-4 left-4 bg-white/20 backdrop-blur-md border border-white/30 text-white rounded-xl px-3 py-1 flex items-center gap-1.5 z-10">
                      {getProductIcon(product.category, "w-3.5 h-3.5")}
                      <span className="text-[10px] font-black uppercase tracking-wider">
                        {product.category}
                      </span>
                    </div>
                  </div>

                  <div className="p-6 space-y-4">
                    <div className="space-y-1 text-left">
                      {product.brand && (
                        <div className="flex items-center gap-1.5 flex-wrap mb-1">
                          <span className="inline-flex items-center px-2.5 py-1 rounded-lg bg-amber-500/20 text-amber-700 dark:text-amber-300 border-2 border-amber-500/40 text-xs font-black uppercase tracking-wide shadow-sm">
                            Brand: {product.brand}
                          </span>
                        </div>
                      )}
                      <h3 className="font-extrabold text-base text-slate-900 dark:text-white leading-snug group-hover:text-[#5d51e8] transition-colors line-clamp-1">
                        {name}
                      </h3>
                      <p className="text-xs text-slate-400 dark:text-zinc-550 font-bold line-clamp-2 leading-relaxed">
                        {desc}
                      </p>
                    </div>

                    <div className="pt-4 border-t border-slate-100 dark:border-zinc-800 flex items-center justify-between">
                      <div className="text-left">
                        <span className="text-[10px] uppercase font-black tracking-wider text-slate-400">
                          {t('priceLabel')}
                        </span>
                        <div className="flex items-baseline gap-1">
                          <span className="text-xs sm:text-sm font-black text-slate-955 dark:text-white">
                            {getPriceRange(product.price, (product.priceRangePct !== undefined && product.priceRangePct !== null) ? product.priceRangePct : priceRangePct, (product as any).minPrice, (product as any).maxPrice)}
                          </span>
                          <span className="text-[10px] font-extrabold text-slate-400">
                            / {product.unit}
                          </span>
                        </div>
                      </div>
                      {readOnly ? (
                        onFlagStock ? (
                          product.inStock === false ? (
                            <span className="text-[10px] font-black uppercase tracking-wider bg-rose-50 text-rose-600 dark:bg-rose-950/20 dark:text-rose-400 px-3 py-1.5 rounded-xl border border-rose-100 dark:border-rose-900/30">
                              Out of Stock
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onFlagStock(product);
                              }}
                              disabled={flaggingProductId === product.id}
                              className="text-[10px] font-black uppercase tracking-wider px-3 py-1.5 bg-amber-500 hover:bg-amber-600 disabled:opacity-50 text-white rounded-xl active:scale-95 transition-all cursor-pointer flex items-center gap-1"
                            >
                              {flaggingProductId === product.id ? 'Flagging...' : 'Flag Out Stock'}
                            </button>
                          )
                        ) : (
                          product.inStock === false && (
                            <span className="text-[10px] font-black uppercase tracking-wider bg-rose-50 text-rose-600 dark:bg-rose-950/20 dark:text-rose-400 px-3 py-1.5 rounded-xl border border-rose-100 dark:border-rose-900/30">
                              Out of Stock
                            </span>
                          )
                        )
                      ) : (
                        <span className={`text-[10px] font-black uppercase tracking-wider px-3.5 py-1.5 rounded-full transition-all ${isSelected
                          ? 'bg-[#5d51e8] text-white shadow-md shadow-[#5d51e8]/20'
                          : 'bg-slate-100 dark:bg-zinc-800 text-slate-655 dark:text-zinc-300 group-hover:bg-[#5d51e8]/10 group-hover:text-[#5d51e8]'
                          }`}>
                          {isSelected ? (lang === 'en' ? `Selected (${selectedCount})` : `चयनित (${selectedCount})`) : (lang === 'en' ? 'Add' : 'जोड़ें')}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {visibleCount < filteredProducts.length && (
            <div ref={sentinelRef} className="py-8 flex justify-center w-full">
              <Loader variant="inline" text={lang === 'en' ? 'Loading more products...' : 'अधिक उत्पाद लोड हो रहे हैं...'} />
            </div>
          )}
        </div>
      )}

      <ProductDetailSheet
        isOpen={isDetailOpen}
        onClose={() => setIsDetailOpen(false)}
        product={detailProduct}
        selectedIds={selectedIds}
        selectedVariantName={undefined}
        onToggleSelect={(variantName, imageUrl) => {
          if (detailProduct && detailProduct.id) {
            onToggleProduct(detailProduct.id, variantName, imageUrl);
          }
        }}
        lang={lang}
        priceRangePct={priceRangePct}
        readOnly={readOnly}
      />

      {selectedIds.size > 0 && !readOnly && !showFiltersPanel && (
        <div className="fixed bottom-0 left-0 right-0 p-4 bg-white/95 dark:bg-zinc-900/95 backdrop-blur-lg border-t border-slate-200 dark:border-zinc-800 shadow-2xl z-40 transition-transform duration-300 animate-in slide-in-from-bottom duration-300">
          <div className="max-w-5xl mx-auto flex flex-col md:flex-row md:items-center md:justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="bg-[#5d51e8] text-white p-2.5 rounded-2xl">
                <ShoppingCart className="w-5 h-5 animate-bounce" />
              </div>
              <div>
                <h4 className="font-extrabold text-sm text-slate-900 dark:text-white leading-tight">
                  {t('selectedItems').replace('{count}', selectedIds.size.toString())}
                </h4>
                <p className="text-[11px] font-bold text-slate-400 dark:text-zinc-500">
                  {lang === 'en' ? 'Click Order or Preview before sending request' : 'चयनित वस्तुओं को मंगाने के लिए नीचे आर्डर या पूर्वावलोकन पर क्लिक करें'}
                </p>
              </div>
            </div>
            <div className="w-full md:w-auto flex items-center justify-end gap-3">
              {onPreviewOrder && (
                <button
                  type="button"
                  onClick={onPreviewOrder}
                  className="flex-1 md:flex-initial flex items-center justify-center gap-2 bg-slate-100 dark:bg-zinc-800 hover:bg-slate-200 dark:hover:bg-zinc-700 text-slate-800 dark:text-white font-extrabold text-sm py-3.5 px-6 rounded-full border border-slate-200 dark:border-zinc-700 transition-all cursor-pointer active:scale-95"
                >
                  <Eye className="w-4 h-4 text-[#5d51e8]" />
                  <span>{lang === 'en' ? 'Preview Order' : 'ऑर्डर पूर्वावलोकन'}</span>
                </button>
              )}
              <button
                type="button"
                onClick={onPlaceOrder}
                disabled={submittingOrder}
                className="flex-1 md:flex-initial flex items-center justify-center gap-2 bg-[#5d51e8] hover:bg-[#4b3fd3] disabled:bg-indigo-300 text-white font-black text-sm py-3.5 px-8 rounded-full shadow-lg shadow-[#5d51e8]/25 active:scale-95 transition-transform cursor-pointer"
              >
                {submittingOrder ? (
                  <Loader2 className="w-4 h-4 animate-spin text-white" />
                ) : (
                  <span>{t('submitOrderBtn')}</span>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Share Cover Photo + Content Modal (Desktop) */}
      <ShareProductModal
        product={shareModalProduct}
        isOpen={Boolean(shareModalProduct)}
        onClose={() => setShareModalProduct(null)}
        priceRangePct={priceRangePct}
      />
    </>
  );
}
