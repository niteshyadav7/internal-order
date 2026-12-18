'use client';

import React, { useState, useEffect, useMemo } from 'react';
import {
  X,
  Check,
  Copy,
  Share2,
  Image as ImageIcon,
  Download,
  Loader2,
  MessageCircle,
  RotateCcw,
} from 'lucide-react';
import {
  ShareableProduct,
  getProductCoverImageUrl,
  buildProductShareMessage,
  fetchProductCoverFile,
  fetchProductCoverBlob,
  copyProductCoverImageToClipboard,
} from '../../lib/shareProduct';

interface ShareProductModalProps {
  product: ShareableProduct | null;
  isOpen: boolean;
  onClose: () => void;
  priceRangePct?: number;
}

export default function ShareProductModal({
  product,
  isOpen,
  onClose,
  priceRangePct = 0,
}: ShareProductModalProps) {
  if (!isOpen || !product) return null;

  return (
    <ShareProductModalContent
      key={product.id || product.nameEn}
      product={product}
      onClose={onClose}
      priceRangePct={priceRangePct}
    />
  );
}

function ShareProductModalContent({
  product,
  onClose,
  priceRangePct = 0,
}: {
  product: ShareableProduct;
  onClose: () => void;
  priceRangePct: number;
}) {
  const [includePrice, setIncludePrice] = useState(true);
  const [customMessage, setCustomMessage] = useState<string | null>(null);
  const [copiedText, setCopiedText] = useState(false);
  const [copiedImage, setCopiedImage] = useState(false);
  const [sharingNative, setSharingNative] = useState(false);
  const [copyingImage, setCopyingImage] = useState(false);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  const coverUrl = useMemo(() => getProductCoverImageUrl(product), [product]);

  const generatedMessage = useMemo(
    () =>
      buildProductShareMessage(product, {
        includePrice,
        priceRangePct,
      }),
    [product, includePrice, priceRangePct]
  );

  const message = customMessage !== null ? customMessage : generatedMessage;
  const isCustomEdited = customMessage !== null;

  // Close on Escape
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  const showNotice = (msg: string) => {
    setStatusNotice(msg);
    setTimeout(() => setStatusNotice(null), 2800);
  };

  const handleCopyMessage = async () => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(message);
      } else {
        const ta = document.createElement('textarea');
        ta.value = message;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      setCopiedText(true);
      showNotice('Content & link copied! Paste directly into WhatsApp group.');
      setTimeout(() => setCopiedText(false), 2500);
    } catch {
      showNotice('Could not copy text. Please select and copy manually.');
    }
  };

  const handleDownloadCover = async () => {
    if (!product.id) return;
    const blob = await fetchProductCoverBlob(product.id, product.tempShareToken, coverUrl);
    if (!blob) {
      showNotice('Cover photo could not be downloaded.');
      return;
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const safeName = (product.nameEn || 'product')
      .replace(/[^a-zA-Z0-9_-]+/g, '_')
      .slice(0, 40);
    a.href = url;
    a.download = `${safeName}_cover.jpg`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showNotice('Cover photo downloaded.');
  };

  const handleCopyCoverImage = async () => {
    if (!product.id) return;
    setCopyingImage(true);
    try {
      const ok = await copyProductCoverImageToClipboard(product.id, product.tempShareToken, coverUrl);
      if (ok) {
        setCopiedImage(true);
        showNotice('Cover photo copied! Paste (Ctrl+V) in WhatsApp, then paste caption.');
        setTimeout(() => setCopiedImage(false), 2500);
      } else {
        await handleDownloadCover();
      }
    } finally {
      setCopyingImage(false);
    }
  };

  const handleShareWhatsApp = async () => {
    setSharingNative(true);
    try {
      // On mobile browsers supporting Web Share Level 2, share the actual Cover Photo file + caption + link together
      if (
        typeof navigator !== 'undefined' &&
        typeof navigator.share === 'function' &&
        product.id
      ) {
        const coverFile = await fetchProductCoverFile(product);
        if (
          coverFile &&
          typeof navigator.canShare === 'function' &&
          navigator.canShare({ files: [coverFile] })
        ) {
          try {
            await navigator.share({
              files: [coverFile],
              title: `${product.nameEn} - Balaji Textiles`,
              text: message,
            });
            return;
          } catch (err: unknown) {
            if (err instanceof Error && err.name === 'AbortError') return;
            // Fall through to text share / WhatsApp URL
          }
        }
      }

      // Desktop / fallback: open WhatsApp with the full formatted content + product link
      // (WhatsApp automatically fetches our server-side Cover Photo OG image preview)
      const waUrl = `https://api.whatsapp.com/send?text=${encodeURIComponent(message)}`;
      window.open(waUrl, '_blank', 'noopener,noreferrer');
    } finally {
      setSharingNative(false);
    }
  };

  const isWebCover =
    coverUrl.startsWith('http://') ||
    coverUrl.startsWith('https://') ||
    coverUrl.startsWith('data:image/');

  return (
    <div
      onClick={(e) => {
        e.stopPropagation();
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[95] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/70 backdrop-blur-md animate-in fade-in duration-200"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg bg-white dark:bg-zinc-900 border border-slate-200/80 dark:border-zinc-800 rounded-t-[2rem] sm:rounded-[2rem] shadow-2xl overflow-hidden flex flex-col max-h-[92dvh] animate-in slide-in-from-bottom sm:zoom-in-95 duration-200"
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-100 dark:border-zinc-800 flex items-center justify-between gap-3 flex-shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-2xl bg-[#25D366]/15 text-[#1fa855] dark:text-[#25D366] flex items-center justify-center flex-shrink-0">
              <Share2 className="w-4 h-4" />
            </div>
            <div className="text-left min-w-0">
              <h3 className="text-sm font-black text-slate-900 dark:text-white truncate">
                Share Product to WhatsApp
              </h3>
              <p className="text-[11px] font-semibold text-slate-500 dark:text-zinc-400 truncate">
                Cover photo + ready-to-paste content &amp; link
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-slate-100 dark:bg-zinc-800 hover:bg-slate-200 dark:hover:bg-zinc-700 text-slate-500 dark:text-zinc-300 flex items-center justify-center transition-colors cursor-pointer flex-shrink-0"
            title="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="p-4 sm:p-5 overflow-y-auto space-y-4">
          {/* WhatsApp Bubble Preview */}
          <div className="rounded-2xl bg-[#efeae2] dark:bg-zinc-950 p-3 border border-slate-200/70 dark:border-zinc-800">
            <div className="bg-[#d9fdd3] dark:bg-emerald-950/60 rounded-2xl rounded-tr-sm p-2 shadow-sm max-w-[340px] mx-auto space-y-2 border border-emerald-200/60 dark:border-emerald-900/50">
              {/* Cover Photo */}
              <div className="relative w-full aspect-[4/3] rounded-xl overflow-hidden bg-slate-900/10 dark:bg-black/40 flex items-center justify-center">
                {isWebCover ? (
                  <img
                    src={coverUrl}
                    alt={product.nameEn}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="flex flex-col items-center gap-1 text-slate-400">
                    <ImageIcon className="w-8 h-8" />
                    <span className="text-[10px] font-bold">No Cover Photo</span>
                  </div>
                )}
                <span className="absolute top-2 left-2 px-2 py-0.5 rounded-md bg-black/65 backdrop-blur-sm text-white text-[9px] font-black uppercase tracking-wider">
                  ⭐ Cover Photo
                </span>
              </div>

              {/* Caption Preview */}
              <div className="px-1.5 pb-1 text-left">
                <p className="text-[11px] sm:text-xs font-medium text-slate-800 dark:text-emerald-50 whitespace-pre-wrap break-words leading-relaxed">
                  {message}
                </p>
              </div>
            </div>
          </div>

          {/* Options Row */}
          <div className="flex items-center justify-between gap-2 px-1">
            <label className="inline-flex items-center gap-2 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={includePrice}
                onChange={(e) => {
                  setIncludePrice(e.target.checked);
                  setCustomMessage(null);
                }}
                className="w-4 h-4 rounded accent-[#5d51e8] cursor-pointer"
              />
              <span className="text-xs font-bold text-slate-700 dark:text-zinc-200">
                Include Price in Message
              </span>
            </label>

            {isCustomEdited && (
              <button
                type="button"
                onClick={() => {
                  setCustomMessage(null);
                }}
                className="inline-flex items-center gap-1 text-[11px] font-extrabold text-[#5d51e8] hover:underline cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Reset Text</span>
              </button>
            )}
          </div>

          {/* Editable Content Box */}
          <div className="space-y-1 text-left">
            <label className="text-[10px] font-black uppercase tracking-wider text-slate-400">
              Edit Message Content (Optional)
            </label>
            <textarea
              rows={5}
              value={message}
              onChange={(e) => {
                setCustomMessage(e.target.value);
              }}
              className="w-full rounded-2xl bg-slate-50 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 focus:border-[#5d51e8] focus:ring-1 focus:ring-[#5d51e8] p-3 text-xs font-semibold text-slate-800 dark:text-zinc-100 outline-none resize-none leading-relaxed"
            />
          </div>

          {statusNotice && (
            <div className="px-3.5 py-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900/50 text-emerald-700 dark:text-emerald-300 text-xs font-bold flex items-center gap-2">
              <Check className="w-4 h-4 flex-shrink-0" />
              <span>{statusNotice}</span>
            </div>
          )}
        </div>

        {/* Action Footer */}
        <div className="p-4 sm:p-5 border-t border-slate-100 dark:border-zinc-800 bg-slate-50/70 dark:bg-zinc-900/80 space-y-2.5 flex-shrink-0">
          {/* Primary: Share Image + Content to WhatsApp */}
          <button
            type="button"
            onClick={handleShareWhatsApp}
            disabled={sharingNative}
            className="w-full py-3.5 px-5 rounded-2xl bg-[#25D366] hover:bg-[#1fbd5b] disabled:opacity-60 text-white text-xs sm:text-sm font-black flex items-center justify-center gap-2 shadow-lg shadow-[#25D366]/25 transition-all active:scale-[0.98] cursor-pointer"
          >
            {sharingNative ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <MessageCircle className="w-4 h-4 fill-current" />
            )}
            <span>Share Cover Photo &amp; Message on WhatsApp</span>
          </button>

          {/* Secondary Row: Copy Content+Link | Copy Cover Photo | Download */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleCopyMessage}
              className={`flex-1 py-2.5 px-3.5 rounded-xl text-xs font-black flex items-center justify-center gap-1.5 border transition-all active:scale-[0.98] cursor-pointer ${
                copiedText
                  ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300'
                  : 'bg-white dark:bg-zinc-800 border-slate-200 dark:border-zinc-700 text-slate-800 dark:text-zinc-100 hover:border-[#5d51e8]'
              }`}
            >
              {copiedText ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedText ? 'Copied!' : 'Copy Content & Link'}</span>
            </button>

            {isWebCover && product.id && (
              <>
                <button
                  type="button"
                  onClick={handleCopyCoverImage}
                  disabled={copyingImage}
                  className={`flex-1 py-2.5 px-3.5 rounded-xl text-xs font-black flex items-center justify-center gap-1.5 border transition-all active:scale-[0.98] cursor-pointer ${
                    copiedImage
                      ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300'
                      : 'bg-white dark:bg-zinc-800 border-slate-200 dark:border-zinc-700 text-slate-800 dark:text-zinc-100 hover:border-[#5d51e8]'
                  }`}
                >
                  {copyingImage ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : copiedImage ? (
                    <Check className="w-3.5 h-3.5" />
                  ) : (
                    <ImageIcon className="w-3.5 h-3.5" />
                  )}
                  <span>{copiedImage ? 'Photo Copied!' : 'Copy Cover Photo'}</span>
                </button>

                <button
                  type="button"
                  onClick={handleDownloadCover}
                  className="p-2.5 rounded-xl bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 text-slate-600 dark:text-zinc-300 hover:border-[#5d51e8] hover:text-[#5d51e8] transition-all active:scale-95 cursor-pointer flex-shrink-0"
                  title="Download Cover Photo"
                >
                  <Download className="w-4 h-4" />
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
