import { cx } from '../../ui/cx';
import { kindOf, TONE } from './kinds';
import type { Kind } from './kinds';

/** A step's kind as a small tile: the mark the list, the inspector and the Add menu share. */
export function KindIcon({ kind, type, size = 28, className }: { kind?: Kind; type?: string; size?: number; className?: string }) {
  const k = kind ?? kindOf(type);
  return (
    <span style={{ width: size, height: size }} className={cx('grid shrink-0 place-items-center rounded-[7px] border', TONE[k.tone], className)} aria-hidden="true">
      <k.Icon style={{ width: Math.round(size * 0.55), height: Math.round(size * 0.55) }} />
    </span>
  );
}
