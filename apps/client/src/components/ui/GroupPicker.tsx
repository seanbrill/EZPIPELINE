/**
 * Several groups at once (2.1.0, design f181): a checkbox per group, in its
 * tree, with All groups on top (ticked, a dash for some, or empty). A group's
 * box ticks the groups inside it; Only, on hover, picks just that one (and
 * what is inside it). The button names up to two, then counts.
 *
 * `value` null is every group; [] is none.
 */
import { Check, ChevronDown, Minus } from 'lucide-react';
import { Popover } from './Popover';
import { UNGROUPED, groupsLabel, underOf } from '../../lib/groups';
import { cx } from './cx';

function Box({ state }: { state: 'on' | 'some' | 'off' }) {
  return (
    <span aria-hidden="true" className={cx('grid size-4 shrink-0 place-items-center rounded-[4px] border-[1.5px]',
      state === 'off' ? 'border-line-3' : 'border-primary bg-primary text-primary-ink')}>
      {state === 'on' ? <Check className="size-3" strokeWidth={3.2} /> : state === 'some' ? <Minus className="size-3" strokeWidth={3.2} /> : null}
    </span>
  );
}

export function GroupPicker({ groups, ungrouped, value, onChange, className }: {
  /** Every group path, subgroups included. */
  groups: string[];
  /** Pipelines outside any group: an Ungrouped row. */
  ungrouped?: boolean;
  value: string[] | null;
  onChange: (v: string[] | null) => void;
  className?: string;
}) {
  const all = [...[...groups].sort((a, b) => a.localeCompare(b)), ...(ungrouped ? [UNGROUPED] : [])];
  const picked = new Set(value ?? all);
  const stateOf = (keys: string[]): 'on' | 'some' | 'off' => (keys.every((k) => picked.has(k)) ? 'on' : keys.some((k) => picked.has(k)) ? 'some' : 'off');
  const emit = (next: Set<string>) => onChange(all.every((g) => next.has(g)) ? null : all.filter((g) => next.has(g)));
  const toggle = (g: string) => {
    const keys = underOf(all, g);
    const next = new Set(picked);
    if (stateOf(keys) === 'on') keys.forEach((k) => next.delete(k)); else keys.forEach((k) => next.add(k));
    emit(next);
  };
  const allState = stateOf(all);
  const label = groupsLabel(all, value);

  return (
    <Popover hover={false} width={300} triggerLabel={`Groups: ${label}`}
      triggerClassName={cx('inline-flex h-9 max-w-[18rem] items-center gap-2 rounded-ctl border px-3 text-[13px] transition-colors',
        value === null ? 'border-line-2 bg-surface-2 text-fg-2 hover:border-line-3' : 'border-primary-line bg-primary-soft text-fg', className)}
      trigger={<><span className="truncate">Groups: {label}</span><ChevronDown className="size-4 shrink-0 text-fg-3" /></>}>
      <div className="flex max-h-[420px] flex-col overflow-y-auto p-1.5">
        <button type="button" onClick={() => onChange(allState === 'on' ? [] : null)}
          className="flex h-9 items-center gap-2.5 rounded-[6px] px-2 text-left text-[13px] font-semibold hover:bg-surface-3">
          <Box state={allState} /><span className="flex-1">All groups</span>
          <span className="font-mono text-[11.5px] font-normal text-fg-3">{value === null ? all.length : value.length} of {all.length}</span>
        </button>
        <div className="my-1 h-px bg-line-2" />
        {all.map((g) => {
          const depth = g === UNGROUPED ? 0 : g.split('/').length - 1;
          return (
            <div key={g || '(ungrouped)'} className="group/opt flex items-center rounded-[6px] hover:bg-surface-3" style={{ paddingLeft: depth * 22 }}>
              <button type="button" role="checkbox" aria-checked={stateOf(underOf(all, g)) === 'on' ? true : stateOf(underOf(all, g)) === 'some' ? 'mixed' : false}
                onClick={() => toggle(g)} className="flex h-8 min-w-0 flex-1 items-center gap-2.5 px-2 text-left text-[13px]">
                <Box state={stateOf(underOf(all, g))} />
                <span className={cx('truncate', depth === 0 && 'font-medium', g === UNGROUPED && 'text-fg-2')}>{g === UNGROUPED ? 'Ungrouped' : g.split('/').pop()}</span>
              </button>
              <button type="button" onClick={() => onChange(underOf(all, g))}
                className="mr-1 shrink-0 rounded-[5px] px-2 py-1 text-[12px] font-medium text-primary-hi opacity-0 hover:bg-surface-2 focus-visible:opacity-100 group-hover/opt:opacity-100">
                Only
              </button>
            </div>
          );
        })}
      </div>
    </Popover>
  );
}
