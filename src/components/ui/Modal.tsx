import React, { useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { useBackHandler } from '../../hooks/useBackHandler';
import { useBannerHeight } from '../../hooks/useMonetization';

/**
 * A centered dialog over the game. The Android back button and the ✕ both close it when
 * `onClose` is given; omit `onClose` for dialogs that must be answered.
 */
export const Modal: React.FC<{
  open: boolean;
  onClose?: () => void;
  title: React.ReactNode;
  icon?: React.ReactNode;
  tone?: 'neon' | 'gold';
  /** A border class in place of `tone`'s, e.g. a rarity token's `border-r3`. */
  frameClass?: string;
  children: React.ReactNode;
}> = ({ open, onClose, title, icon, tone = 'neon', frameClass, children }) => {
  useBackHandler(open && !!onClose, () => onClose?.());
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const bannerHeight = useBannerHeight();
  useEffect(() => {
    if (open) panelRef.current?.focus();
  }, [open]);
  if (!open) return null;
  const border = frameClass ?? (tone === 'gold' ? 'border-gold' : 'border-neon');
  // Portaled: a contained or transformed ancestor would trap the fixed backdrop inside itself.
  return createPortal(
    <div
      className="fixed inset-0 z-[60] bg-abyss/85 flex items-center justify-center p-4 font-tech animate-fade-in"
      role="presentation"
      // The native banner is drawn above the WebView; no dialog content may sit under it.
      style={{ paddingBottom: `calc(1rem + env(safe-area-inset-bottom) + ${bannerHeight}px)` }}
    >
      <div
        ref={panelRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className={`bg-panel border-2 ${border} w-full max-w-sm max-h-full flex flex-col outline-none shadow-hard-lg`}
      >
        <div className="flex items-start justify-between gap-2 px-3 py-2 bg-panel2 border-b border-line">
          <div className="flex items-center gap-2 min-w-0">
            {icon && <span className="shrink-0">{icon}</span>}
            <h2 id={titleId} className="min-w-0 text-xs font-display font-bold text-ink uppercase leading-snug break-words">
              {title}
            </h2>
          </div>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="w-9 h-9 shrink-0 flex items-center justify-center bg-panel border border-line text-dim shadow-hard hover:text-ink active:translate-y-0.5 active:border-amber active:scale-[0.98]"
            >
              <X size={14} />
            </button>
          )}
        </div>
        <div className="p-3 overflow-y-auto flex flex-col gap-3">{children}</div>
      </div>
    </div>,
    document.body,
  );
};
