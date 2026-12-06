/**
 * Where a pipeline runs, or a run ran (2.4.0, design f201 ①): on a computer (This Mac, or its
 * name), or on the server (Container, or Server). Drawn only once some pipeline runs on a
 * computer; until then everything is on the server and the tag would say nothing.
 */
import { Laptop, Package, Server } from 'lucide-react';
import { useWhere } from '../../hooks/useRunners';
import { cx } from './cx';

export function PlaceTag({ runner, ran, className, always, compact }: {
  /** The computer; absent or null: the server. */
  runner?: { id: string; name: string | null } | null;
  /** A run: "Ran on …" in the title. */
  ran?: boolean;
  className?: string;
  /** Drawn even before any pipeline runs on a computer (a settings field). */
  always?: boolean;
  /** On a phone, the icon alone: the name beside it needs the room. */
  compact?: boolean;
}) {
  const w = useWhere();
  if (!w.show && !always) return null;
  const on = runner ? w.nameOf(runner) : w.serverLabel;
  const title = runner
    ? `${ran ? 'Ran' : 'Runs'} on ${runner.name ?? 'a computer that was removed'}, natively`
    : `${ran ? 'Ran' : 'Runs'} on the server${w.serverLabel === 'Container' ? ', in its container' : ''}`;
  const Icon = runner ? Laptop : w.serverLabel === 'Container' ? Package : Server;
  return (
    <span title={title}
      className={cx('inline-flex h-[20px] max-w-[14rem] shrink-0 items-center gap-1 whitespace-nowrap rounded-[4px] border px-1.5 text-[11px] font-medium leading-none',
        runner ? 'border-[rgba(196,181,253,.35)] bg-[rgba(196,181,253,.08)] text-[#c4b5fd]' : 'border-line-2 bg-surface-2 text-fg-2',
        runner && runner.name === null && 'border-dashed opacity-70', className)}>
      <Icon className="size-3 shrink-0" aria-hidden="true" />
      <span className={cx('truncate', compact && 'max-sm:sr-only')}>{on}</span>
    </span>
  );
}
