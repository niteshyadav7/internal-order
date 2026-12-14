'use client';

import React, { useState, useEffect, useMemo } from 'react';
import { MessageCircle, ShoppingBag, CheckCircle2 } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { getProfileFields, ProfileField } from '../../lib/db';
import { translations } from '../../lib/translations';
import { BALAJI_PHONE_E164, BALAJI_DISPLAY_PHONE } from '../../lib/constants';
import {
  loadPendingOrderFlow,
  clearPendingOrderFlow,
  clearCatalogCartStorage,
  buildOrderWhatsAppUrl,
  PendingOrderItemSnapshot,
} from '../../lib/pendingOrder';
import ConfirmModal from '../ui/ConfirmModal';

interface PendingApprovalViewProps {
  status: 'pending' | 'rejected';
  t: (key: keyof typeof translations['en']) => string;
}

export default function PendingApprovalView({
  status,
  t
}: PendingApprovalViewProps) {
  const { user, profileName, userProfile, logout } = useAuth();
  const helpPhoneNumber = BALAJI_PHONE_E164;
  const [showSignOutModal, setShowSignOutModal] = useState(false);
  const [pendingItems, setPendingItems] = useState<PendingOrderItemSnapshot[]>([]);
  const [profileFields, setProfileFields] = useState<ProfileField[]>([]);
  const [whatsAppSent, setWhatsAppSent] = useState(false);

  useEffect(() => {
    const pending = loadPendingOrderFlow();
    if (pending && pending.items.length > 0) {
      setPendingItems(pending.items);
    }

    let active = true;
    getProfileFields()
      .then((fields) => {
        if (active) setProfileFields(fields);
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, []);

  const customDetailsList = useMemo(() => {
    const details = userProfile?.customDetails || {};
    const list: Array<{ label: string; value: string }> = [];
    const usedKeys = new Set<string>();

    for (const field of profileFields) {
      const key = field.id || '';
      const val = key ? details[key] : '';
      if (val && val.trim()) {
        list.push({ label: field.labelEn || key, value: val.trim() });
        usedKeys.add(key);
      }
    }

    for (const [key, val] of Object.entries(details)) {
      if (!usedKeys.has(key) && typeof val === 'string' && val.trim()) {
        list.push({ label: key, value: val.trim() });
      }
    }

    return list;
  }, [userProfile, profileFields]);

  const firmName = useMemo(() => {
    if (userProfile?.customDetails) {
      const firstVal = Object.values(userProfile.customDetails).find(
        (v) => typeof v === 'string' && v.trim().length > 0
      );
      if (firstVal) return firstVal.trim();
    }
    return userProfile?.requestedFirmName || '';
  }, [userProfile]);

  const whatsAppUrl = useMemo(() => {
    return buildOrderWhatsAppUrl({
      items: pendingItems,
      customerName: profileName || userProfile?.name || user?.displayName || '',
      customerEmail: user?.email || '',
      firmName,
      customDetails: customDetailsList,
    });
  }, [pendingItems, profileName, userProfile, user, firmName, customDetailsList]);

  const handleOpenWhatsAppOrder = () => {
    setWhatsAppSent(true);
    clearPendingOrderFlow();
    clearCatalogCartStorage();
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

  const titleKey = status === 'rejected' ? 'rejectedTitle' : 'pendingTitle';
  const subKey = status === 'rejected' ? 'rejectedSub' : 'pendingSub';

  const headingText = t(titleKey);
  const subText = t(subKey).replace('{name}', profileName || user?.displayName || user?.email || 'User');

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-zinc-950 flex flex-col justify-center items-center px-4 py-12 animate-in fade-in duration-500">
      <div className="bg-white dark:bg-zinc-900 border border-slate-200/80 dark:border-zinc-800 rounded-[2.5rem] p-6 sm:p-10 shadow-2xl max-w-md w-full text-center space-y-6">

        {/* Pending Order WhatsApp Handoff Card (shown right after filling details!) */}
        {status === 'pending' && pendingItems.length > 0 && (
          <div className="bg-emerald-50/90 dark:bg-emerald-950/30 border-2 border-emerald-300/70 dark:border-emerald-800/70 rounded-3xl p-5 text-left space-y-4 shadow-md">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-2xl bg-[#25D366] text-white flex items-center justify-center flex-shrink-0 shadow-md shadow-[#25D366]/25">
                {whatsAppSent ? <CheckCircle2 className="w-5 h-5" /> : <ShoppingBag className="w-5 h-5" />}
              </div>
              <div className="min-w-0">
                <h3 className="text-sm font-black text-emerald-950 dark:text-emerald-100 leading-tight">
                  {whatsAppSent ? 'WhatsApp Opened! Send Your Inquiry' : 'Details Saved — Send Order on WhatsApp'}
                </h3>
                <p className="text-[11px] font-semibold text-emerald-800/80 dark:text-emerald-300/80 mt-0.5 leading-snug">
                  Tap below to send your details &amp; {pendingItems.length} selected item{pendingItems.length > 1 ? 's' : ''} directly to Balaji Textiles ({BALAJI_DISPLAY_PHONE}).
                </p>
              </div>
            </div>

            <div className="space-y-1.5 max-h-36 overflow-y-auto pr-1">
              {pendingItems.map((item) => (
                <div
                  key={item.cartKey}
                  className="bg-white/90 dark:bg-zinc-900/90 border border-emerald-200/60 dark:border-emerald-900/50 rounded-xl px-3 py-2 flex items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0">
                    <p className="font-extrabold text-slate-900 dark:text-white truncate">
                      {item.nameEn} {item.code ? `(${item.code})` : ''}
                    </p>
                    {(item.designNo || item.variantName) && (
                      <p className="text-[10px] font-bold text-slate-500 dark:text-zinc-400 truncate">
                        Design: {item.designNo || item.variantName}
                      </p>
                    )}
                  </div>
                </div>
              ))}
            </div>

            <a
              href={whatsAppUrl}
              target="_blank"
              rel="noopener noreferrer"
              onClick={handleOpenWhatsAppOrder}
              className="w-full bg-[#25D366] hover:bg-[#1fbd5b] text-white font-black text-sm py-3.5 px-5 rounded-full transition-all shadow-lg shadow-[#25D366]/30 active:scale-95 flex items-center justify-center gap-2 cursor-pointer"
            >
              <MessageCircle className="w-5 h-5 fill-current" />
              <span>Send Order on WhatsApp</span>
            </a>
          </div>
        )}

        {/* Animated Icon Banner */}
        {status === 'rejected' ? (
          <div className="bg-rose-100 dark:bg-rose-950/20 text-rose-600 dark:text-rose-400 p-4 rounded-full w-16 h-16 flex items-center justify-center mx-auto border border-rose-200 dark:border-rose-900/50">
            <svg className="w-8 h-8" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.5">
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
            </svg>
          </div>
        ) : (
          <div className="bg-amber-100 dark:bg-amber-950/20 text-amber-600 dark:text-amber-400 p-4 rounded-full w-16 h-16 flex items-center justify-center mx-auto border border-amber-200 dark:border-amber-900/50 animate-pulse">
            <svg className="w-8 h-8" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.5">
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
          </div>
        )}

        <div className="space-y-2">
          <h2 className="text-xl sm:text-2xl font-black text-slate-900 dark:text-white">
            {headingText}
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400 font-bold leading-relaxed">
            {subText}
          </p>
        </div>

        {/* User profile card */}
        <div className="bg-slate-50 dark:bg-zinc-800/40 p-4 rounded-2xl text-xs space-y-1 font-bold text-slate-500">
          <div>{t('contactText')}:</div>
          <div className="text-slate-900 dark:text-white font-extrabold">{user?.email}</div>
        </div>

        {/* Direct WhatsApp + Support Call CTAs */}
        <div className="space-y-2.5">
          {pendingItems.length === 0 && status === 'pending' && (
            <a
              href={whatsAppUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="w-full bg-[#25D366] hover:bg-[#1fbd5b] text-white font-extrabold text-sm py-3.5 px-6 rounded-full transition-all shadow-md shadow-[#25D366]/25 active:scale-95 flex items-center justify-center gap-2 cursor-pointer"
            >
              <MessageCircle className="w-5 h-5 fill-current" />
              <span>WhatsApp Balaji Textiles ({BALAJI_DISPLAY_PHONE})</span>
            </a>
          )}

          <a
            href={`tel:${helpPhoneNumber}`}
            className="w-full bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-sm py-3.5 px-6 rounded-full transition-all shadow-md active:scale-95 flex items-center justify-center gap-2 cursor-pointer"
          >
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.5">
              <path strokeLinecap="round" strokeLinejoin="round" d="M3 5a2 2 0 012-2h3.28a1 1 0 01.94.725l.548 2.2a1 1 0 01-.321.988l-1.305.98a10.582 10.582 0 004.872 4.872l.98-1.305a1 1 0 01.988-.321l2.2.548a1 1 0 01.725.94V19a2 2 0 01-2 2h-1C9.716 21 3 14.284 3 6V5z" />
            </svg>
            <span>{t('callAdminBtn')} ({BALAJI_DISPLAY_PHONE})</span>
          </a>
        </div>

        {/* Sign Out Trigger */}
        <button
          onClick={handleSignOutClick}
          className="w-full text-slate-400 hover:text-[#5d51e8] font-bold text-xs hover:underline cursor-pointer"
        >
          Sign Out / Switch Account
        </button>
      </div>

      {/* Confirm Sign Out Modal */}
      <ConfirmModal
        isOpen={showSignOutModal}
        onClose={() => setShowSignOutModal(false)}
        onConfirm={handleConfirmSignOut}
        title="Sign Out / लॉग आउट"
        message="Are you sure you want to sign out? / क्या आप वाकई लॉग आउट करना चाहते हैं?"
        confirmText="Sign Out / लॉग आउट"
        cancelText="Cancel / रद्द करें"
      />
    </div>
  );
}
