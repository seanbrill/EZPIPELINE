/**
 * The assistant, docked (design R9, f165).
 *
 * A panel down the right of the app that pushes the page over instead of
 * floating on it, opened from the top bar or with ⌘J and remembered. The
 * answer streams into one block as it is written; each tool call is a line you
 * can open; a file it changed is a diff, with the way back to the version
 * before. What the page shows (a pipeline, a run) goes with each message, so
 * "this pipeline" means the one on screen. Stop ends an answer at once.
 */
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  ArrowRight, ArrowUp, Bot, Check, ChevronRight, ChevronsRight, CircleX, Copy, FileText, History, Info, MoreHorizontal,
  Play, Plus, Power, ShieldAlert, Sparkles, Square, Workflow, X,
} from 'lucide-react';
import { api } from '../../lib/api';
import { EnvTag } from '../ui/EnvTag';
import { useLive } from '../../contexts/LiveContext';
import { usePreferences } from '../../contexts/PreferencesContext';
import { useToast } from '../../contexts/ToastContext';
import { Kbd } from '../ui/Badge';
import { Spinner } from '../ui/Button';
import { Menu } from '../ui/Menu';
import { cx } from '../ui/cx';
import { yamlLine } from '../pipeline/YamlView';
import { describeChange, diffLines } from './diff';
import { transcript, useAssistant } from './useAssistant';
import type { Item, OnScreen } from './useAssistant';

// ── What is on screen ───────────────────────────────────────────────────────

interface Seen extends OnScreen { key: string; label: string; what: 'pipeline' | 'run' }

function useOnScreen(): Seen | null {
  const { pathname } = useLocation();
  const { pipelines, history } = useLive();
  return useMemo(() => {
    const p = /^\/pipelines\/([^/]+)/.exec(pathname);
    if (p) {
      const id = decodeURIComponent(p[1]);
      const found = pipelines.find((x) => x.id === id);
      return found ? { key: `p:${id}`, pipelineId: id, label: found.appName, what: 'pipeline' } : null;
    }
    const r = /^\/runs\/([^/]+)/.exec(pathname);
    if (r) {
      const id = decodeURIComponent(r[1]);
      const run = history.find((x) => x.id === id);
      return run ? { key: `r:${id}`, runId: id, label: `Run #${run.buildNumber} · ${run.pipelineName}`, what: 'run' } : null;
    }
    return null;
  }, [pathname, pipelines, history]);
}

// ── The pieces of a conversation ────────────────────────────────────────────

function CopyButton({ text, className }: { text: string; className?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button type="button" aria-label={done ? 'Copied' : 'Copy'} title={done ? 'Copied' : 'Copy'}
      className={cx('grid size-6 place-items-center rounded-[6px] text-fg-3 hover:bg-surface-2 hover:text-fg', className)}
      onClick={() => { void navigator.clipboard?.writeText(text); setDone(true); window.setTimeout(() => setDone(false), 1400); }}>
      {done ? <Check className="size-3.5 text-primary-hi" /> : <Copy className="size-3.5" />}
    </button>
  );
}

/** An answer, as Markdown. Links to a path open in the app, as chips. */
const Answer = memo(function Answer({ text, streaming, onLeave }: { text: string; streaming: boolean; onLeave?: () => void }) {
  const nav = useNavigate();
  return (
    <div className={cx('ezp-answer text-[13.5px] leading-[1.65] text-fg', streaming && 'ezp-caret')}>
      <ReactMarkdown remarkPlugins={[remarkGfm]}
        components={{
          p: ({ children }) => <p className="my-2 first:mt-0 last:mb-0">{children}</p>,
          strong: ({ children }) => <strong className="font-semibold text-fg">{children}</strong>,
          ul: ({ children }) => <ul className="my-2 list-disc space-y-1 pl-5 marker:text-fg-3">{children}</ul>,
          ol: ({ children }) => <ol className="my-2 list-decimal space-y-1 pl-5 marker:text-fg-3">{children}</ol>,
          h1: ({ children }) => <p className="mb-1 mt-3 font-semibold">{children}</p>,
          h2: ({ children }) => <p className="mb-1 mt-3 font-semibold">{children}</p>,
          h3: ({ children }) => <p className="mb-1 mt-3 font-semibold">{children}</p>,
          table: ({ children }) => <div className="my-2 overflow-x-auto rounded-[8px] border border-line"><table className="w-full text-[12.5px]">{children}</table></div>,
          th: ({ children }) => <th className="border-b border-line bg-surface-2/60 px-2.5 py-1.5 text-left font-medium text-fg-2">{children}</th>,
          td: ({ children }) => <td className="border-b border-line px-2.5 py-1.5 align-top last:border-0">{children}</td>,
          a: ({ href, children }) => {
            if (href?.startsWith('/')) {
              return (
                <button type="button" onClick={() => { nav(href); onLeave?.(); }}
                  className="my-0.5 mr-1 inline-flex items-center gap-1.5 rounded-full border border-line-2 bg-surface px-3 py-1 align-middle text-[12.5px] font-medium text-fg hover:border-line-3 hover:bg-surface-2">
                  {/^\/runs\//.test(href) || /\/versions/.test(href) ? <FileText className="size-3.5 text-fg-2" /> : null}{children}
                </button>
              );
            }
            return <a href={href} target="_blank" rel="noreferrer noopener" className="text-primary-hi underline decoration-primary-line underline-offset-2 hover:decoration-primary-hi">{children}</a>;
          },
          pre: ({ children }) => <>{children}</>,
          code: ({ className, children }) => {
            const raw = String(children ?? '');
            const lang = /language-([\w-]+)/.exec(className ?? '')?.[1];
            if (!lang && !raw.includes('\n')) {
              return <code className="rounded-[5px] border border-line bg-surface-2 px-[5px] py-[1px] font-mono text-[12px] text-fg">{children}</code>;
            }
            const body = raw.replace(/\n$/, '');
            return (
              <span className="my-2 block overflow-hidden rounded-[8px] border border-line bg-log-bg">
                <span className="flex items-center border-b border-line px-3 py-1">
                  <span className="flex-1 font-mono text-[11px] text-fg-3">{lang ?? 'text'}</span>
                  <CopyButton text={body} />
                </span>
                <code className="block overflow-x-auto whitespace-pre px-3 py-2.5 font-mono text-[12.5px] leading-5 text-log-fg">
                  {lang === 'yaml' || lang === 'yml' ? body.split('\n').map((l, i) => <span key={i} className="block">{yamlLine(l, String(i))}{'​'}</span>) : body}
                </code>
              </span>
            );
          },
        }}>
        {text}
      </ReactMarkdown>
    </div>
  );
});

function ToolLine({ item }: { item: Extract<Item, { kind: 'tool' }> }) {
  const [open, setOpen] = useState(false);
  const can = !!item.detail;
  return (
    <div className={cx('overflow-hidden rounded-[8px] border bg-surface', item.state === 'error' ? 'border-fail-line' : 'border-line')}>
      <button type="button" disabled={!can} aria-expanded={can ? open : undefined} onClick={() => setOpen((o) => !o)}
        className={cx('flex w-full items-center gap-2.5 px-3 py-[7px] text-left', can && 'hover:bg-surface-2/60')}>
        {item.state === 'running' ? <Spinner size={13} className="shrink-0 text-run" />
          : item.state === 'error' ? <CircleX className="size-3.5 shrink-0 text-fail" />
          : <Check className="size-3.5 shrink-0 text-primary-hi" />}
        <span className="shrink-0 font-mono text-[12px] font-medium text-fg">{item.name}</span>
        <span className="min-w-0 flex-1 truncate text-[12px] text-fg-3" title={item.summary}>{item.summary}</span>
        {can && <ChevronRight className={cx('size-3.5 shrink-0 text-fg-3 transition-transform', open && 'rotate-90')} />}
      </button>
      {open && item.detail && (
        <pre className="max-h-56 overflow-auto whitespace-pre-wrap break-words border-t border-line bg-log-bg px-3 py-2 font-mono text-[11.5px] leading-[1.55] text-log-fg">{item.detail}</pre>
      )}
    </div>
  );
}

function DiffCard({ item, onLeave }: { item: Extract<Item, { kind: 'diff' }>; onLeave?: () => void }) {
  const lines = useMemo(() => (item.before || item.after ? diffLines(item.before, item.after) : null), [item.before, item.after]);
  const what = item.before || item.after ? describeChange(item.before, item.after, lines) : 'Too large to show here';
  return (
    <div className="overflow-hidden rounded-[10px] border border-primary-line bg-surface">
      <div className="flex items-baseline gap-2 border-b border-line bg-surface-2/50 px-3 py-2">
        <span className="min-w-0 truncate text-[12.5px] font-semibold" title={item.path}>{item.pipeline ?? item.path}</span>
        <span className="shrink-0 text-[12px] text-fg-3">{what}</span>
      </div>
      {lines ? (
        <div className="max-h-72 overflow-auto bg-log-bg py-1.5 font-mono text-[12px] leading-5">
          {lines.map((l, i) => l.kind === 'fold'
            ? <div key={i} className="px-3 text-[11px] italic text-fg-3">⋯ {l.count} unchanged line{l.count === 1 ? '' : 's'}</div>
            : (
              <div key={i} className={cx('flex whitespace-pre pr-3',
                l.kind === 'add' && 'bg-primary-soft shadow-[inset_2px_0_0_var(--primary)]',
                l.kind === 'del' && 'bg-fail-soft/70 shadow-[inset_2px_0_0_var(--fail)]')}>
                <span aria-hidden className={cx('w-6 shrink-0 select-none text-center', l.kind === 'add' ? 'text-primary-hi' : l.kind === 'del' ? 'text-fail' : 'text-transparent')}>{l.kind === 'add' ? '+' : l.kind === 'del' ? '−' : ' '}</span>
                <span className={cx(l.kind === 'same' && 'opacity-60', l.kind === 'del' && 'line-through decoration-fail/50')}>{yamlLine(l.text, String(i))}{'​'}</span>
              </div>
            ))}
        </div>
      ) : (
        <p className="px-3 py-2.5 text-[12.5px] text-fg-3">{item.path}</p>
      )}
      <div className="flex items-center gap-2 border-t border-line px-3 py-2 text-[12px] text-fg-3">
        <History className="size-3.5 shrink-0" />
        <span className="flex-1">The previous version was backed up</span>
        {item.pipelineId && (
          <Link to={`/pipelines/${encodeURIComponent(item.pipelineId)}/versions`} onClick={onLeave} className="inline-flex items-center gap-1 font-medium text-primary-hi hover:underline">
            Versions<ArrowRight className="size-3.5" />
          </Link>
        )}
      </div>
    </div>
  );
}

/**
 * A run the assistant offers (2.1.0): it started nothing. Run it starts the
 * run as you, recorded as from the assistant; pressing it is the confirmation
 * a pipeline that asks first wants.
 */
function RunCard({ item, onLeave }: { item: Extract<Item, { kind: 'run' }>; onLeave?: () => void }) {
  const toast = useToast();
  const nav = useNavigate();
  const [state, setState] = useState<{ busy?: boolean; buildId?: string; error?: string }>({});
  const go = async () => {
    setState({ busy: true });
    try {
      const r = await api<{ buildId?: string }>('/run-pipeline', { body: { target: item.pipelineId, via: 'assistant', confirmed: true, ...(item.fromStep ? { fromStep: item.fromStep } : {}) } });
      setState({ buildId: r.buildId });
      toast.running(`${item.pipeline} started`, r.buildId ? { action: { label: 'Open', onClick: () => nav(`/runs/${r.buildId}`) } } : undefined);
    } catch (e) { setState({ error: (e as Error).message }); }
  };
  return (
    <div className={cx('overflow-hidden rounded-[10px] border bg-surface', item.requireConfirmation ? 'border-warn-line' : 'border-primary-line')}>
      <div className="flex items-center gap-2.5 px-3 py-2.5">
        <span className="grid size-7 shrink-0 place-items-center rounded-[7px] border border-line-2 bg-bg-2 text-fg-3"><Workflow className="size-3.5" /></span>
        <span className="min-w-0 flex-1">
          <span className="flex min-w-0 items-center gap-1.5">
            <b className="truncate text-[13px] font-semibold">Run {item.pipeline}{item.fromStep ? ` from ${item.fromStep}` : ''}?</b>
            {item.environment && <EnvTag env={item.environment} group={item.group} />}
          </span>
          {item.reason && <span className="block text-[12px] leading-snug text-fg-2">{item.reason}</span>}
        </span>
      </div>
      <div className="flex items-center gap-2 border-t border-line px-3 py-2 text-[12px] text-fg-3">
        {item.requireConfirmation && !state.buildId && <ShieldAlert className="size-3.5 shrink-0 text-warn" />}
        <span className="min-w-0 flex-1">
          {state.error ? <span className="text-fail">{state.error}</span>
            : state.buildId ? 'Started, as you, from the assistant.'
              : item.requireConfirmation ? `${item.confirmMessage ? `${item.confirmMessage.replace(/[.!?]?$/, '.')} ` : 'It asks first: '}Pressing Run it is your yes.` : 'Nothing has started.'}
        </span>
        {state.buildId ? (
          <Link to={`/runs/${state.buildId}`} onClick={onLeave} className="inline-flex items-center gap-1 font-medium text-primary-hi hover:underline">Open the run<ArrowRight className="size-3.5" /></Link>
        ) : (
          <button type="button" disabled={state.busy} onClick={() => void go()}
            className="inline-flex h-7 items-center gap-1.5 rounded-ctl bg-primary px-2.5 text-[12.5px] font-semibold text-primary-ink hover:bg-primary-hi disabled:opacity-60">
            {state.busy ? <Spinner /> : <Play className="size-3.5" />}Run it
          </button>
        )}
      </div>
    </div>
  );
}

function Note({ item }: { item: Extract<Item, { kind: 'note' }> }) {
  return (
    <div className={cx('flex items-start gap-2 rounded-[8px] border px-3 py-2 text-[12.5px] leading-[1.5]',
      item.tone === 'error' ? 'border-fail-line bg-fail-soft/50 text-fg' : 'border-line bg-surface-2/40 text-fg-2')}>
      {item.tone === 'error' ? <CircleX className="mt-[2px] size-3.5 shrink-0 text-fail" />
        : item.tone === 'stopped' ? <Square className="mt-[3px] size-3 shrink-0 text-fg-3" />
        : <Info className="mt-[2px] size-3.5 shrink-0 text-fg-3" />}
      <span className="min-w-0 flex-1">{item.text}</span>
    </div>
  );
}

function Working() {
  return (
    <div className="flex items-center gap-2 py-1 text-[12.5px] text-fg-3" role="status">
      <span className="flex gap-1">{[0, 1, 2].map((i) => <span key={i} className="ezp-dot size-1.5 rounded-full bg-primary" style={{ animationDelay: `${i * 160}ms` }} />)}</span>
      Working…
    </div>
  );
}

// ── The panel ───────────────────────────────────────────────────────────────

const SUGGEST = {
  pipeline: ['Why did its last run fail?', 'Add a step after Build that runs the tests', 'What does this pipeline do, step by step?'],
  run: ['Why did this run fail?', 'Which step took the longest?', 'What changed since the last run that passed?'],
  none: ['Which pipelines failed this week?', 'How do I deploy to a server over SSH?', 'How do approval gates work?'],
};

function Tile({ size = 32 }: { size?: number }) {
  return (
    <span className="grid shrink-0 place-items-center rounded-[9px] bg-primary text-primary-ink" style={{ width: size, height: size }}>
      <Sparkles className="size-[55%]" strokeWidth={2.2} />
    </span>
  );
}

export function AssistantPanel({ open, layout, onClose }: { open: boolean; layout: 'dock' | 'overlay' | 'sheet'; onClose: () => void }) {
  const toast = useToast();
  const nav = useNavigate();
  const { setEnableAI } = usePreferences();
  // Connects the first time it is opened, then stays: closing the panel keeps the conversation.
  const [woke, setWoke] = useState(open);
  useEffect(() => { if (open) setWoke(true); }, [open]);
  const a = useAssistant(woke);
  const seen = useOnScreen();
  const [dropped, setDropped] = useState<string | null>(null);
  const [text, setText] = useState('');
  const box = useRef<HTMLTextAreaElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const onScreen = seen && seen.key !== dropped ? seen : null;
  // Over the page (phone, a narrow window), a link that opens a page puts the panel away.
  const leave = layout === 'dock' ? undefined : onClose;

  // Grow with what is typed, up to a few lines.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = '0px';
    el.style.height = `${Math.min(160, Math.max(30, el.scrollHeight))}px`;
  }, [text, open]);

  useEffect(() => { if (open) requestAnimationFrame(() => box.current?.focus()); }, [open]);

  // Follow the answer down, unless the reader has scrolled up to read.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [a.items, a.busy]);
  const onScroll = () => {
    const el = scroller.current;
    if (el) stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  };

  const submit = useCallback(async (value?: string) => {
    const message = (value ?? text).trim();
    if (!message || a.busy) return;
    stick.current = true;
    const ok = await a.send(message, onScreen ? { pipelineId: onScreen.pipelineId, runId: onScreen.runId } : undefined);
    if (ok && value === undefined) setText('');
  }, [text, a, onScreen]);

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void submit(); }
    else if (e.key === 'Escape' && layout !== 'dock') { e.preventDefault(); onClose(); }
  };

  if (!open) return null;

  const last = a.items[a.items.length - 1];
  const writing = last?.kind === 'text' && last.streaming;
  const blocked = a.availability === 'not-configured' || a.availability === 'unreachable';
  const suggestions = SUGGEST[onScreen?.what ?? 'none'];

  const header = (
    <div className="flex items-center gap-2.5 border-b border-line py-3 pl-4 pr-2.5">
      <Tile />
      <div className="min-w-0 flex-1">
        <div className="text-[14px] font-semibold leading-tight">Assistant</div>
        <div className="truncate text-[12px] text-fg-3">Every change it makes is a step you can see</div>
      </div>
      <button type="button" aria-label="New conversation" title="New conversation" disabled={!a.items.length}
        onClick={() => { void a.reset(); setText(''); box.current?.focus(); }}
        className="grid size-7 place-items-center rounded-ctl text-fg-3 hover:bg-surface-2 hover:text-fg disabled:opacity-40 disabled:hover:bg-transparent">
        <Plus className="size-4" />
      </button>
      <Menu title="Assistant" align="end"
        trigger={<button type="button" aria-label="More" className="grid size-7 place-items-center rounded-ctl text-fg-3 hover:bg-surface-2 hover:text-fg"><MoreHorizontal className="size-4" /></button>}
        items={[
          { label: 'Copy the conversation', icon: <Copy />, onSelect: () => { void navigator.clipboard?.writeText(transcript(a.items)); toast.success('Conversation copied'); } },
          { label: 'New conversation', icon: <Plus />, onSelect: () => { void a.reset(); setText(''); } },
          { separator: true },
          { label: 'Connect another agent…', icon: <Bot />, onSelect: () => nav('/settings/tokens?connect=1') },
          { label: 'Turn the assistant off', icon: <Power />, onSelect: () => { setEnableAI(false); toast.info('Assistant turned off', { description: 'Turn it back on in Settings › Appearance.' }); } },
        ]} />
      <button type="button" aria-label="Close the assistant" title="Close (⌘J)" onClick={onClose}
        className="grid size-7 place-items-center rounded-ctl text-fg-3 hover:bg-surface-2 hover:text-fg">
        {layout === 'sheet' ? <X className="size-4" /> : <ChevronsRight className="size-4" />}
      </button>
    </div>
  );

  const empty = (
    <div className="flex flex-1 flex-col justify-end gap-4 pb-2">
      <div>
        <Tile size={40} />
        <h2 className="mt-3 text-[16px] font-semibold">Ask about your pipelines</h2>
        <p className="mt-1 text-[13px] leading-[1.55] text-fg-2">
          It reads runs and pipeline files, changes steps and sets variables. A file it changes is backed up first, and you see the change here.
        </p>
      </div>
      {blocked ? (
        <div className="rounded-[10px] border border-warn-line bg-warn-soft/50 p-3 text-[12.5px] leading-[1.55] text-fg">
          <div className="mb-1 font-medium">{a.availability === 'not-configured' ? 'It needs an Anthropic API key' : 'The server did not answer'}</div>
          <div className="text-fg-2">{a.reason ?? 'Try again in a moment.'}</div>
          {a.availability === 'unreachable' && <button type="button" onClick={a.checkStatus} className="mt-2 font-medium text-primary-hi hover:underline">Try again</button>}
        </div>
      ) : (
        <div className="flex flex-col gap-1.5">
          {suggestions.map((s) => (
            <button key={s} type="button" onClick={() => void submit(s)} disabled={a.busy}
              className="flex items-center gap-2 rounded-[8px] border border-line bg-surface px-3 py-2 text-left text-[13px] text-fg-2 hover:border-line-3 hover:text-fg">
              <ArrowRight className="size-3.5 shrink-0 text-fg-3" />{s}
            </button>
          ))}
        </div>
      )}
    </div>
  );

  const shell = cx('flex min-h-0 flex-col bg-bg-2',
    layout === 'dock' && 'h-full w-[460px] shrink-0 border-l border-line',
    layout === 'overlay' && 'ezp-panel-in ezp-below-titlebar fixed inset-y-0 right-0 z-40 w-[460px] max-w-[calc(100vw-64px)] border-l border-line shadow-e3',
    layout === 'sheet' && 'ezp-panel-in ezp-below-titlebar fixed inset-0 z-50 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]');

  return (
    <aside className={shell} aria-label="Assistant">
      {header}
      <div ref={scroller} onScroll={onScroll} className="flex min-h-0 flex-1 flex-col overflow-y-auto px-4 py-4">
        {a.items.length === 0 ? empty : (
          <div className="flex flex-col gap-3">
            {a.items.map((x) => {
              switch (x.kind) {
                case 'user': return (
                  <div key={x.id} className="flex justify-end">
                    <div className="max-w-[85%] whitespace-pre-wrap break-words rounded-[12px] rounded-br-[4px] border border-line-2 bg-surface-2 px-3.5 py-2 text-[13.5px] leading-[1.55]">{x.text}</div>
                  </div>
                );
                case 'text': return <Answer key={x.id} text={x.text} streaming={x.streaming} onLeave={leave} />;
                case 'tool': return <ToolLine key={x.id} item={x} />;
                case 'diff': return <DiffCard key={x.id} item={x} onLeave={leave} />;
                case 'run': return <RunCard key={x.id} item={x} onLeave={leave} />;
                case 'note': return <Note key={x.id} item={x} />;
              }
            })}
            {a.busy && !writing && (last?.kind !== 'tool' || last.state !== 'running') && <Working />}
          </div>
        )}
      </div>

      <div className="border-t border-line px-3 pb-3 pt-2.5">
        {onScreen && (
          <div className="mb-2 flex items-center gap-2 px-0.5">
            <span className="inline-flex min-w-0 max-w-[60%] shrink-0 items-center gap-1.5 rounded-full border border-primary-line bg-primary-soft py-0.5 pl-2 pr-1 text-[12px] font-medium text-fg">
              <FileText className="size-3.5 shrink-0 text-primary-hi" />
              <span className="truncate">{onScreen.label}</span>
              <button type="button" aria-label="Leave this out" title="Leave this out" onClick={() => setDropped(onScreen.key)}
                className="grid size-4 place-items-center rounded-full text-fg-3 hover:bg-surface-2 hover:text-fg"><X className="size-3" /></button>
            </span>
            <span className="min-w-0 truncate text-[11.5px] text-fg-3" title={`is on screen, so it knows which ${onScreen.what} you mean`}>is on screen, so it knows which {onScreen.what} you mean</span>
          </div>
        )}
        <div className={cx('rounded-[10px] border bg-surface transition-colors focus-within:border-primary-line', blocked ? 'border-line opacity-60' : 'border-line-2')}>
          <textarea ref={box} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={onKey} rows={1} disabled={blocked}
            placeholder={blocked ? 'The assistant is not available' : 'Ask about a pipeline, a run, or how to do something…'}
            aria-label="Message the assistant"
            className="block w-full resize-none bg-transparent px-3 pb-1 pt-2.5 text-[13.5px] leading-[1.5] text-fg outline-none placeholder:text-fg-3" />
          <div className="flex items-center justify-end px-1.5 pb-1.5">
            {a.busy ? (
              <button type="button" onClick={() => void a.stop()} disabled={a.stopping}
                className="inline-flex h-8 items-center gap-1.5 rounded-[8px] border border-line-2 bg-surface-2 px-3 text-[12.5px] font-medium text-fg hover:border-line-3 disabled:opacity-60">
                {a.stopping ? <Spinner size={12} /> : <Square className="size-3" fill="currentColor" />}{a.stopping ? 'Stopping' : 'Stop'}
              </button>
            ) : (
              <button type="button" aria-label="Send" title="Send (Enter)" onClick={() => void submit()} disabled={!text.trim() || blocked}
                className="grid size-8 place-items-center rounded-[8px] bg-primary text-primary-ink hover:brightness-110 disabled:bg-surface-3 disabled:text-fg-3">
                <ArrowUp className="size-4" strokeWidth={2.4} />
              </button>
            )}
          </div>
        </div>
        <div className="mt-2 flex flex-col gap-0.5 px-0.5 text-[11.5px] text-fg-3">
          <span>Enter sends · Shift+Enter for a new line</span>
          <span>Answers can be wrong: check a change before you run it</span>
        </div>
      </div>
    </aside>
  );
}

/** The top bar's way in: lit while the panel is open. */
export function AssistantButton({ open, onClick, compact }: { open: boolean; onClick: () => void; compact?: boolean }): ReactNode {
  if (compact) {
    return (
      <button type="button" aria-label="Assistant" aria-pressed={open} onClick={onClick}
        className={cx('grid size-11 place-items-center', open ? 'text-primary-hi' : 'text-fg-2')}>
        <Sparkles className="size-5" />
      </button>
    );
  }
  return (
    <button type="button" aria-pressed={open} onClick={onClick} title="Assistant (⌘J)"
      className={cx('inline-flex h-8 items-center gap-2 rounded-ctl border px-2.5 text-[13px] font-medium transition-colors',
        open ? 'border-primary-line bg-primary-soft text-fg' : 'border-line-2 bg-surface text-fg-2 hover:border-line-3 hover:text-fg')}>
      <Sparkles className={cx('size-4', open ? 'text-primary-hi' : 'text-fg-3')} />
      Assistant
      <Kbd className="ml-0.5">⌘J</Kbd>
    </button>
  );
}
