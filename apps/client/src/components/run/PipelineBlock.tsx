/**
 * A pipeline's run as ONE block, the same on every page (design R2, f157; R8, f164).
 *
 * 2.0.0 drew a run five ways (a table row on Overview, a list row on
 * Pipelines, a card on a group, tiles on a pipeline, a row on Runs) and none of
 * them lined up. This is the one block, used for a pipeline's last run and for
 * any run:
 *
 *  - Closed (the default): v1's run card, the whole run in one segmented bar.
 *  - Open (the chevron, or Expand all): every step as a tile, eight to a row on
 *    desktop, every tile in a row the same height.
 *
 * The header is one grid (BLOCK_COLS), so blocks stacked anywhere line up with
 * each other and with BlockListHeader's column names. Actions live on the
 * block, always in the same places: the state's action first (Run, Abort,
 * Approve + Reject, Retry from the failed step), then Logs, Settings and ⋯.
 * The whole header opens the run; its buttons and the name do their own thing.
 */
import { useCallback, useState } from 'react';
import type { ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ChevronRight, ChevronsDownUp, ChevronsUpDown, FileText, MoreHorizontal, Play, RotateCcw, Settings, Square, Check } from 'lucide-react';
import { formatDistanceToNowStrict, format, isToday, isYesterday } from 'date-fns';
import type { BuildHistoryEntry, PipelineInfo } from '../../types/build';
import { formatDurationCompact } from '../../helpers/formatDuration';
import { Button, IconButton } from '../ui/Button';
import { Badge } from '../ui/Badge';
import { Menu } from '../ui/Menu';
import { cx } from '../ui/cx';
import { usePipelineMenu } from '../pipeline/PipelineMenu';
import { ApprovalModal } from './ApprovalModal';
import { CommitChip } from './CommitChip';
import { useRunCommit } from './RunRow';
import { StepGrid } from './StepGrid';
import type { TileModel } from './StepGrid';
import { StepIcon, STEP_FILL, runState, triggerOf } from './status';
import type { RunState, StepState } from './status';
import { branchOf, runElapsed, stepElapsed, stepStates, tilesFor, useNow } from './model';
import { useRunActions } from './useRunActions';

/** chevron | state | pipeline | env | commit and trigger | time | actions */
export const BLOCK_COLS = 'md:grid-cols-[20px_18px_minmax(0,1.1fr)_70px_minmax(0,1.5fr)_78px_250px]';

const LIVE: RunState[] = ['running', 'starting', 'approval', 'queued'];

/** "Running · step 11 of 20, Roll the API", in the state's colour. */
function statusLine(r: BuildHistoryEntry | undefined, state: RunState | null): { text: string; tone: string } {
  if (!r || !state) return { text: 'Never run', tone: 'text-fg-3' };
  const steps = r.steps.filter((s) => s.type !== 'action');
  switch (state) {
    case 'running': {
      const i = steps.findIndex((s) => s.status === 'running');
      return { text: i >= 0 ? `Running · step ${i + 1} of ${steps.length}, ${steps[i].name}` : 'Running', tone: 'text-run' };
    }
    case 'starting': return { text: 'Starting…', tone: 'text-run' };
    case 'queued': return { text: 'Queued', tone: 'text-fg-3' };
    case 'approval': return { text: `Waiting for approval at ${r.activeStep ?? 'a gate'}`, tone: 'text-warn' };
    case 'failed': {
      const f = steps.find((s) => (s.status === 'failed' || s.status === 'error') && !s.continueOnError);
      return { text: f ? `Failed at ${f.name}` : r.error ? `Failed · ${r.error}` : 'Failed', tone: 'text-fail' };
    }
    case 'warning': {
      const n = steps.filter((s) => s.status === 'failed' || s.status === 'error').length;
      return { text: `Succeeded · ${n} step${n === 1 ? '' : 's'} allowed to fail`, tone: 'text-warn' };
    }
    case 'aborted': return { text: 'Cancelled', tone: 'text-fg-3' };
    default: return { text: 'Succeeded', tone: 'text-fg-3' };
  }
}

/** The round state mark in the second column. */
function StateMark({ state }: { state: RunState | null }) {
  const s: StepState = !state ? 'waiting' : state === 'success' ? 'done' : state === 'warning' ? 'done' : state === 'failed' ? 'failed'
    : state === 'approval' ? 'approval' : state === 'aborted' ? 'aborted' : state === 'queued' ? 'waiting' : 'running';
  return <StepIcon state={s} size={18} className={state === 'warning' ? '!bg-warn' : undefined} />;
}

function ago(iso: string | undefined, live: boolean) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  // A run waiting on a gate for days says which day it started, not just the hour.
  if (live) return isToday(d) ? `started ${format(d, 'HH:mm')}` : `since ${Date.now() - d.getTime() < 6 * 86400e3 ? format(d, 'EEE') : format(d, 'd MMM')}`;
  if (Date.now() - d.getTime() < 60_000) return 'just now';
  if (isYesterday(d)) return 'yesterday';
  return `${formatDistanceToNowStrict(d).replace(/ seconds?/, 's').replace(/ minutes?/, 'm').replace(/ hours?/, 'h').replace(/ days?/, 'd').replace(/ months?/, 'mo').replace(/ years?/, 'y')} ago`;
}

/**
 * The closed block's bar: one segment per step. The running one fills against
 * its usual length; a gate waiting on someone pulses amber. Hover a segment
 * for its name and time.
 */
function SegmentBar({ r, now, planned }: { r?: BuildHistoryEntry; now: number; planned: number }) {
  if (!r) {
    return (
      <span className="flex h-1.5 gap-[3px]" aria-hidden="true">
        {Array.from({ length: Math.max(1, planned) }, (_, i) => <span key={i} className="flex-1 rounded-[2px] border border-dashed border-line-3" />)}
      </span>
    );
  }
  const steps = r.steps.filter((s) => s.type !== 'action');
  const states = stepStates(r);
  return (
    <span className="relative z-[1] flex h-1.5 gap-[3px]">
      {steps.map((s, i) => {
        const st = states[i];
        const el = stepElapsed(s, now);
        const pct = st === 'running' && s.estimatedDuration && el != null ? Math.min(0.97, el / s.estimatedDuration) : null;
        const when = st === 'running' && el != null
          ? `${formatDurationCompact(el)}${s.estimatedDuration ? ` of about ${formatDurationCompact(s.estimatedDuration)}` : ''}`
          : st === 'approval' ? 'waiting for approval' : el != null ? formatDurationCompact(el) : st === 'skipped' ? 'skipped' : 'not run';
        return (
          <span key={i} className="group/seg relative -my-1.5 flex flex-1 py-1.5">
            {st === 'running' ? (
              <span className="relative flex-1 overflow-hidden rounded-[2px] bg-run-soft">
                <span className="tile-sheen absolute inset-y-0 left-0 bg-run" style={{ width: `${pct != null ? Math.max(6, pct * 100) : 40}%` }} />
              </span>
            ) : (
              <span className={cx('flex-1 rounded-[2px]', st === 'waiting' && r.status !== 'running' && r.status !== 'paused'
                ? 'bg-[repeating-linear-gradient(135deg,var(--surface-3)_0_3px,transparent_3px_6px)]' : STEP_FILL[st], st === 'approval' && 'run-attention')} />
            )}
            <span role="tooltip" className="pointer-events-none absolute bottom-[calc(100%+4px)] left-1/2 z-30 hidden -translate-x-1/2 whitespace-nowrap rounded-ctl border border-line-2 bg-chrome px-2.5 py-1.5 text-[12px] shadow-e2 group-hover/seg:block">
              <b className="block font-semibold">{i + 1} · {s.name}</b>
              <span className="text-fg-2">{when}</span>
            </span>
          </span>
        );
      })}
    </span>
  );
}

function CommitCell({ r, p }: { r?: BuildHistoryEntry; p?: PipelineInfo }) {
  const c = useRunCommit(r);
  if (!r) {
    return (
      <span className="flex min-w-0 flex-col items-start gap-1.5">
        <span className="truncate text-[13px] text-fg-2">No runs yet. {p?.permissions?.canRun === false ? 'Someone who can run it has to start it.' : 'It runs when you press Run.'}</span>
        <TriggerChip />
      </span>
    );
  }
  const branch = branchOf(r.triggeredBy);
  const sha = c?.sha ?? r.commitSha ?? null;
  return (
    <span className="flex min-w-0 flex-col items-start gap-1.5">
      <span className="flex w-full min-w-0 items-center gap-2">
        {sha ? <span className="relative z-[1] shrink-0"><CommitChip sha={sha} branch={branch} /></span> : null}
        <span className={cx('min-w-0 truncate text-[13px]', c ? 'text-fg-2' : 'text-fg-3')}>
          {c ? c.subject : sha ? 'Resolving commit…' : 'No commit recorded'}
        </span>
      </span>
      <TriggerChip triggeredBy={r.triggeredBy} />
    </span>
  );
}

/** "auto · main" in violet for a watch, "Manual · admin" for a person, "schedule" for a schedule. */
function TriggerChip({ triggeredBy }: { triggeredBy?: string }) {
  if (triggeredBy === undefined) return <span className="inline-flex h-5 items-center rounded-full border border-line-2 px-2 text-[11.5px] text-fg-2">Manual</span>;
  const t = triggerOf(triggeredBy);
  const b = branchOf(triggeredBy);
  return (
    <span className={cx('inline-flex h-5 max-w-full items-center truncate whitespace-nowrap rounded-full border px-2 text-[11.5px]',
      t.kind === 'auto' ? 'border-auto-line bg-auto-soft font-mono text-auto' : 'border-line-2 text-fg-2')}>
      {t.kind === 'auto' ? `auto · ${b ?? 'branch'}` : t.kind === 'schedule' ? 'Schedule' : t.label === 'manual' ? 'Manual' : `Manual · ${t.label}`}
    </span>
  );
}

interface PipelineBlockProps {
  /** The pipeline, for its name, environment, steps and the actions. Absent when it was deleted. */
  pipeline?: PipelineInfo;
  /** The run shown: the pipeline's last run on a list of pipelines, or one run. Absent: never run. */
  run?: BuildHistoryEntry;
  open: boolean;
  onToggle?: () => void;
  /** The run page: always open, no chevron, and the tiles select a step instead of opening the run. */
  pinned?: boolean;
  selected?: string | null;
  onSelectTile?: (key: string) => void;
  onOpenTile?: (key: string) => void;
  /** Replaces the tiles when open (the run page's zoomed-in substeps). */
  body?: ReactNode;
  /** Shows the group under the name (lists that mix groups). */
  showGroup?: boolean;
  /** A list of runs (Runs, a pipeline's history): ⋯ also has the run's own entries. */
  of?: 'pipeline' | 'run';
}

export function PipelineBlock({ pipeline: p, run: r, open, onToggle, pinned, selected, onSelectTile, onOpenTile, body, showGroup, of = 'pipeline' }: PipelineBlockProps) {
  const nav = useNavigate();
  const state = r ? runState(r) : null;
  const live = !!state && LIVE.includes(state);
  const now = useNow(live);
  const el = r ? runElapsed(r, now) : null;
  const actions = useRunActions();
  const menu = usePipelineMenu(p, pinned || of === 'run' || !p ? r : undefined);
  const [approving, setApproving] = useState(false);
  const canRun = !!p && p.permissions?.canRun !== false;
  const name = p?.appName ?? r?.pipelineName ?? 'Pipeline';
  const env = p?.environment ?? r?.environment;
  const line = statusLine(r, state);
  const steps = r ? r.steps.filter((s) => s.type !== 'action') : [];
  const planned = (p?.steps ?? []).filter((s) => s.type !== 'action').length;
  // "5/6": the step it is on counts, running or waiting at a gate, like "step 11 of 20".
  const done = r ? stepStates(r).filter((s) => s === 'done' || s === 'running' || s === 'approval').length : 0;
  const failedStep = state === 'failed' ? steps.find((s) => (s.status === 'failed' || s.status === 'error') && !s.continueOnError) : undefined;
  const href = r ? `/runs/${r.id}` : p ? `/pipelines/${encodeURIComponent(p.id)}` : '#';
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();

  const tiles: TileModel[] = r ? tilesFor(r, now) : (p?.steps ?? []).filter((s) => s.type !== 'action').map((s, i) => ({
    key: String(i), number: String(i + 1).padStart(2, '0'), name: s.name, state: 'waiting' as StepState, time: '—',
  }));

  const stateAction = (() => {
    if (!canRun || !p) return null;
    if (r && (state === 'running' || state === 'starting')) return <Button size="sm" variant="danger" icon={<Square className="size-3.5" />} onClick={() => void actions.abort(r)}>Abort</Button>;
    if (r && state === 'approval') return (
      <>
        <Button size="sm" variant="primary" icon={<Check className="size-3.5" />} onClick={() => setApproving(true)}>Approve</Button>
        <Button size="sm" onClick={() => void actions.reject(r)}>Reject</Button>
      </>
    );
    if (failedStep) return (
      <Button size="sm" icon={<RotateCcw className="size-3.5" />} title={`Run ${name} again from “${failedStep.name}”`}
        onClick={() => void actions.run(p, { open: true, fromStep: failedStep.name })}>
        <span className="max-w-[118px] truncate">Retry from {failedStep.name}</span>
      </Button>
    );
    return <Button size="sm" variant={r ? 'secondary' : 'primary'} icon={<Play className="size-3.5" />} onClick={() => void actions.run(p, { open: true })}>Run</Button>;
  })();

  return (
    <div className={cx('relative rounded-card border bg-surface shadow-e1 transition-colors',
      state === 'approval' ? 'border-warn-line shadow-[inset_3px_0_0_var(--warn)]' : 'border-line hover:border-line-2')}>
      {/* The whole header opens the run (or, never run, the pipeline). */}
      <div className="relative grid grid-cols-[18px_minmax(0,1fr)_auto] items-center gap-x-3.5 gap-y-2.5 px-4 py-3.5 md:gap-x-4 md:px-[18px] max-md:[&>*]:order-[var(--o,0)] md:grid-cols-[20px_18px_minmax(0,1.1fr)_70px_minmax(0,1.5fr)_78px_250px]">
        {!pinned && <Link to={href} aria-label={r ? `Open ${name} #${r.buildNumber}` : `Open ${name}`} className="absolute inset-0 rounded-[inherit] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary" />}
        {pinned ? <span className="max-md:hidden" /> : (
          <button type="button" onClick={(e) => { stop(e); onToggle?.(); }} aria-expanded={open} aria-label={open ? 'Hide the steps' : 'Show the steps'}
            className="relative z-[1] grid size-5 place-items-center rounded-[5px] text-fg-3 hover:bg-surface-3 hover:text-fg max-md:hidden">
            <ChevronRight className={cx('size-4 transition-transform duration-[var(--dur-fast)]', open && 'rotate-90')} />
          </button>
        )}
        <StateMark state={state} />
        <span className="min-w-0">
          <span className="flex min-w-0 items-baseline gap-1.5">
            {p ? (
              <Link to={`/pipelines/${encodeURIComponent(p.id)}`} onClick={stop} className="relative z-[1] truncate text-[14.5px] font-semibold hover:underline">{name}</Link>
            ) : <b className="truncate text-[14.5px] font-semibold">{name}</b>}
            {r && <span className="shrink-0 font-mono text-[12.5px] text-fg-3">#{r.buildNumber}</span>}
            {env && <span className="md:hidden"><EnvTag env={env} /></span>}
          </span>
          <span className={cx('mt-0.5 block truncate text-[12.5px]', line.tone)}>
            {line.text}{showGroup && (p?.group ?? r?.group) ? <span className="text-fg-3"> · {p?.group ?? r?.group}</span> : null}
          </span>
        </span>
        <span className="max-md:hidden">{env ? <EnvTag env={env} /> : null}</span>
        <span className="min-w-0 max-md:col-span-3 max-md:[--o:2]"><CommitCell r={r} p={p} /></span>
        <span className="flex flex-col items-end text-right md:items-start md:text-left">
          <span className={cx('font-mono text-[13px] font-medium', live && 'text-fg')}>{el != null ? formatDurationCompact(el) : '—'}</span>
          <span className="text-[11.5px] text-fg-3">{r ? ago(r.startTime, live) : ''}</span>
        </span>
        <span className="relative z-[1] flex items-center justify-end gap-1.5 max-md:col-span-3 max-md:[--o:4]" onClick={stop}>
          {stateAction}
          <IconButton size="sm" label={r ? 'Logs' : 'No log yet'} disabled={!r} onClick={() => r && nav(`/runs/${r.id}`)}><FileText className="size-4" /></IconButton>
          {p && <IconButton size="sm" label="Pipeline settings" onClick={() => nav(`/pipelines/${encodeURIComponent(p.id)}/steps`)}><Settings className="size-4" /></IconButton>}
          {menu.items.length > 0 && <Menu title={name} items={menu.items} trigger={<IconButton size="sm" label="More"><MoreHorizontal className="size-4" /></IconButton>} />}
        </span>
        {/* Closed: the whole run in one bar, under the pipeline, commit and time columns. */}
        {!open && (
          <>
            <span className="max-md:col-span-3 max-md:[--o:3] md:col-start-3 md:col-end-7"><SegmentBar r={r} now={now} planned={planned} /></span>
            <span className="text-right font-mono text-[11.5px] text-fg-3 max-md:hidden">
              {r ? `${done}/${steps.length}` : `${planned} step${planned === 1 ? '' : 's'}`}
            </span>
          </>
        )}
      </div>
      {open && (
        <div className="border-t border-line px-4 pb-4 pt-3.5 md:pl-[calc(18px+20px+18px+2rem)] md:pr-[18px]">
          {body ?? (
            <StepGrid fixed tiles={tiles} selected={selected}
              onSelect={(k) => (onSelectTile ? onSelectTile(k) : r ? nav(`/runs/${r.id}`, { state: { step: Number(k) } }) : undefined)}
              onOpen={onOpenTile ?? ((k) => r && nav(`/runs/${r.id}`, { state: { step: Number(k) } }))} />
          )}
          {failedStep && !pinned && <FailureStrip r={r!} step={failedStep} />}
        </div>
      )}
      {r && approving && <ApprovalModal run={r} open onClose={() => setApproving(false)} />}
      {menu.dialogs}
    </div>
  );
}

function EnvTag({ env }: { env: string }) {
  const tone = /prod/i.test(env) ? 'warn' : /stag/i.test(env) ? 'run' : 'neutral';
  return <Badge env tone={tone} className={cx('!bg-transparent', tone === 'neutral' && /dev/i.test(env) && 'border-dashed')}>{env}</Badge>;
}

/** An open failed block: why, in two lines, and a way to the log. */
function FailureStrip({ r, step }: { r: BuildHistoryEntry; step: BuildHistoryEntry['steps'][number] }) {
  const f = step.failure;
  const why = !f ? 'failed' : f.signal ? `was stopped by ${f.signal}` : f.exitCode == null ? 'could not start' : `stopped with exit code ${f.exitCode}`;
  const last = (f?.lastLines ?? []).filter((l) => l.trim()).slice(-2);
  return (
    <div className="mt-3 flex items-start gap-3 rounded-box border border-fail-line bg-[color-mix(in_srgb,var(--fail)_7%,var(--surface))] px-4 py-3">
      <StepIcon state="failed" size={18} className="mt-px" />
      <div className="min-w-0 flex-1">
        <p className="text-[13.5px] font-semibold">{step.name} {why}{f?.meaning ? <span className="font-normal text-fg-2"> · {f.meaning}</span> : null}</p>
        {last.length > 0 && <pre className="mt-1 whitespace-pre-wrap break-words font-mono text-[12px] leading-relaxed text-fail">{last.join('\n')}</pre>}
      </div>
      <Link to={`/runs/${r.id}`} className="inline-flex shrink-0 items-center gap-1.5 text-[13px] text-fg-2 hover:text-fg"><FileText className="size-4" />Open the log</Link>
    </div>
  );
}

/* ── A list of blocks ─────────────────────────────────────────────────────── */

const STORE = 'ezp.blocks.open';

/**
 * Which blocks are open, remembered per page kind (`scope`) and key: per
 * pipeline on lists of pipelines, per run on lists of runs. `fallback` is the
 * state of a block nobody has opened or closed (a pipeline's newest run opens).
 */
export function useOpenBlocks(scope: string) {
  const key = `${STORE}.${scope}`;
  const [map, setMap] = useState<Record<string, boolean>>(() => {
    try { return JSON.parse(localStorage.getItem(key) ?? '{}') as Record<string, boolean>; } catch { return {}; }
  });
  const save = useCallback((next: Record<string, boolean>) => {
    // Only the last 400 are kept: a long history should not grow this forever.
    const entries = Object.entries(next).slice(-400);
    const trimmed = Object.fromEntries(entries);
    try { localStorage.setItem(key, JSON.stringify(trimmed)); } catch { /* full or private: in memory only */ }
    return trimmed;
  }, [key]);
  const isOpen = useCallback((k: string, fallback = false) => map[k] ?? fallback, [map]);
  const toggle = useCallback((k: string, fallback = false) => setMap((m) => save({ ...m, [k]: !(m[k] ?? fallback) })), [save]);
  const setAll = useCallback((keys: string[], open: boolean) => setMap((m) => save({ ...m, ...Object.fromEntries(keys.map((k) => [k, open])) })), [save]);
  return { isOpen, toggle, setAll };
}

/** Column names over a list of blocks, and Expand all / Collapse all. */
export function BlockListHeader({ allOpen, onAll, first = 'Pipeline', title }: { allOpen: boolean; onAll: (open: boolean) => void; first?: string; title?: ReactNode }) {
  return (
    <div className="mb-2 flex flex-col gap-2">
      {title !== undefined && (
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">{title}</div>
          <ExpandAll allOpen={allOpen} onAll={onAll} />
        </div>
      )}
      <div className={cx('grid items-end gap-x-4 px-[19px] font-mono text-[10.5px] uppercase tracking-[0.08em] text-fg-3 max-md:hidden', BLOCK_COLS)}>
        <span /><span />
        <span>{first}</span><span>Env</span><span>Commit and trigger</span><span>Time</span>
        <span className="flex items-center justify-end gap-3">{title === undefined && <ExpandAll allOpen={allOpen} onAll={onAll} small />}<span>Actions</span></span>
      </div>
    </div>
  );
}

export function ExpandAll({ allOpen, onAll, small }: { allOpen: boolean; onAll: (open: boolean) => void; small?: boolean }) {
  return small ? (
    <button type="button" onClick={() => onAll(!allOpen)} className="inline-flex items-center gap-1 normal-case tracking-normal text-fg-2 hover:text-fg">
      {allOpen ? <ChevronsDownUp className="size-3.5" /> : <ChevronsUpDown className="size-3.5" />}{allOpen ? 'Collapse all' : 'Expand all'}
    </button>
  ) : (
    <Button size="sm" icon={allOpen ? <ChevronsDownUp className="size-3.5" /> : <ChevronsUpDown className="size-3.5" />} onClick={() => onAll(!allOpen)}>
      {allOpen ? 'Collapse all' : 'Expand all'}
    </Button>
  );
}
