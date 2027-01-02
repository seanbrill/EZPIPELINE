/**
 * The step grid (design sheet section 10b, f66 and f116).
 *
 * v1's best idea, kept: every step of a run is its own tile, all visible at
 * once, each with its name, status, time and a bar. v2 makes it calmer (done
 * tiles stay quiet; what is moving or broken is the only thing that glows) and
 * recursive: a tile with substeps carries a layers mark, shows them as a
 * segmented bar and an "n/m" count, and opening it shows the same grid one
 * level down, as deep as they go (R11, f167).
 *
 * The same component is used at every zoom level and on every screen.
 */
import { useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Layers, Zap } from 'lucide-react';
import type { BuildHistoryEntry } from '../../types/build';
import { cx } from '../ui/cx';
import { ActionPress } from './ActionPress';
import { StepIcon, STEP_FILL } from './status';
import { EMPTY } from '../../lib/format';
import type { StepState } from './status';

export interface TileModel {
  key: string;
  /** "07", or "11.2" when zoomed in ("…3.2.1.1" deep down: shortPath). */
  number: string;
  name: string;
  state: StepState;
  /** "3.9s", "1m 12s", "-" (the empty mark). Counting while running. */
  time?: string;
  /** What it usually takes, "~13s" (f195): after the running time, or alone, faint, on a step not reached yet. */
  usual?: string;
  /** 0..1 when the step can say how far along it is. */
  progress?: number | null;
  /** e.g. "312 of 540 MB", under the name of a running tile. */
  detail?: string;
  /** The states of its children, when it has any. */
  substeps?: StepState[];
  /** "Retry from here", "Promote", etc.: a control at the foot of the tile. */
  action?: ReactNode;
  /**
   * A `type: action` step (2.4.5, f206): the Zap icon for its state while it
   * waits for a press, and its button across the foot (`press`: the run and
   * the step's index). `auto`: the run does it when it gets there, so it has a
   * state, a time and a bar like any step, and the button does it again.
   */
  kind?: 'action';
  auto?: boolean;
  press?: { run: BuildHistoryEntry; index: number };
}

interface StepGridProps {
  tiles: TileModel[];
  /** In a block on a list (R2, f157): at most eight to a row. */
  fixed?: boolean;
  selected?: string | null;
  onSelect?: (key: string) => void;
  /** Called for tiles that have substeps; the parent zooms in. */
  onOpen?: (key: string) => void;
  className?: string;
  /** The narrowest a tile gets before a row wraps. */
  minTile?: number;
}

const GAP = 8;

/**
 * Balanced columns (Phase 14, f168): as many to a row as fit, then evened out
 * over the rows it takes, so the tiles always fill the width. Five steps are
 * five wide, not five of eight with three blanks; eleven are six and five.
 */
function useColumns(n: number, minTile: number, cap: number) {
  const ref = useRef<HTMLOListElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setWidth(el.getBoundingClientRect().width);
    const ro = new ResizeObserver(([e]) => setWidth(e.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const fit = width ? Math.max(1, Math.floor((width + GAP) / (minTile + GAP))) : Math.min(cap, 4);
  const max = Math.max(1, Math.min(cap, fit, n || 1));
  const rows = Math.ceil((n || 1) / max);
  return { ref, cols: Math.ceil((n || 1) / rows) };
}

export function StepGrid({ tiles, selected, onSelect, onOpen, className, minTile = 140, fixed }: StepGridProps) {
  const { ref, cols } = useColumns(tiles.length, minTile, fixed ? 8 : 12);
  return (
    <ol ref={ref} className={cx('grid gap-2', className)} style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }} aria-label="Steps">
      {tiles.map((t) => (
        <li key={t.key} className="flex min-w-0 flex-col [&>*]:flex-1" data-key={t.key}>
          <StepTile tile={t} selected={selected === t.key} onSelect={onSelect} onOpen={onOpen} />
        </li>
      ))}
    </ol>
  );
}

function subCount(states: StepState[]) {
  // "2/4" means "on substep 2 of 4", like "step 11 of 20" elsewhere: the
  // running one counts, so the number agrees with what the zoomed view shows.
  const done = states.filter((s) => s === 'done').length;
  const running = states.some((s) => s === 'running') ? 1 : 0;
  return `${Math.min(states.length, done + running)}/${states.length}`;
}

export function StepTile({ tile, selected, onSelect, onOpen }: { tile: TileModel; selected?: boolean; onSelect?: (k: string) => void; onOpen?: (k: string) => void }) {
  const { state, substeps } = tile;
  const action = tile.kind === 'action';
  const hasSubs = !!substeps && substeps.length > 0;
  const open = () => (hasSubs && onOpen ? onOpen(tile.key) : onSelect?.(tile.key));
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={open}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          open();
        }
      }}
      aria-label={`${tile.number} ${tile.name}${action ? (tile.auto ? ', an action the run does by itself' : ', an action') : ''}${hasSubs ? `, ${substeps!.length} substep${substeps!.length === 1 ? '' : 's'}` : ''}`}
      aria-pressed={selected || undefined}
      className={cx(
        'group/tile relative flex h-full min-h-[104px] cursor-pointer flex-col overflow-hidden rounded-box border bg-surface-2 px-3 pt-3 text-left',
        'transition-[border-color,box-shadow,transform] duration-[var(--dur-fast)] hover:-translate-y-px hover:border-line-3',
        state === 'running' && 'border-run-line shadow-[0_0_0_1px_var(--run-line),0_8px_24px_-10px_rgba(56,189,248,.45)]',
        state === 'failed' && 'border-fail-line bg-[color-mix(in_srgb,var(--fail)_6%,var(--surface-2))]',
        state === 'approval' && 'border-warn-line',
        action && !tile.auto && 'border-auto-line',
        !['running', 'failed', 'approval'].includes(state) && !(action && !tile.auto) && 'border-line',
        selected && 'ring-2 ring-primary ring-offset-2 ring-offset-bg',
      )}
    >
      <div className="flex items-center gap-2">
        {/* An action waiting for a press has no state yet, so it shows the Zap icon. One the run does by itself has, and says it is automatic. */}
        {action && !tile.auto ? <Zap className="size-4 shrink-0 text-auto" aria-label="An action" /> : <StepIcon state={state} />}
        {action && tile.auto && <span className="inline-flex items-center gap-0.5 font-mono text-[11px] text-auto" title="Runs by itself when the run gets here (auto: true)"><Zap className="size-3" aria-hidden="true" />auto</span>}
        <span className="ml-auto whitespace-nowrap font-mono text-[11.5px] text-fg-3">{tile.number}</span>
        {hasSubs && <Layers className="size-[13px] text-fg-2 transition-colors group-hover/tile:text-fg" aria-hidden="true" />}
      </div>
      <p className="mt-2 line-clamp-3 text-[13px] font-medium leading-[1.35] text-fg">{tile.name}</p>
      {tile.detail && <p className="mt-1 font-mono text-[11.5px] text-run">{tile.detail}</p>}
      <div className="mt-auto flex items-center gap-2 pb-2 pt-2">
        {tile.time || !tile.usual ? <span className={cx('font-mono text-[12px]', state === 'running' ? 'text-run' : 'text-fg-2')}>{tile.time ?? EMPTY}</span> : null}
        {tile.usual && (
          <span className="font-mono text-[12px] text-fg-3" title={`Usually ${tile.usual.slice(1)}, from its last successful runs`}>
            {tile.time ? `/ ${tile.usual}` : tile.usual}
          </span>
        )}
        {hasSubs && (
          <span className="ml-auto font-mono text-[11.5px] text-fg-3 group-hover/tile:hidden">{subCount(substeps!)}</span>
        )}
        {hasSubs && (
          <span className="ml-auto hidden min-w-0 truncate whitespace-nowrap text-[11.5px] text-fg-2 group-hover/tile:inline">Open {substeps!.length} substep{substeps!.length === 1 ? '' : 's'}</span>
        )}
        {tile.action && <span className="ml-auto">{tile.action}</span>}
      </div>
      {tile.press && <ActionPress run={tile.press.run} index={tile.press.index} again={!!tile.auto} />}
      {/* No bar on an action that has not run: a full one under it read as "this ran" (1.x). */}
      {action && !tile.auto ? <span className={cx('block', tile.press ? 'h-0' : 'h-[3px]')} aria-hidden="true" /> : <TileBar state={state} progress={tile.progress} substeps={substeps} />}
    </div>
  );
}

/** The 3px bar flush with a tile's bottom edge. */
function TileBar({ state, progress, substeps }: { state: StepState; progress?: number | null; substeps?: StepState[] }) {
  if (substeps && substeps.length > 0) {
    return (
      <span className="-mx-3 flex h-[3px] gap-[2px]" aria-hidden="true">
        {substeps.map((s, i) => (
          <span key={i} className={cx('flex-1', STEP_FILL[s], s === 'running' && 'tile-sheen')} />
        ))}
      </span>
    );
  }
  if (state === 'running') {
    return (
      <span className="-mx-3 block h-[3px] bg-run-soft" aria-hidden="true">
        <span
          className="tile-sheen block h-full bg-run transition-[width] duration-[var(--dur-slow)]"
          style={{ width: progress != null ? `${Math.max(4, progress * 100)}%` : '35%' }}
        />
      </span>
    );
  }
  return <span className={cx('-mx-3 block h-[3px]', STEP_FILL[state])} aria-hidden="true" />;
}

/**
 * One segment per step: the whole run in one line (the collapsed run card, a
 * run row, the minimap). `outline` draws a box round a range, for the minimap's
 * "you are here".
 */
export function RunSegments({ states, outline, className }: { states: StepState[]; outline?: [number, number]; className?: string }) {
  return (
    <span className={cx('relative flex h-1.5 gap-[3px]', className)} aria-hidden="true">
      {states.map((s, i) => (
        <span key={i} className={cx('flex-1 rounded-[2px]', STEP_FILL[s], s === 'approval' && 'run-attention')} />
      ))}
      {outline && (
        <span
          className="absolute -inset-y-1 rounded-[4px] border border-fg"
          style={{ left: `${(outline[0] / states.length) * 100}%`, width: `${((outline[1] - outline[0] + 1) / states.length) * 100}%` }}
        />
      )}
    </span>
  );
}
