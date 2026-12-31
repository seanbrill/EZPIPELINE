/**
 * The YAML view of the Steps editor (design R5, f160).
 *
 * A plain textarea, so typing, selection, undo and paste are the browser's
 * own, laid exactly over the same text drawn in colour; its own text is
 * transparent and only its caret and selection show. A line with a problem is
 * tinted, its key underlined, and the problem written at the end of it. On the
 * right, the outline: one row per step, a click goes to it. Underneath, the
 * problems, one at a time, each with the way to its line.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent, MutableRefObject } from 'react';
import { ArrowRight, Check, ChevronLeft, ChevronRight, CircleX, Layers, TriangleAlert } from 'lucide-react';
import { cx } from '../../ui/cx';
import { yamlLine } from '../YamlView';
import type { Problem, StepView } from './model';
import { TOP_ONLY, problemsIn } from './model';
import { KindIcon } from './KindIcon';

export interface YamlHandle {
  goTo: (line: number) => void;
  /** Put text where the caret was last, as typing would (so ⌘Z takes it out). */
  insert: (text: string) => void;
}

const LINE = 20;

/** Type into a textarea the way a person would, so the browser's undo keeps it. */
export function typeInto(el: HTMLTextAreaElement | HTMLInputElement, text: string) {
  el.focus();
  if (!document.execCommand?.('insertText', false, text)) {
    el.setRangeText(text, el.selectionStart ?? 0, el.selectionEnd ?? 0, 'end');
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }
}

interface Props {
  text: string;
  onChange: (text: string) => void;
  readOnly: boolean;
  problems: Problem[];
  steps: StepView[];
  checking: boolean;
  handle: MutableRefObject<YamlHandle | null>;
}

export function YamlPane({ text, onChange, readOnly, problems, steps, checking, handle: handleRef }: Props) {
  const area = useRef<HTMLTextAreaElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const caret = useRef(0);
  const [line, setLine] = useState(1);
  const [shown, setShown] = useState(0);
  const lines = useMemo(() => text.split('\n'), [text]);

  const byLine = useMemo(() => {
    const m = new Map<number, Problem>();
    // Errors win a line over warnings.
    for (const p of [...problems].sort((a, b) => Number(!!a.severity) - Number(!!b.severity))) if (p.line != null && !m.has(p.line)) m.set(p.line, p);
    return m;
  }, [problems]);
  const ordered = useMemo(() => [...problems].sort((a, b) => Number(!!a.severity) - Number(!!b.severity) || (a.line ?? 0) - (b.line ?? 0)), [problems]);
  const at = Math.min(shown, Math.max(0, ordered.length - 1));
  const current = ordered[at];

  const track = () => {
    const el = area.current;
    if (!el) return;
    caret.current = el.selectionStart;
    setLine(el.value.slice(0, el.selectionStart).split('\n').length);
  };

  const goTo = useCallback((n: number) => {
    const el = area.current, sc = scroller.current;
    if (!el || !sc) return;
    const offset = text.split('\n').slice(0, n - 1).join('\n').length + (n > 1 ? 1 : 0);
    el.focus({ preventScroll: true });
    el.setSelectionRange(offset, offset);
    caret.current = offset;
    setLine(n);
    sc.scrollTo({ top: Math.max(0, (n - 5) * LINE), behavior: 'smooth' });
  }, [text]);

  useEffect(() => {
    handleRef.current = {
      goTo,
      insert: (s) => {
        const el = area.current;
        if (!el || readOnly) return;
        el.focus({ preventScroll: true });
        el.setSelectionRange(caret.current, caret.current);
        typeInto(el, s);
        track();
      },
    };
  }, [goTo, handleRef, readOnly]);

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    const el = e.currentTarget;
    if (e.key === 'Tab' && !e.shiftKey && !e.metaKey && !e.ctrlKey) {
      e.preventDefault();
      typeInto(el, '  ');
    } else if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey && !e.shiftKey) {
      // Keep the indentation, and go one deeper after "key:" or "run: |".
      const before = el.value.slice(0, el.selectionStart);
      const cur = before.slice(before.lastIndexOf('\n') + 1);
      let indent = /^\s*/.exec(cur)![0];
      if (/^\s*- /.test(cur)) indent += '  ';
      else if (/:\s*([|>][+-]?)?\s*$/.test(cur)) indent += '  ';
      e.preventDefault();
      typeInto(el, `\n${indent}`);
    }
  };

  const stepAt = steps.find((s) => s.line != null && s.endLine != null && line >= s.line && line <= s.endLine);
  const gates = steps.filter((s) => TOP_ONLY.has(s.type ?? '') && s.type !== 'switch' && s.type !== 'action').length;

  return (
    <div className="grid min-h-0 flex-1 grid-rows-[minmax(0,1fr)_auto] lg:grid-cols-[minmax(0,1fr)_240px]">
      {/* The file */}
      <div ref={scroller} className="relative min-h-0 overflow-auto bg-log-bg font-mono text-[13px] leading-5">
        <div className="relative flex min-h-full min-w-max">
          <div aria-hidden className="sticky left-0 z-10 w-12 shrink-0 select-none bg-log-bg py-3 text-right">
            {lines.map((_, i) => {
              const p = byLine.get(i + 1);
              return (
                <div key={i} className={cx('h-5 pr-3',
                  p ? (p.severity === 'warning' ? 'bg-warn-soft text-warn shadow-[inset_2px_0_0_var(--warn)]' : 'bg-fail-soft text-fail shadow-[inset_2px_0_0_var(--fail)]')
                    : i + 1 === line ? 'text-fg' : 'text-fg-3/70')}>{i + 1}</div>
              );
            })}
          </div>
          <div className="relative min-w-0 flex-1">
            <pre aria-hidden className="m-0 whitespace-pre py-3 font-mono text-log-fg">
              {lines.map((l, i) => {
                const p = byLine.get(i + 1);
                const key = p?.path && typeof p.path[p.path.length - 1] === 'string' ? String(p.path[p.path.length - 1]) : undefined;
                return (
                  <div key={i} className={cx('h-5 pl-2 pr-10', p ? (p.severity === 'warning' ? 'bg-warn-soft/60' : 'bg-fail-soft/70') : i + 1 === line && 'bg-surface-2/40')}>
                    {yamlLine(l, String(i), key ? { key, tone: p!.severity === 'warning' ? 'warn' : 'fail' } : undefined)}
                    {p && <span className={cx('ml-6 font-sans text-[12px] italic', p.severity === 'warning' ? 'text-warn' : 'text-fail')}>{p.message}</span>}
                    {'​'}
                  </div>
                );
              })}
            </pre>
            <textarea ref={area} value={text} readOnly={readOnly} spellCheck={false} wrap="off" aria-label="Pipeline YAML"
              autoCapitalize="off" autoCorrect="off"
              onChange={(e) => { onChange(e.target.value); caret.current = e.target.selectionStart; }}
              onSelect={track} onKeyUp={track} onClick={track} onKeyDown={onKeyDown}
              className="absolute inset-0 m-0 resize-none overflow-hidden whitespace-pre border-0 bg-transparent py-3 pl-2 pr-10 font-mono text-[13px] leading-5 text-transparent caret-[var(--fg)] outline-none selection:bg-primary/30" />
          </div>
        </div>
      </div>

      {/* Outline */}
      <aside className="flex min-h-0 flex-col border-line max-lg:hidden lg:row-span-1 lg:border-l">
        <div className="px-4 pb-2 pt-3.5 font-mono text-[10.5px] uppercase tracking-[0.1em] text-fg-3">Outline</div>
        <ol className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
          {steps.map((s) => {
            const ps = problemsIn(s, problems);
            const err = ps.some((p) => p.severity !== 'warning');
            const warn = !err && ps.length > 0;
            const on = stepAt?.index === s.index;
            return (
              <li key={s.index}>
                <button type="button" onClick={() => s.line && goTo(s.line)}
                  className={cx('flex w-full items-center gap-2.5 rounded-[7px] px-2 py-1.5 text-left text-[13px]', on ? 'bg-surface-2 text-fg' : 'text-fg-2 hover:bg-surface-2/60')}>
                  <span className={cx('grid h-5 min-w-5 place-items-center rounded-[5px] font-mono text-[11px]', err ? 'bg-fail-soft text-fail' : 'bg-surface-3 text-fg-3')}>{s.index + 1}</span>
                  <span className={cx('min-w-0 flex-1 truncate', err && 'text-fail')}>{s.name}</span>
                  {err && <CircleX className="size-3.5 shrink-0 text-fail" />}
                  {warn && <TriangleAlert className="size-3.5 shrink-0 text-warn" />}
                  {!err && !warn && TOP_ONLY.has(s.type ?? '') && <KindIcon type={s.type} size={18} />}
                  {!err && !warn && s.children > 0 && <Layers className="size-3.5 shrink-0 text-fg-3" />}
                  {!err && !warn && s.continueOnError && <span className="shrink-0 text-[10.5px] text-fg-3">continues on error</span>}
                </button>
              </li>
            );
          })}
        </ol>
        <div className="border-t border-line px-4 py-2.5 text-[12px] text-fg-3">
          {steps.length} step{steps.length === 1 ? '' : 's'}{gates ? ` · ${gates} gate${gates === 1 ? '' : 's'}` : ''}
        </div>
      </aside>

      {/* Problems, one at a time */}
      <div className={cx('col-span-full flex min-h-[46px] items-center gap-3 border-t px-4 py-2 text-[13px]', current ? (current.severity === 'warning' ? 'border-warn-line bg-warn-soft/40' : 'border-fail-line bg-fail-soft/40') : 'border-line')}>
        {current ? (
          <>
            {current.severity === 'warning' ? <TriangleAlert className="size-4 shrink-0 text-warn" /> : <CircleX className="size-4 shrink-0 text-fail" />}
            {current.line != null && <span className={cx('shrink-0 font-mono text-[12.5px]', current.severity === 'warning' ? 'text-warn' : 'text-fail')}>Line {current.line}</span>}
            <span className="min-w-0 flex-1 truncate" title={current.message}>{current.message}{current.severity === 'warning' ? <span className="text-fg-3"> · it still saves</span> : <span className="text-fg-3"> · Save waits for this</span>}</span>
            {ordered.length > 1 && (
              <span className="flex shrink-0 items-center gap-1 text-[12px] text-fg-3">
                <button type="button" aria-label="Previous problem" className="rounded p-0.5 hover:bg-surface-2 hover:text-fg" onClick={() => setShown((at - 1 + ordered.length) % ordered.length)}><ChevronLeft className="size-4" /></button>
                {at + 1} of {ordered.length}
                <button type="button" aria-label="Next problem" className="rounded p-0.5 hover:bg-surface-2 hover:text-fg" onClick={() => setShown((at + 1) % ordered.length)}><ChevronRight className="size-4" /></button>
              </span>
            )}
            {current.line != null && <button type="button" className="inline-flex shrink-0 items-center gap-1 text-[12.5px] font-medium text-primary-hi hover:underline" onClick={() => goTo(current.line!)}>Go to line<ArrowRight className="size-3.5" /></button>}
          </>
        ) : (
          <span className="flex items-center gap-1.5 text-[12.5px] text-fg-3">
            {checking ? 'Checking…' : <><Check className="size-3.5 text-primary-hi" />No problems · checked as you type, with the server&rsquo;s own rules</>}
          </span>
        )}
      </div>
    </div>
  );
}
