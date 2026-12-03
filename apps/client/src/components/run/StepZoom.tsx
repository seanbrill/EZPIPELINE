/**
 * The step grid with zoom (design sheet f132–f137; R11, f167).
 *
 * At the top it is v1's grid of steps. A tile with substeps opens into the
 * same grid one level down, and so on as deep as the YAML and the `::ezp step`
 * markers go: there is no depth limit. A breadcrumb says where you are (the
 * middle folds to … past four levels), Up and Esc go back a level, and on the
 * run page a minimap shows the three levels nearest as bars, with the part you
 * are inside outlined. The run page scopes its log to whatever is open or selected here.
 */
import { useEffect, useRef, useState } from 'react';
import { ArrowUp, ChevronRight } from 'lucide-react';
import { cx } from '../ui/cx';
import { Kbd } from '../ui/Badge';
import { Button } from '../ui/Button';
import { Menu } from '../ui/Menu';
import { StepGrid, RunSegments } from './StepGrid';
import type { TileModel } from './StepGrid';
import { childTiles, childrenOf, shortPath, substepState } from './model';
import { STEP_FILL } from './status';
import type { StepState } from './status';
import type { Substep } from '../../types/build';

/** "2.2.1" → ["2", "2.2", "2.2.1"] */
const ancestry = (path: string) => path.split('.').map((_, i, a) => a.slice(0, i + 1).join('.'));
const parentOf = (path: string) => (path.includes('.') ? path.slice(0, path.lastIndexOf('.')) : null);

/**
 * Esc goes up one level in ONE grid: the one zoomed most recently. Several
 * blocks on a list can each be zoomed in; without this, one Esc would pop
 * them all.
 */
const escapes: Array<{ up: () => void }> = [];
function onEscape(e: KeyboardEvent) {
  if (e.key !== 'Escape' || e.defaultPrevented) return;
  const t = e.target as HTMLElement | null;
  if (t && (t.closest('input, textarea, select, [contenteditable]') || document.querySelector('[role="dialog"], [role="menu"]'))) return;
  const top = escapes[escapes.length - 1];
  if (!top) return;
  e.preventDefault();
  top.up();
}

interface Props {
  /** The top-level steps' names, by index in the run (or the file), actions included. */
  names: string[];
  now: number;
  subs: Substep[];
  /** The top-level tiles (tilesFor, declaredTiles). */
  tiles: TileModel[];
  /** The node whose children are shown ("2", "2.2"), or null for the top level. */
  zoom: string | null;
  /** The selected tile's key at this level: a step index at the top, a path below. */
  selected: string | null;
  onZoom: (path: string | null) => void;
  onSelect: (key: string | null) => void;
  /** Inside a block (R8): fixed columns, and no heading of its own at the top level. */
  inBlock?: boolean;
  /** The levels above as bars (the run page). */
  minimap?: boolean;
}

export function nameOfPath(names: string[], subs: Substep[], path: string): string {
  if (!path.includes('.')) return names[Number(path) - 1] ?? `Step ${path}`;
  return subs.find((s) => s.path === path)?.name ?? path;
}

export function StepZoom({ names, now, subs, tiles, zoom, selected, onZoom, onSelect, inBlock, minimap }: Props) {
  const [anim, setAnim] = useState<{ dir: 'in' | 'out'; origin: string } | null>(null);
  const gridRef = useRef<HTMLDivElement>(null);

  // The top-level tiles take their segments from the tree when it has them,
  // so a running step's bar moves without waiting for the history to refresh.
  const top = tiles.map((t) => {
    const kids = childrenOf(subs, String(Number(t.key) + 1));
    return kids.length ? { ...t, substeps: kids.map(substepState) } : t;
  });
  const shown = zoom ? childTiles(subs, zoom, now) : top;

  const go = (path: string | null, from?: string) => {
    let origin = '50% 0';
    const tile = from ? gridRef.current?.querySelector(`[data-key="${CSS.escape(from)}"]`) : null;
    if (gridRef.current && tile) {
      const g = gridRef.current.getBoundingClientRect();
      const r = tile.getBoundingClientRect();
      origin = `${r.left + r.width / 2 - g.left}px ${r.top + r.height / 2 - g.top}px`;
    }
    setAnim({ dir: from ? 'in' : 'out', origin });
    onZoom(path);
  };

  useEffect(() => {
    if (!zoom) return;
    const me = { up: () => { setAnim({ dir: 'out', origin: '50% 0' }); onZoom(parentOf(zoom)); } };
    escapes.push(me);
    if (escapes.length === 1) window.addEventListener('keydown', onEscape);
    return () => {
      const i = escapes.indexOf(me);
      if (i >= 0) escapes.splice(i, 1);
      if (escapes.length === 0) window.removeEventListener('keydown', onEscape);
    };
  }, [zoom, onZoom]);

  const levels = zoom ? ancestry(zoom) : [];
  const done = shown.filter((t) => t.state === 'done').length;
  const stateOf = (p: string): StepState => {
    const sub = subs.find((s) => s.path === p);
    return sub ? substepState(sub) : (top.find((t) => String(Number(t.key) + 1) === p)?.state ?? 'waiting');
  };
  // Past four levels the middle folds into "…", which lists what it hides.
  const folded = levels.length > 4 ? levels.slice(1, -2) : [];
  const crumbs = folded.length ? [levels[0], null, ...levels.slice(-2)] : levels;

  return (
    <div>
      {(!inBlock || zoom || selected !== null) && <div className="mb-2.5 flex min-h-7 flex-wrap items-center gap-x-2 gap-y-1">
        {zoom ? (
          <nav aria-label="Substep level" className="flex min-w-0 flex-wrap items-center gap-1 text-[13px]">
            <Button size="sm" variant="secondary" className="mr-1" icon={<ArrowUp className="size-3.5" />} onClick={() => go(parentOf(zoom))}
              title={parentOf(zoom) ? `Up to ${nameOfPath(names, subs, parentOf(zoom)!)}` : 'Up to all steps'}>Up</Button>
            <Crumb state={null} onClick={() => go(null)}>All steps</Crumb>
            {crumbs.map((p, i) => {
              const last = i === crumbs.length - 1;
              return (
                <span key={p ?? '…'} className="flex min-w-0 items-center gap-1">
                  <ChevronRight className="size-3 shrink-0 text-fg-3" aria-hidden="true" />
                  {p === null ? (
                    <Menu title="Levels" align="start" items={folded.map((f) => ({ label: nameOfPath(names, subs, f), text: nameOfPath(names, subs, f), onSelect: () => go(f) }))}
                      trigger={<button type="button" aria-label={`${folded.length} more levels`} className="rounded-ctl px-1.5 py-0.5 font-mono text-fg-3 hover:bg-surface-2 hover:text-fg">…</button>} />
                  ) : (
                    <Crumb state={stateOf(p)} current={last} onClick={last ? undefined : () => go(p)}>{nameOfPath(names, subs, p)}</Crumb>
                  )}
                </span>
              );
            })}
            <span className="ml-1.5 rounded-full border border-line px-2 py-0.5 font-mono text-[11px] text-fg-3">Level {levels.length + 1}</span>
          </nav>
        ) : inBlock ? <span /> : (
          <h2 className="text-[15px] font-semibold">Steps <span className="font-mono text-[12.5px] font-normal text-fg-3">{done}/{shown.length}</span></h2>
        )}
        <span className="ml-auto flex items-center gap-3 text-[12.5px] text-fg-2">
          {selected !== null && <button type="button" className="hover:text-fg" onClick={() => onSelect(null)}>{zoom ? 'Show this level’s output' : 'Show all steps’ output'}</button>}
          {zoom && <span className="flex items-center gap-1.5 text-fg-3 max-sm:hidden"><Kbd>Esc</Kbd> up a level</span>}
        </span>
      </div>}

      {zoom && minimap && (
        // The three levels nearest this one; the breadcrumb has the rest.
        <div className="mb-3 flex flex-col gap-2.5 rounded-box border border-line bg-surface px-3 py-2.5">
          {levels.map((p, i) => ({ p, i })).slice(-3).map(({ p, i }) => {
            const parent = i === 0 ? null : levels[i - 1];
            const row = parent ? childrenOf(subs, parent) : null;
            const states = row ? row.map(substepState) : top.map((t) => t.state);
            const at = row ? row.findIndex((s) => s.path === p) : top.findIndex((t) => String(Number(t.key) + 1) === p);
            return (
              <button key={p} type="button" onClick={() => go(parent)} className="group flex items-center gap-3 text-left" title={parent ? `Back to ${nameOfPath(names, subs, parent)}` : 'Back to all steps'}>
                <span className="w-36 shrink-0 truncate font-mono text-[11px] uppercase tracking-[0.06em] text-fg-3 group-hover:text-fg-2">
                  {parent ? `${shortPath(parent)} · ${states.length} sub` : `All · ${states.length} steps`}
                </span>
                <RunSegments className="flex-1" states={states} outline={at >= 0 ? [at, at] : undefined} />
              </button>
            );
          })}
        </div>
      )}

      <div ref={gridRef} key={zoom ?? 'top'} className={cx(anim && (anim.dir === 'in' ? 'zoom-in' : 'zoom-out'))} style={anim ? ({ '--zo': anim.origin } as React.CSSProperties) : undefined}>
        {shown.length === 0 ? (
          <p className="rounded-box border border-dashed border-line px-4 py-6 text-center text-[13px] text-fg-3">This level has no substeps yet. They appear as the step reports them.</p>
        ) : (
          <StepGrid fixed={inBlock} tiles={shown} selected={selected}
            onSelect={(k) => onSelect(selected === k ? null : k)}
            onOpen={(k) => go(zoom ? k : String(Number(k) + 1), k)} />
        )}
      </div>
    </div>
  );
}

function Crumb({ state, current, onClick, children }: { state: StepState | null; current?: boolean; onClick?: () => void; children: React.ReactNode }) {
  const body = (
    <>
      {state && <span className={cx('size-2 shrink-0 rounded-full', STEP_FILL[state])} aria-hidden="true" />}
      <span className="truncate">{children}</span>
    </>
  );
  if (!onClick) return <span aria-current={current ? 'location' : undefined} className="flex min-w-0 max-w-[16rem] items-center gap-1.5 rounded-ctl border border-line-2 bg-surface-2 px-2 py-0.5 font-medium text-fg">{body}</span>;
  return <button type="button" onClick={onClick} className="flex min-w-0 max-w-[14rem] items-center gap-1.5 rounded-ctl px-1.5 py-0.5 text-fg-2 hover:bg-surface-2 hover:text-fg">{body}</button>;
}
