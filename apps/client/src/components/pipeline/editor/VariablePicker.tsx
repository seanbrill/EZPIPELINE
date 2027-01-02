/**
 * Insert variable (design R5, f160): every variable a run of this pipeline
 * gets, nearest first: this pipeline's own, its group's (and the groups above
 * it), app-wide, then the ones every run is given. Type to filter, ↑↓ to pick,
 * Enter inserts ${NAME}, Esc closes. A secret's value is never shown here.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Lock, Search } from 'lucide-react';
import { api } from '../../../lib/api';
import { cx } from '../../ui/cx';
import { Button } from '../../ui/Button';
import { BUILT_INS } from '../EnvPanel';

interface Var { key: string; secret: boolean; value: string | null; description?: string | null }
interface Layer { id: string; label: string; kind: 'global' | 'group' | 'pipeline'; vars: Var[] }
interface Row { key: string; hint: string; secret?: boolean; title?: string }

const sectionName = (l: Layer) => (l.kind === 'pipeline' ? 'This pipeline' : l.kind === 'global' ? 'App-wide' : `${l.label} group`);

export function VariablePicker({ pipelineId, onPick, onClose, className }: { pipelineId: string; onPick: (key: string) => void; onClose: () => void; className?: string }) {
  const [layers, setLayers] = useState<Layer[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [at, setAt] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  // Each read gets its own controller. An answer to a read that was superseded (the pipeline changed,
  // the picker closed, or Try again started a new read) must not overwrite the current state.
  const reading = useRef<AbortController | null>(null);

  const load = useCallback(() => {
    reading.current?.abort();
    const ctrl = new AbortController();
    reading.current = ctrl;
    setErr(null);
    setLayers(null);
    api<{ layers: Layer[] }>(`/env?pipeline=${encodeURIComponent(pipelineId)}`, { signal: ctrl.signal })
      .then((r) => { if (!ctrl.signal.aborted) setLayers(r.layers); })
      .catch((e: unknown) => { if (!ctrl.signal.aborted) setErr((e as Error).message); });
  }, [pipelineId]);

  useEffect(() => {
    load();
    return () => reading.current?.abort();
  }, [load]);

  // A click anywhere else closes it.
  useEffect(() => {
    const down = (e: PointerEvent) => { if (box.current && !box.current.contains(e.target as Node)) onClose(); };
    document.addEventListener('pointerdown', down);
    return () => document.removeEventListener('pointerdown', down);
  }, [onClose]);

  const sections = useMemo(() => {
    const match = (k: string) => !q.trim() || k.toLowerCase().includes(q.trim().toLowerCase());
    const seen = new Set<string>();
    // Nearest layer first: a key set in the pipeline hides the same key further out.
    const ordered = [...(layers ?? [])].reverse();
    const out: { title: string; rows: Row[] }[] = [];
    for (const l of ordered) {
      const rows = l.vars.filter((v) => match(v.key) && !seen.has(v.key)).map((v) => ({
        key: v.key, secret: v.secret, hint: v.secret ? 'secret' : (v.value ?? ''), title: v.description ?? undefined,
      }));
      l.vars.forEach((v) => seen.add(v.key));
      if (rows.length) out.push({ title: sectionName(l), rows });
    }
    const built = BUILT_INS.filter(([k]) => match(k) && !seen.has(k)).map(([k, d]) => ({ key: k, hint: d }));
    if (built.length) out.push({ title: 'Built in', rows: built });
    return out;
  }, [layers, q]);
  const flat = sections.flatMap((s) => s.rows);
  const sel = Math.min(at, Math.max(0, flat.length - 1));

  useEffect(() => {
    listRef.current?.querySelector('[data-on="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [sel]);

  let n = -1;
  return (
    <div ref={box} role="dialog" aria-label="Insert variable"
      className={cx('z-30 flex w-[380px] max-w-[calc(100vw-32px)] flex-col overflow-hidden rounded-box border border-line-2 bg-surface shadow-e3', className)}
      onKeyDown={(e) => {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); }
        else if (e.key === 'ArrowDown') { e.preventDefault(); setAt(Math.min(flat.length - 1, sel + 1)); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); setAt(Math.max(0, sel - 1)); }
        else if (e.key === 'Enter' && flat[sel]) { e.preventDefault(); onPick(flat[sel].key); }
      }}>
      <label className="flex items-center gap-2 border-b border-line px-3 py-2.5">
        <Search className="size-4 text-fg-3" />
        <input ref={search} autoFocus value={q} onChange={(e) => { setQ(e.target.value); setAt(0); }} placeholder="Find a variable"
          className="min-w-0 flex-1 bg-transparent font-mono text-[13px] text-fg outline-none placeholder:font-sans placeholder:text-fg-3" />
      </label>
      <div ref={listRef} className="max-h-[300px] overflow-y-auto py-1">
        {!layers && !err && <p className="px-3 py-3 text-[12.5px] text-fg-3">Reading its variables…</p>}
        {!layers && err && (
          <div role="alert" className="px-3 py-3">
            <p className="text-[12.5px] text-fg">Could not read this pipeline's variables.</p>
            <p className="mt-0.5 break-words text-[12px] text-fg-3">{err}</p>
            {/* The button unmounts when the retry starts, so focus goes back to the search box
                or Esc would reach no handler. */}
            <Button size="sm" className="mt-2" onClick={() => { load(); search.current?.focus(); }}>Try again</Button>
          </div>
        )}
        {/* Only after a real read: a failed read must not send the user to add a variable that may already exist. */}
        {layers !== null && !err && flat.length === 0 && <p className="px-3 py-3 text-[12.5px] text-fg-3">No variable called that. Add it on the Environment tab.</p>}
        {sections.map((s) => (
          <div key={s.title} className="border-b border-line py-1 last:border-0">
            <div className="px-3 pb-1 pt-1.5 font-mono text-[10.5px] uppercase tracking-[0.1em] text-fg-3">{s.title}</div>
            {s.rows.map((r) => {
              n++;
              const on = n === sel;
              const i = n;
              return (
                <button key={`${s.title}-${r.key}`} type="button" data-on={on} title={r.title}
                  onMouseEnter={() => setAt(i)} onClick={() => onPick(r.key)}
                  className={cx('mx-1 flex w-[calc(100%-8px)] items-center gap-3 rounded-[6px] px-2 py-1.5 text-left', on ? 'bg-primary-soft' : 'hover:bg-surface-2')}>
                  <span className={cx('min-w-0 flex-1 truncate font-mono text-[12.5px]', s.title === 'Built in' ? 'text-run' : 'text-primary-hi')}>{r.key}</span>
                  <span className="flex max-w-[55%] shrink-0 items-center gap-1 truncate text-[12px] text-fg-3">
                    {r.secret && <Lock className="size-3 shrink-0" />}<span className="truncate">{r.hint}</span>
                  </span>
                </button>
              );
            })}
          </div>
        ))}
      </div>
      <div className="flex items-center gap-2 border-t border-line bg-bg-2/50 px-3 py-2 text-[11.5px] text-fg-3">
        <span>↑↓ to pick · Enter inserts <span className="font-mono text-fg-2">{flat[sel] ? `\${${flat[sel].key}}` : '${NAME}'}</span></span>
        <span className="flex-1" />
        <span>Esc</span>
      </div>
    </div>
  );
}
