import React from 'react';
import { Check, MessageCircle } from 'lucide-react';
import { BALAJI_DISPLAY_PHONE } from '../../lib/constants';

interface OrderSuccessModalProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  message: string;
  okText: string;
  whatsAppUrl?: string | null;
}

export default function OrderSuccessModal({
  isOpen,
  onClose,
  title,
  message,
  okText,
  whatsAppUrl,
}: OrderSuccessModalProps) {
  React.useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div 
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 bg-black/50 dark:bg-black/70 flex items-center justify-center p-4 z-50 animate-in fade-in duration-200 cursor-pointer"
    >
      <div className="bg-white dark:bg-zinc-900 border border-slate-100 dark:border-zinc-800 max-w-md w-full rounded-[2.5rem] p-8 text-center space-y-6 shadow-2xl animate-in zoom-in-95 duration-300">
        <div className="mx-auto w-16 h-16 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-500 border border-emerald-200 dark:border-emerald-900/50 rounded-full flex items-center justify-center shadow-inner">
          <Check className="w-8 h-8 stroke-[4]" />
        </div>
        
        <div className="space-y-2">
          <h3 className="text-2xl font-black text-slate-900 dark:text-white">
            {title}
          </h3>
          <p className="text-sm font-semibold text-slate-500 dark:text-zinc-400 leading-relaxed">
            {message}
          </p>
        </div>

        <div className="space-y-2.5">
          {whatsAppUrl && (
            <a
              href={whatsAppUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="w-full bg-[#25D366] hover:bg-[#1fbd5b] text-white font-black text-sm py-3.5 px-6 rounded-full shadow-lg shadow-[#25D366]/25 transition-all active:scale-95 cursor-pointer flex items-center justify-center gap-2"
            >
              <MessageCircle className="w-4 h-4 fill-current" />
              <span>Send on WhatsApp ({BALAJI_DISPLAY_PHONE})</span>
            </a>
          )}

          <button
            type="button"
            onClick={onClose}
            className="w-full bg-[#5d51e8] hover:bg-[#4b3fd3] text-white font-black text-sm py-3.5 px-6 rounded-full shadow-md shadow-[#5d51e8]/25 transition-transform active:scale-95 cursor-pointer"
          >
            {okText}
          </button>
        </div>
      </div>
    </div>
  );
}
