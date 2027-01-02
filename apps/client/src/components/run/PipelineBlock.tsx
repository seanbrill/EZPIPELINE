/**
 * A pipeline's run as ONE block, the same on every page (design R2, f157; R8,
 * f164; R11, f167).
 *
 * 2.0.0 drew a run five ways and none of them lined up. This is the one block,
 * used for a pipeline's last run and for any run:
 *
 *  - Closed (the default): two lines above a segmented bar. What it is (name,
 *    number, environment), then what it is doing, in its colour, with the
 *    branch, commit and subject after it, faint (the auto badge, a Zap icon
 *    and the word auto in violet, when a watch started it). R2's seven
 *    columns, chips and pills were too busy to read.
 *  - Open (the chevron, or Expand all): every step as a tile, eight to a row
 *    on desktop. A tile with substeps opens its children in place, level after
 *    level, as deep as they go; a leaf opens the run page there.
 *
 * The time has its own column and the actions a fixed slot, so blocks line up
 * without column names: the state's action (Run, Abort, Approve + Reject,
 * Retry from the failed step), a hairline, Logs, then ⋯ with Settings first.
 * One icon per meaning everywhere: ▶ Run, ■ Abort, ✓ Approve, ✕ Reject (red),
 * ↻ Retry, trash Delete. The whole header opens the run; its buttons and the
 * name do their own thing.
 */
import { useCallback, useState } from 'react';
import type { ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, CalendarDays, Check, ChevronRight, ChevronsDownUp, ChevronsUpDown, Clock, FileText, GitBranch, GitCommitHorizontal, KeyRound, MoreHorizontal, Play, Plug, RotateCcw, Settings, Sparkles, Square, Star, X, Zap } from 'lucide-react';
import { formatDistanceToNowStrict, format, isToday, isYesterday } from 'date-fns';
import type { BuildHistoryEntry, Commit, PipelineInfo } from '../../types/build';
import { formatDurationCompact } from '../../helpers/formatDuration';
import { useLive } from '../../contexts/LiveContext';
import { Button, IconButton } from '../ui/Button';
import { EnvTag } from '../ui/EnvTag';
import { PlaceTag } from '../ui/PlaceTag';
import { Menu } from '../ui/Menu';
import { Popover } from '../ui/Popover';
import { useStarred } from '../../hooks/useStarred';
import type { MenuEntry } from '../ui/Menu';
import { cx } from '../ui/cx';
import { usePipelineMenu } from '../pipeline/PipelineMenu';
import { ApprovalModal } from './ApprovalModal';
import { useRunCommit } from './RunRow';
import { StepZoom } from './StepZoom';
import { StepIcon, STEP_FILL, runState, stepState, triggerOf } from './status';
import { waitingAt, waitingText } from './gates';
import type { RunState, StepState } from './status';
import { aboutTime, branchOf, declaredTiles, runElapsed, runEstimate, stepElapsed, stepStates, tilesFor, useNow, useStepTree } from './model';
import { useRunActions } from './useRunActions';
import { onDemand } from '../../helpers/anytime';

const LIVE: RunState[] = ['running', 'starting', 'approval', 'queued'];
/** A step a finished run never reached: solid and darker than the block, no stripes (2.1.0, f181). */
const NEVER_RAN = 'bg-[#0c0c0e] shadow-[inset_0_0_0_1px_var(--line)]';

/** "Running · step 11 of 20, Roll the API", in the state's colour. */
function statusLine(r: BuildHistoryEntry | undefined, state: RunState | null, planned: number): { text: string; tone: string; title?: string } {
  if (!r || !state) return { text: planned ? `Never run · ${planned} step${planned === 1 ? '' : 's'}` : 'Never run', tone: 'text-fg-3' };
  // Waiting for the computer it runs on (2.4.0, f201 ②): why, and when it stops waiting.
  if (r.runner?.waitingSince && r.status === 'running') {
    const left = Math.max(1, 60 - Math.floor((Date.now() - new Date(r.runner.waitingSince).getTime()) / 60_000));
    return { text: `Waiting · ${r.runner.why ?? `for ${r.runner.name}`}`, tone: 'text-warn', title: `${r.runner.why ?? `Waiting for ${r.runner.name}`}. It starts there when it answers, or stops in ${left} min.` };
  }
  const steps = r.steps.filter((s) => !onDemand(s));
  switch (state) {
    case 'running': {
      const i = steps.findIndex((s) => s.status === 'running');
      return { text: i >= 0 ? `Running · step ${i + 1} of ${steps.length}, ${steps[i].name}` : 'Running', tone: 'text-run' };
    }
    case 'starting': return { text: 'Starting…', tone: 'text-run' };
    case 'queued': return { text: 'Queued', tone: 'text-fg-3' };
    case 'approval': return { text: waitingText(r), tone: 'text-warn' };
    case 'failed': {
      // The step it stopped at, failed or cut off; the reason in full is on hover and on the run page.
      const f = steps.find((s) => stepState(s, r) === 'failed' && !s.continueOnError);
      return { text: f ? `Failed at ${f.name}` : r.error ? `Failed · ${r.error}` : 'Failed', tone: 'text-fail', title: r.error ?? undefined };
    }
    case 'warning': {
      const n = steps.filter((s) => s.status === 'failed' || s.status === 'error').length;
      return { text: `Succeeded · ${n} step${n === 1 ? '' : 's'} allowed to fail`, tone: 'text-warn' };
    }
    case 'aborted': return { text: 'Cancelled', tone: 'text-fg-3' };
    default: {
      // A run that went one way at a switch says which (f189 ④).
      const took = r.steps.filter((s) => s.type === 'switch' && s.path).map((s) => (s.path === 'otherwise' ? 'otherwise' : `the path ${s.path}`));
      return { text: took.length === 1 ? `Succeeded · took ${took[0]}` : 'Succeeded', tone: 'text-fg-3' };
    }
  }
}

/** The round state mark beside the name. */
function StateMark({ state }: { state: RunState | null }) {
  const s: StepState = !state ? 'waiting' : state === 'success' ? 'done' : state === 'warning' ? 'done' : state === 'failed' ? 'failed'
    : state === 'approval' ? 'approval' : state === 'aborted' ? 'aborted' : state === 'queued' ? 'waiting' : 'running';
  return <StepIcon state={s} size={18} className={cx('md:mt-0.5 md:self-start', state === 'warning' && '!bg-warn')} />;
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

function exact(iso: string | undefined) {
  if (!iso) return undefined;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? undefined : `Started ${format(d, 'EEE d MMM yyyy, HH:mm:ss')}`;
}

/**
 * The closed block's bar: one segment per step. The running one fills against
 * its usual length; a gate waiting on someone pulses amber. Hover a segment
 * for its name and time.
 */
function SegmentBar({ r, now, planned }: { r?: BuildHistoryEntry; now: number; planned: number }) {
  if (!r) {
    return (
      <span className="flex h-1.5 flex-1 gap-[3px]" aria-hidden="true">
        {Array.from({ length: Math.max(1, planned) }, (_, i) => <span key={i} className="flex-1 rounded-[2px] border border-dashed border-line-3" />)}
      </span>
    );
  }
  const steps = r.steps.filter((s) => !onDemand(s));
  const states = stepStates(r);
  return (
    <span className="relative z-[1] flex h-1.5 flex-1 gap-[3px]">
      {steps.map((s, i) => {
        const st = states[i];
        const el = stepElapsed(s, now);
        const pct = st === 'running' && s.estimatedDuration && el != null ? Math.min(0.97, el / s.estimatedDuration) : null;
        const when = st === 'running' && el != null
          ? `${formatDurationCompact(el)}${s.estimatedDuration ? ` of about ${formatDurationCompact(s.estimatedDuration)}` : ''}`
          : st === 'approval' ? (s.type === 'approval' ? 'waiting for approval' : 'waiting for you') : el != null ? formatDurationCompact(el) : st === 'skipped' ? 'skipped'
            : (r.status === 'running' || r.status === 'paused') ? `not started${s.estimatedDuration ? ` · usually ${aboutTime(s.estimatedDuration).slice(1)}` : ''}` : 'not run';
        return (
          <span key={i} className="group/seg relative -my-1.5 flex flex-1 py-1.5">
            {st === 'running' ? (
              <span className="relative flex-1 overflow-hidden rounded-[2px] bg-run-soft">
                <span className="tile-sheen absolute inset-y-0 left-0 bg-run" style={{ width: `${pct != null ? Math.max(6, pct * 100) : 40}%` }} />
              </span>
            ) : (
              <span className={cx('flex-1 rounded-[2px]', st === 'waiting' && r.status !== 'running' && r.status !== 'paused'
                ? NEVER_RAN : STEP_FILL[st], st === 'approval' && 'run-attention')} />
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

/**
 * "· [Zap] auto  ⎇ main  34749b8  [3 commits]", faint, after the status, where
 * [Zap] is the lucide Zap icon that marks an auto run. The subjects are behind
 * the button (Phase 14, f168): on hover or click it lists every commit the run
 * took in.
 */
function RunMeta({ r }: { r: BuildHistoryEntry }) {
  const c = useRunCommit(r);
  const branch = branchOf(r.triggeredBy);
  const trig = triggerOf(r.triggeredBy, r.triggerVia, r.triggerLabel);
  const auto = trig.kind === 'auto';
  // A run a person started some other way than the app says how (2.1.0, f181).
  const via = trig.kind === 'assistant' || trig.kind === 'api' || trig.kind === 'mcp' ? trig : null;
  const sha = c?.sha ?? r.commitSha ?? null;
  const commits = r.commits?.length ? r.commits : c ? [c] : [];
  if (!auto && !via && !branch && !sha) return null;
  const ViaIcon = via?.kind === 'assistant' ? Sparkles : via?.kind === 'api' ? KeyRound : Plug;
  return (
    <span className="flex min-w-0 items-center gap-[5px] overflow-hidden text-fg-3">
      <span aria-hidden="true" className="mr-0.5 text-line-3">·</span>
      {auto && (
        <span className="mr-1 inline-flex shrink-0 items-center gap-[3px] font-mono text-[11.5px] text-auto" title={`Started by the watch on ${branch ?? 'a branch'}`}>
          <Zap className="size-3" aria-hidden="true" />auto
        </span>
      )}
      {via && (
        <span className="relative z-[1] mr-1 inline-flex h-[20px] min-w-0 max-w-[13rem] shrink-0 items-center gap-1 rounded-full border border-line-2 px-1.5 text-[11.5px] text-fg-2"
          title={`${trig.who ?? 'Someone'} started it ${via.kind === 'assistant' ? 'from the assistant' : via.kind === 'api' ? `with the API token ${r.triggerLabel ?? ''}` : `through the agent ${r.triggerLabel ?? ''}`}`.trim()}>
          <ViaIcon className="size-3 shrink-0 text-auto" aria-hidden="true" /><span className="truncate">{via.label}</span>
        </span>
      )}
      {branch && <><GitBranch className="size-[13px] shrink-0" aria-hidden="true" /><span className="max-w-[10rem] shrink-0 truncate">{branch}</span></>}
      {sha && <code className="mr-[3px] shrink-0 font-mono text-[11.5px] text-fg-2" title={sha}>{sha.slice(0, 7)}</code>}
      {commits.length > 0 && <CommitsButton commits={commits} />}
    </span>
  );
}

function since(iso: string) {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : formatDistanceToNowStrict(d, { addSuffix: true });
}

/** "3 commits": the run's commits, newest first, on hover or click. */
function CommitsButton({ commits }: { commits: Commit[] }) {
  const n = commits.length;
  return (
    <span className="relative z-[1] shrink-0">
      <Popover width={380} triggerLabel={`${n} commit${n === 1 ? '' : 's'} in this run`}
        triggerClassName="inline-flex h-[22px] items-center gap-1 rounded-full border border-line-2 bg-surface px-2 text-[11.5px] text-fg-2 hover:border-line-3 hover:text-fg aria-expanded:border-line-3 aria-expanded:text-fg"
        trigger={<><GitCommitHorizontal className="size-3.5" aria-hidden="true" />{n} commit{n === 1 ? '' : 's'}</>}>
        <div className="border-b border-line px-3 py-2 text-[12px] font-medium text-fg-2">{n === 1 ? 'The commit in this run' : `${n} commits in this run`}</div>
        <ul className="max-h-[320px] overflow-y-auto py-1">
          {commits.map((c) => (
            <li key={c.sha} className="flex items-start gap-2.5 px-3 py-2">
              <code className="mt-px shrink-0 font-mono text-[11.5px] text-primary-hi" title={c.sha}>{c.shortSha || c.sha.slice(0, 7)}</code>
              <span className="min-w-0 flex-1">
                <span className="block text-[13px] leading-snug text-fg [overflow-wrap:anywhere]">{c.subject || '(no message)'}</span>
                <span className="mt-0.5 block truncate text-[11.5px] text-fg-3">{c.author}{c.date ? ` · ${since(c.date)}` : ''}{c.files != null ? ` · ${c.files} file${c.files === 1 ? '' : 's'}` : ''}</span>
              </span>
            </li>
          ))}
        </ul>
      </Popover>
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
  /** The run page: always open, no chevron; `body` draws the steps. */
  pinned?: boolean;
  /** Replaces the tiles when open (the run page's own zoom, which scopes its log). */
  body?: ReactNode;
  /** Shows the group after the name (lists that mix groups). */
  showGroup?: boolean;
  /** A list of runs (Runs, a pipeline's history): ⋯ also has the run's own entries. */
  of?: 'pipeline' | 'run';
}

export function PipelineBlock({ pipeline: p, run: r, open, onToggle, pinned, body, showGroup, of = 'pipeline' }: PipelineBlockProps) {
  const nav = useNavigate();
  const state = r ? runState(r) : null;
  const live = !!state && LIVE.includes(state);
  const now = useNow(live);
  const el = r ? runElapsed(r, now) : null;
  // What the run usually takes, beside its clock while it goes on (f195 ①).
  const usual = r && live ? runEstimate(r) : null;
  const actions = useRunActions();
  const menu = usePipelineMenu(p, pinned || of === 'run' || !p ? r : undefined);
  const starred = useStarred();
  const isStar = !!p && starred.isStarred('pipeline', p.id);
  const [approving, setApproving] = useState(false);
  const canRun = !!p && p.permissions?.canRun !== false;
  const name = p?.appName ?? r?.pipelineName ?? 'Pipeline';
  const env = p?.environment ?? r?.environment;
  const group = showGroup ? p?.group ?? r?.group : undefined;
  const steps = r ? r.steps.filter((s) => !onDemand(s)) : [];
  const planned = (p?.steps ?? []).filter((s) => !onDemand(s)).length;
  const line = statusLine(r, state, planned);
  // "5/6": the step it is on counts, running or waiting at a gate, like "step 11 of 20".
  const done = r ? stepStates(r).filter((s) => s === 'done' || s === 'running' || s === 'approval').length : 0;
  const failedStep = state === 'failed' ? steps.find((s) => (s.status === 'failed' || s.status === 'error') && !s.continueOnError) : undefined;
  const href = r ? `/runs/${r.id}` : p ? `/pipelines/${encodeURIComponent(p.id)}` : '#';
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();

  const stateAction = (() => {
    if (!canRun || !p) return null;
    if (r && (state === 'running' || state === 'starting')) return <Button size="sm" variant="danger" icon={<Square className="size-3.5" />} onClick={() => void actions.abort(r)}>Abort</Button>;
    // A gate that asks something is answered on its run, under the block (f189); Stop is beside it.
    const asks = r && state === 'approval' ? waitingAt(r) : undefined;
    if (r && asks && asks.type !== 'approval') return (
      <>
        {!pinned && <Button size="sm" variant="primary" icon={<ArrowRight className="size-3.5" />} onClick={() => nav(`/runs/${r.id}`)}>Answer</Button>}
        <Button size="sm" variant="danger" icon={<X className="size-3.5" />} onClick={() => void actions.reject(r)}>Stop</Button>
      </>
    );
    if (r && state === 'approval') return (
      <>
        <Button size="sm" variant="primary" icon={<Check className="size-3.5" />} onClick={() => setApproving(true)}>Approve</Button>
        <Button size="sm" variant="danger" icon={<X className="size-3.5" />} onClick={() => void actions.reject(r)}>Reject</Button>
      </>
    );
    if (failedStep) return (
      <Button size="sm" icon={<RotateCcw className="size-3.5" />} title={`Run ${name} again from “${failedStep.name}”`}
        onClick={() => void actions.run(p, { open: true, fromStep: failedStep.name })}>
        <span className="max-w-[118px] truncate">Retry from {failedStep.name}</span>
      </Button>
    );
    return <Button size="sm" variant={r ? 'secondary' : 'primary'} icon={<Play className={cx('size-3.5', r && 'text-primary')} />} onClick={() => void actions.run(p, { open: true })}>Run</Button>;
  })();

  // ⋯: the pipeline's settings first, then the rest of its menu.
  const items: MenuEntry[] = p
    ? [{ label: 'Pipeline settings', icon: <Settings className="size-4" />, onSelect: () => nav(`/pipelines/${encodeURIComponent(p.id)}/steps`) },
      { label: isStar ? 'Unstar' : 'Star', icon: <Star className="size-4" />, onSelect: () => starred.toggle('pipeline', p.id) },
      ...(menu.items.length ? [{ separator: true } as const, ...menu.items] : [])]
    : menu.items;

  return (
    <div className={cx('relative rounded-card border bg-surface shadow-e1 transition-colors',
      state === 'approval' ? 'border-warn-line shadow-[inset_3px_0_0_var(--warn)]' : 'border-line hover:border-line-2')}>
      <div className="relative">
        {/* The whole header opens the run (or, never run, the pipeline). */}
        {!pinned && <Link to={href} aria-label={r ? `Open ${name} #${r.buildNumber}` : `Open ${name}`} className="absolute inset-0 rounded-[inherit] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary" />}
        {/* Pinned (the run page) has no chevron, so its mark lines up with the tiles below. */}
        <div className={cx('grid grid-cols-[18px_minmax(0,1fr)_auto] items-center gap-x-3.5 gap-y-2.5 px-4 pb-2.5 pt-3 max-md:[&>*]:order-[var(--o,0)] md:pr-3.5',
          pinned ? 'md:grid-cols-[18px_minmax(0,1fr)_104px_auto] md:pl-3.5' : 'md:grid-cols-[20px_18px_minmax(0,1fr)_104px_auto] md:pl-3')}>
          {pinned ? null : (
            <button type="button" onClick={(e) => { stop(e); onToggle?.(); }} aria-expanded={open} aria-label={open ? 'Hide the steps' : 'Show the steps'}
              className={cx('relative z-[1] mt-px grid size-5 place-items-center self-start rounded-[5px] hover:bg-surface-3 hover:text-fg max-md:hidden', open ? 'bg-surface-3 text-fg' : 'text-fg-3')}>
              <ChevronRight className={cx('size-4 transition-transform duration-[var(--dur-fast)]', open && 'rotate-90')} />
            </button>
          )}
          <StateMark state={state} />
          <span className="flex min-w-0 flex-col gap-[3px]">
            <span className="flex min-w-0 items-baseline gap-2 whitespace-nowrap">
              {p ? (
                <Link to={`/pipelines/${encodeURIComponent(p.id)}`} onClick={stop} className="relative z-[1] min-w-0 truncate text-[14.5px] font-semibold hover:underline">{name}</Link>
              ) : <b className="min-w-0 truncate text-[14.5px] font-semibold">{name}</b>}
              {isStar && <Star className="size-3 shrink-0 self-center text-warn" fill="currentColor" aria-label="Starred" />}
              {r && <span className="shrink-0 font-mono text-[12.5px] text-fg-3">#{r.buildNumber}</span>}
              {env && <span className="shrink-0 self-center"><EnvTag env={env} group={p?.group ?? r?.group} /></span>}
              <span className="shrink-0 self-center empty:hidden"><PlaceTag runner={r ? r.runner : p?.runsOn} ran={!!r} compact /></span>
              {group && <span className="min-w-0 truncate text-[12.5px] text-fg-3">{group}</span>}
            </span>
            <span className="flex min-w-0 items-center gap-2.5 whitespace-nowrap text-[12.5px]">
              {/* Shortens before the commit details do: a long reason never runs past the block. */}
              <span className={cx('min-w-0 truncate', line.tone)} title={line.title ?? line.text}>{line.text}</span>
              {r && <RunMeta r={r} />}
            </span>
          </span>
          {/* Lined up with the two lines beside it: how long, then when (f168). */}
          <span className="flex flex-col gap-[3px] max-md:items-end max-md:text-right md:self-start" title={r ? exact(r.startTime) : undefined}>
            {/* One line: "4m30s / ~7m54s" is wider than the column, and runs on into the empty
                start of the actions column rather than breaking at the slash. */}
            <span className="flex h-[21px] items-center gap-1.5 whitespace-nowrap font-mono text-[13px] font-medium text-fg">
              <Clock className="size-3.5 shrink-0 text-fg-3 max-md:hidden" aria-hidden="true" />{el != null ? formatDurationCompact(el) : '—'}
              {usual != null && (
                <span className="font-normal text-fg-3" title={`Usually ${formatDurationCompact(usual)}: what its steps took in its last successful runs. Time at a gate is not counted.`}>
                  / {aboutTime(usual)}
                </span>
              )}
            </span>
            <span className="flex h-[18px] items-center gap-1.5 whitespace-nowrap text-[12px] text-fg-3">
              {r && <CalendarDays className="size-3.5 shrink-0 max-md:hidden" aria-hidden="true" />}{r ? ago(r.startTime, live) : ' '}
            </span>
          </span>
          <span className="relative z-[1] flex items-center justify-end gap-1 max-md:col-span-3 max-md:[--o:4] md:min-w-[236px]" onClick={stop}>
            {stateAction}
            {stateAction && <i aria-hidden="true" className="mx-1 block h-[18px] w-px shrink-0 bg-line-2" />}
            <IconButton size="sm" label={r ? 'Logs' : 'No log yet'} disabled={!r} onClick={() => r && nav(`/runs/${r.id}`)}><FileText className="size-4" /></IconButton>
            {items.length > 0 && <Menu title={name} items={items} trigger={<IconButton size="sm" label="More"><MoreHorizontal className="size-4" /></IconButton>} />}
          </span>
        </div>
        {/* Closed: the whole run in one bar, the full width of the block. */}
        {!open && (
          <div className="flex items-center gap-3 px-4 pb-3.5 md:pl-[78px] md:pr-3.5">
            <SegmentBar r={r} now={now} planned={planned} />
            <span className="w-10 shrink-0 text-right font-mono text-[11.5px] text-fg-3">{r ? `${done}/${steps.length}` : planned ? `0/${planned}` : ''}</span>
          </div>
        )}
      </div>
      {open && (
        <div className="border-t border-line px-3.5 pb-3.5 pt-3">
          {body ?? <BlockSteps p={p} r={r} now={now} />}
          {failedStep && !pinned && <FailureStrip r={r!} step={failedStep} />}
        </div>
      )}
      {r && approving && <ApprovalModal run={r} open onClose={() => setApproving(false)} />}
      {menu.dialogs}
    </div>
  );
}

/**
 * An open block's steps on a list: a tile with substeps opens its children
 * here, level after level; a leaf opens the run page at it, with the log
 * scoped to it. A pipeline that never ran opens the children its YAML
 * declares, all waiting, and a leaf opens its steps in the editor.
 * Mounted only while the block is open, so a closed block fetches nothing.
 */
function BlockSteps({ p, r, now }: { p?: PipelineInfo; r?: BuildHistoryEntry; now: number }) {
  const nav = useNavigate();
  const { onEvent } = useLive();
  const [zoom, setZoom] = useState<string | null>(null);
  const going = !!r && (r.status === 'running' || r.status === 'paused');
  const hasTree = !!r && (going || Object.values(r.substeps ?? {}).some((s) => s.unit == null && s.total > 0));
  const subs = useStepTree(r, p?.steps, onEvent, hasTree);
  const tiles = r ? tilesFor(r, now) : declaredTiles(p?.steps);
  const names = r ? r.steps.map((s) => s.name) : (p?.steps ?? []).map((s) => s.name);
  const leaf = (k: string | null) => {
    if (k === null) return;
    if (!r) { if (p) nav(`/pipelines/${encodeURIComponent(p.id)}/steps`); return; }
    nav(`/runs/${r.id}`, { state: zoom ? { zoom, leaf: k } : { step: Number(k) } });
  };
  if (!tiles.length) return <p className="text-[13px] text-fg-3">{r ? 'This run has no steps to show.' : 'Its steps show here once you can see its YAML.'}</p>;
  return <StepZoom inBlock names={names} now={now} subs={subs} tiles={tiles} zoom={zoom} selected={null} onZoom={setZoom} onSelect={leaf} />;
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

/**
 * Over a list of blocks: its title, if it has one, and Expand all / Collapse
 * all. R2 had column names here too; R11's blocks line up without them.
 */
export function BlockListHeader({ allOpen, onAll, title }: { allOpen: boolean; onAll: (open: boolean) => void; title?: ReactNode }) {
  return (
    <div className="mb-2 flex items-center justify-between gap-3">
      <div className="min-w-0">{title}</div>
      <ExpandAll allOpen={allOpen} onAll={onAll} />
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
