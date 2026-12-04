/**
 * "Run pipeline…" (top bar on most pages, key R): pick a pipeline you may run
 * and start it (2.1.0, design f179).
 *
 * Browsing: the last three pipelines you ran, then every pipeline in the same
 * tree as the Pipelines page, groups folding (remembered by the modal).
 * Searching: the matches, each under its group's path, the matched words
 * marked, with its last run. ↑↓ move, ←→ fold a group, ↵ runs, Esc closes.
 * A pipeline that asks before running asks in the footer: Run it, or Back.
 */
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { ChevronRight, Clock, CornerDownLeft, Folder, FolderOpen, Play, Search, ShieldAlert, ShieldCheck, Workflow } from 'lucide-react';
import { useLive } from '../../contexts/LiveContext';
import { useAuth } from '../../contexts/AuthContext';
import { useIsPhone } from '../../hooks/useMediaQuery';
import { allGroups, useRunsSummary } from '../shell/useRuns';
import type { BuildHistoryEntry, PipelineInfo } from '../../types/build';
import { Button, IconButton } from '../ui/Button';
import { Kbd } from '../ui/Badge';
import { EnvTag } from '../ui/EnvTag';
import { Modal } from '../ui/Modal';
import { Input } from '../ui/Field';
import { cx } from '../ui/cx';
import { useOpenBlocks } from './PipelineBlock';
import { lastRunLine, stateIcon } from './lastRun';
import { StepIcon } from './status';
import { useRunActions } from './useRunActions';
import { confirmWords } from '../../contexts/safety';
import { formatDistanceToNowStrict } from 'date-fns';

type Item =
  | { kind: 'group'; key: string; path: string; depth: number; count: number; folded: boolean }
  | { kind: 'pipe'; key: string; p: PipelineInfo; depth: number; sub?: string; section?: string };

export function RunPipelineButton() {
  const { pipelines } = useLive();
  const phone = useIsPhone();
  const [open, setOpen] = useState(false);
  const runnable = useMemo(() => pipelines.filter((p) => p.permissions?.canRun !== false), [pipelines]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== 'r' || e.metaKey || e.ctrlKey || e.altKey) return;
      if ((e.target as HTMLElement)?.closest?.('input, textarea, select, [contenteditable="true"], .monaco-editor, [role="dialog"]')) return;
      e.preventDefault();
      setOpen(true);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  if (!runnable.length) return null;
  return (
    <>
      {phone ? (
        <IconButton label="Run a pipeline" tooltip={false} onClick={() => setOpen(true)}><Play className="size-5" /></IconButton>
      ) : (
        <Button variant="primary" icon={<Play className="size-4" />} onClick={() => setOpen(true)}>
          Run pipeline… <Kbd className="ml-1 !border-primary-ink/25 !bg-primary-ink/10 !text-primary-ink">R</Kbd>
        </Button>
      )}
      {open && <RunPicker pipelines={runnable} onClose={() => setOpen(false)} />}
    </>
  );
}

/** "deploy" marked in "FileFreak deploy (dev)". */
function Marked({ text, term }: { text: string; term: string }) {
  if (!term) return <>{text}</>;
  const out: ReactNode[] = [];
  const low = text.toLowerCase();
  let i = 0;
  for (let at = low.indexOf(term, i); at >= 0; at = low.indexOf(term, i)) {
    if (at > i) out.push(text.slice(i, at));
    out.push(<mark key={at} className="rounded-[3px] bg-primary-soft px-px text-primary-hi">{text.slice(at, at + term.length)}</mark>);
    i = at + term.length;
  }
  out.push(text.slice(i));
  return <>{out}</>;
}

function runWords(r: BuildHistoryEntry | undefined) {
  const line = lastRunLine(r);
  if (!r) return { text: 'Never run', tone: 'text-fg-3' };
  const when = formatDistanceToNowStrict(new Date(r.startTime)).replace(/ seconds?/, 's').replace(/ minutes?/, 'm').replace(/ hours?/, 'h').replace(/ days?/, 'd').replace(/ months?/, 'mo').replace(/ years?/, 'y');
  const what = line.state === 'success' ? 'succeeded' : line.text.charAt(0).toLowerCase() + line.text.slice(1);
  return { text: `#${r.buildNumber} ${what} ${line.state === 'running' || line.state === 'approval' ? '' : `${when} ago`}`.trim(), tone: line.state === 'failed' ? 'text-fail' : line.tone === 'text-fg-2' ? 'text-fg-3' : line.tone };
}

function RunPicker({ pipelines, onClose }: { pipelines: PipelineInfo[]; onClose: () => void }) {
  const { history } = useLive();
  const { user } = useAuth();
  const { lastByPipeline } = useRunsSummary();
  const { run } = useRunActions();
  const folded = useOpenBlocks('run-modal-folded');
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const [asking, setAsking] = useState<PipelineInfo | null>(null);
  const list = useRef<HTMLUListElement>(null);
  const term = q.trim().toLowerCase();

  const go = (p: PipelineInfo, confirmed = false) => {
    if (p.requireConfirmation && !confirmed) { setAsking(p); return; }
    onClose();
    void run(p, { open: true, confirmed });
  };

  const items = useMemo<Item[]>(() => {
    const byId = new Map(pipelines.map((p) => [p.id, p]));
    if (term) {
      const hits = pipelines.filter((p) => `${p.appName} ${p.group ?? ''} ${p.environment ?? ''}`.toLowerCase().includes(term))
        .sort((a, b) => (a.group ?? '').localeCompare(b.group ?? '') || a.appName.localeCompare(b.appName));
      let last: string | null = null;
      return hits.map((p) => {
        const section = (p.group ?? '') !== last ? (p.group || 'Ungrouped') : undefined;
        last = p.group ?? '';
        return { kind: 'pipe', key: `s:${p.id}`, p, depth: 0, section, sub: 'run' };
      });
    }
    const out: Item[] = [];
    // The last three pipelines you ran, newest first.
    const recent: PipelineInfo[] = [];
    for (const h of history) {
      if (recent.length >= 3) break;
      if (h.triggeredBy !== user) continue;
      const p = byId.get(h.pipelineId);
      if (p && !recent.includes(p)) recent.push(p);
    }
    recent.forEach((p, i) => out.push({ kind: 'pipe', key: `r:${p.id}`, p, depth: 0, sub: p.group?.split('/').join(' / ') || 'Ungrouped', section: i === 0 ? 'Recent' : undefined }));
    // Then the tree.
    const groups = allGroups(pipelines);
    const count = (g: string) => pipelines.filter((p) => (p.group ?? '') === g || (p.group ?? '').startsWith(`${g}/`)).length;
    let first = true;
    const walk = (g: string, depth: number) => {
      const key = `g:${g}`;
      const isFolded = folded.isOpen(g);
      out.push({ kind: 'group', key, path: g, depth, count: count(g), folded: isFolded });
      if (first) { (out[out.length - 1] as Item & { section?: string }).section = 'All pipelines'; first = false; }
      if (isFolded) return;
      for (const p of pipelines.filter((x) => (x.group ?? '') === g)) out.push({ kind: 'pipe', key: `t:${p.id}`, p, depth: depth + 1 });
      for (const k of groups.filter((x) => x.startsWith(`${g}/`) && !x.slice(g.length + 1).includes('/'))) walk(k, depth + 1);
    };
    for (const g of groups.filter((x) => !x.includes('/'))) walk(g, 0);
    for (const p of pipelines.filter((x) => !x.group)) {
      out.push({ kind: 'pipe', key: `t:${p.id}`, p, depth: 0, section: first ? 'All pipelines' : undefined });
      first = false;
    }
    return out;
  }, [pipelines, term, history, user, folded]);

  // The highlighted row stays in range and in view.
  const cur = Math.min(active, Math.max(0, items.length - 1));
  useEffect(() => {
    list.current?.querySelector<HTMLElement>(`[data-i="${cur}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [cur]);

  const onKey = (e: React.KeyboardEvent) => {
    if (asking) {
      if (e.key === 'Enter') { e.preventDefault(); go(asking, true); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setAsking(null); }
      return;
    }
    const it = items[cur];
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive(Math.min(items.length - 1, cur + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(Math.max(0, cur - 1)); }
    else if (e.key === 'Enter' && it) { e.preventDefault(); if (it.kind === 'pipe') go(it.p); else folded.toggle(it.path); }
    else if (it?.kind === 'group' && (e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !q) {
      const fold = e.key === 'ArrowLeft';
      if (it.folded !== fold) { e.preventDefault(); folded.setAll([it.path], fold); }
    }
  };

  const shown = term ? items.length : pipelines.length;
  let i = -1;
  return (
    <Modal open onClose={onClose} title="Run a pipeline" size="md" icon={<Play />} iconTone="ok" bodyClassName="flex min-h-0 flex-col !p-0"
      footer={asking ? (
        <div className="flex w-full items-center gap-3 rounded-box border border-warn-line bg-warn-soft px-3.5 py-2.5">
          <ShieldAlert className="size-4 shrink-0 text-warn" />
          <span className="min-w-0 flex-1">
            <b className="block truncate text-[13.5px] font-semibold">Run {asking.appName}?</b>
            <span className="block truncate text-[12.5px] text-fg-2" title={confirmWords(asking)}>{confirmWords(asking)}</span>
          </span>
          <Button variant="ghost" onClick={() => setAsking(null)}>Back</Button>
          <Button variant="primary" icon={<Play className="size-4" />} onClick={() => go(asking, true)}>Run it</Button>
        </div>
      ) : (
        <div className="flex w-full items-center gap-3 text-[12px] text-fg-3 max-sm:hidden">
          <span className="flex items-center gap-1.5"><Kbd>↑↓</Kbd>move</span>
          <span className="flex items-center gap-1.5"><Kbd>←→</Kbd>fold</span>
          <span className="flex items-center gap-1.5"><Kbd><CornerDownLeft className="size-3" /></Kbd>run</span>
          <span className="flex items-center gap-1.5"><Kbd>esc</Kbd>close</span>
          <span className="flex-1" />
          <span>{pipelines.length} pipeline{pipelines.length === 1 ? '' : 's'}</span>
        </div>
      )}>
      <div className="px-5 pb-2 pt-1" onKeyDown={onKey}>
        <Input autoFocus leading={<Search />} value={q} onChange={(e) => { setQ(e.target.value); setActive(0); setAsking(null); }} placeholder="Pipeline or group" aria-label="Find a pipeline"
          role="combobox" aria-expanded aria-controls="run-picker-list" aria-activedescendant={items[cur] ? `rp-${cur}` : undefined}
          trailing={term ? <span className="whitespace-nowrap text-[12px] text-fg-3">{shown} of {pipelines.length}</span> : undefined} />
      </div>
      <ul ref={list} id="run-picker-list" role="listbox" aria-label="Pipelines" className="min-h-0 flex-1 overflow-y-auto px-3 pb-3" onKeyDown={onKey}>
        {items.map((it) => {
          i++;
          const idx = i;
          const on = idx === cur;
          const section = 'section' in it ? it.section : undefined;
          const head = section && (
            <li role="presentation" className="flex items-center gap-1.5 px-2 pb-1 pt-3 font-mono text-[10.5px] uppercase tracking-[0.08em] text-fg-3">
              {section === 'Recent' ? <Clock className="size-3" /> : <Folder className="size-3" />}
              {term ? <span className="normal-case tracking-normal">{section.split('/').join(' / ')}</span> : section}
            </li>
          );
          if (it.kind === 'group') {
            const name = it.path.split('/').pop();
            return (<Fragment key={it.key}>{head}
              <li id={`rp-${idx}`} data-i={idx} role="option" aria-selected={on} aria-expanded={!it.folded}
                onMouseMove={() => setActive(idx)} onClick={() => folded.toggle(it.path)}
                style={{ paddingLeft: 8 + it.depth * 28 }}
                className={cx('flex h-9 cursor-pointer items-center gap-2 rounded-box pr-2 text-[13.5px]', on && 'bg-surface-3')}>
                <ChevronRight className={cx('size-4 shrink-0 text-fg-3 transition-transform', !it.folded && 'rotate-90')} />
                {it.folded ? <Folder className="size-4 shrink-0 text-primary-hi" /> : <FolderOpen className="size-4 shrink-0 text-primary-hi" />}
                <b className="truncate font-semibold">{name}</b>
                <span className="rounded-full bg-surface-3 px-1.5 font-mono text-[11px] text-fg-3">{it.count}</span>
              </li>
            </Fragment>);
          }
          const r = lastByPipeline.get(it.p.id);
          const line = lastRunLine(r);
          const two = term ? runWords(r) : it.sub ? { text: it.sub, tone: 'text-fg-3' } : null;
          return (<Fragment key={it.key}>{head}
            <li id={`rp-${idx}`} data-i={idx} role="option" aria-selected={on}
              onMouseMove={() => setActive(idx)} onClick={() => go(it.p)}
              style={{ paddingLeft: it.depth ? 8 + it.depth * 28 : 8 }}
              className={cx('flex cursor-pointer items-center gap-3 rounded-box border pr-2.5', two ? 'min-h-[52px] py-1.5' : 'h-10',
                on ? 'border-line-2 bg-surface-3' : 'border-transparent')}>
              <span className="grid size-7 shrink-0 place-items-center rounded-[7px] border border-line-2 bg-bg-2 text-fg-3"><Workflow className="size-3.5" /></span>
              <span className="min-w-0 flex-1">
                <span className={cx('block truncate text-[14px]', two && 'font-semibold')}><Marked text={it.p.appName} term={term} /></span>
                {two && <span className={cx('block truncate text-[12.5px]', two.tone)}>{two.text}</span>}
              </span>
              {it.p.requireConfirmation && <span className="flex shrink-0 items-center gap-1 text-[12px] text-fg-3 max-sm:hidden"><ShieldCheck className="size-3.5" />asks first</span>}
              {it.p.environment && <EnvTag env={it.p.environment} group={it.p.group} />}
              {!term && r && <StepIcon state={stateIcon(line.state)} size={16} />}
              {on && <Kbd className="max-sm:hidden"><CornerDownLeft className="size-3" /></Kbd>}
            </li>
          </Fragment>);
        })}
        {!items.length && <li className="px-3 py-8 text-center text-[13px] text-fg-3">No pipeline you can run matches “{q}”.</li>}
      </ul>
    </Modal>
  );
}
