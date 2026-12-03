/**
 * A panel that slides in from the right over the page (R4, f159), so a
 * group's settings open without leaving the list behind them. Esc and the
 * scrim close it; focus moves in on open and back to where it was on close.
 * On a phone it is the full screen.
 */
import { useEffect, useRef } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { cx } from './cx';

interface DrawerProps {
  open: boolean;
  onClose: () => void;
  /** The accessible name. */
  label: string;
  width?: number;
  children: ReactNode;
  className?: string;
}

export function Drawer({ open, onClose, label, width = 680, children, className }: DrawerProps) {
  const panel = useRef<HTMLDivElement>(null);
  const returnTo = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) return;
    returnTo.current = document.activeElement as HTMLElement | null;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    panel.current?.focus();
    return () => {
      document.body.style.overflow = prev;
      returnTo.current?.focus?.();
    };
  }, [open]);

  if (!open) return null;

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    // A modal opened from inside (a confirm, an upload) answers its own Esc;
    // its events bubble here through React's portal tree, so only ours count.
    if (e.key !== 'Escape' || !panel.current?.contains(e.target as Node)) return;
    e.stopPropagation();
    onClose();
  };

  return createPortal(
    <div className="fixed inset-0 z-[90] flex justify-end" onKeyDown={onKeyDown}>
      <div aria-hidden="true" className="scrim-enter absolute inset-0 bg-scrim backdrop-blur-[2px]" onClick={onClose} />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        tabIndex={-1}
        style={{ width: `min(100vw, ${width}px)` }}
        className={cx('drawer-enter relative flex h-full flex-col border-l border-line-2 bg-surface shadow-e3 outline-none', className)}
      >
        {children}
      </div>
    </div>,
    document.body,
  );
}
