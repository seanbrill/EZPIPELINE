/**
 * A popover that opens on hover (after a short delay) or on click, drawn in a
 * portal at a fixed position under its trigger so `overflow: hidden` cannot
 * clip it, and flipped above when there is no room below (Phase 14, f168:
 * a run's commits).
 *
 * Hover opens it while the pointer is on the trigger or the panel; a click
 * pins it open until a click outside or Esc. Keyboard: the trigger is a
 * button, so Enter and Space pin it.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { cx } from './cx';

interface PopoverProps {
  /** The trigger's content; it is drawn as a button. */
  trigger: ReactNode;
  triggerLabel: string;
  triggerClassName?: string;
  children: ReactNode;
  width?: number;
  align?: 'start' | 'end';
  /** False: a click opens it, hovering does not (a dropdown). */
  hover?: boolean;
  /** A click does this in place of pinning it open, and closes it (a note pinned in place, f192). */
  onClick?: () => void;
}

export function Popover({ trigger, triggerLabel, triggerClassName, children, width = 360, align = 'start', hover = true, onClick }: PopoverProps) {
  const [open, setOpen] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number; up: boolean } | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const timer = useRef<number | null>(null);

  const clear = () => { if (timer.current) { window.clearTimeout(timer.current); timer.current = null; } };
  const show = (delay: number) => { clear(); timer.current = window.setTimeout(() => setOpen(true), delay); };
  const hide = useCallback(() => { clear(); timer.current = window.setTimeout(() => { setOpen(false); setPinned(false); }, 140); }, []);
  const close = useCallback(() => { clear(); setOpen(false); setPinned(false); }, []);

  useLayoutEffect(() => {
    if (!open || !btn.current) return;
    const place = () => {
      const r = btn.current!.getBoundingClientRect();
      const h = panel.current?.offsetHeight ?? 240;
      const up = r.bottom + 6 + h > window.innerHeight - 8 && r.top - 6 - h > 8;
      const w = Math.min(width, window.innerWidth - 16);
      let left = align === 'start' ? r.left : r.right - w;
      left = Math.max(8, Math.min(left, window.innerWidth - w - 8));
      setPos({ top: up ? r.top - 6 - h : r.bottom + 6, left, up });
    };
    place();
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => { window.removeEventListener('scroll', place, true); window.removeEventListener('resize', place); };
  }, [open, width, align]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!panel.current?.contains(t) && !btn.current?.contains(t)) close();
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); close(); btn.current?.focus(); } };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open, close]);

  useEffect(() => clear, []);

  return (
    <>
      <button ref={btn} type="button" aria-label={triggerLabel} aria-expanded={open} aria-haspopup="dialog"
        className={triggerClassName}
        onMouseEnter={hover ? () => show(250) : undefined} onMouseLeave={hover ? () => { if (!pinned) hide(); } : undefined}
        onClick={(e) => { e.stopPropagation(); e.preventDefault(); clear(); if (onClick) { close(); onClick(); } else if (open && pinned) close(); else { setOpen(true); setPinned(true); } }}>
        {trigger}
      </button>
      {open && createPortal(
        <div ref={panel} role="dialog" aria-label={triggerLabel}
          onMouseEnter={clear} onMouseLeave={hover ? () => { if (!pinned) hide(); } : undefined}
          onClick={(e) => e.stopPropagation()}
          style={{ position: 'fixed', top: pos?.top ?? -9999, left: pos?.left ?? -9999, width: Math.min(width, window.innerWidth - 16) }}
          className={cx('z-[150] overflow-hidden rounded-box border border-line-2 bg-chrome text-fg shadow-e3', !pos && 'invisible')}>
          {children}
        </div>,
        document.body,
      )}
    </>
  );
}
