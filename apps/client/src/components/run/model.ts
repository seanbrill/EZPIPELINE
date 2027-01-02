/**
 * Turning a run from the server into what the screens draw.
 */
import { useEffect, useMemo, useState } from 'react';
import type { BuildHistoryEntry, DeclaredStep, RunStep, Substep, SubstepSummary } from '../../types/build';
import { formatDurationCompact } from '../../helpers/formatDuration';
import { api } from '../../lib/api';
import { stepState } from './status';
import { isGate } from './gates';
import { onDemand } from '../../helpers/anytime';
import { EMPTY } from '../../lib/format';
import type { StepState } from './status';
import type { TileModel } from './StepGrid';

/** "git watch main@5ad62f7" → "main". */
export function branchOf(triggeredBy?: string): string | null {
  const m = /git watch\s+([^@\s]+)@/i.exec(triggeredBy ?? '');
  return m ? m[1] : null;
}

/** Re-render every `ms` while `active`. */
export function useNow(active: boolean, ms = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const t = window.setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [active, ms]);
  return now;
}

export function stepStart(s: RunStep): number | null {
  if (s.startedAt) return s.startedAt;
  return s.startTime ? Date.parse(s.startTime) : null;
}

export function stepElapsed(s: RunStep, now: number): number | null {
  if (s.duration != null) return s.duration;
  const st = stepStart(s);
  return st && s.status === 'running' ? now - st : null;
}

export function runElapsed(r: BuildHistoryEntry, now: number): number | null {
  if (r.duration != null && r.status !== 'running' && r.status !== 'paused') return r.duration;
  const st = Date.parse(r.startTime);
  if (Number.isNaN(st)) return null;
  const end = r.endTime ? Date.parse(r.endTime) : now;
  return end - st;
}

/**
 * What a step usually takes, as the screens say it (f195): "~13s". Under ten seconds a tenth
 * would claim a precision a median of ten runs does not have, so whole seconds.
 */
export function aboutTime(ms: number): string {
  return `~${ms < 10_000 ? `${Math.max(1, Math.round(ms / 1000))}s` : formatDurationCompact(ms)}`;
}

const liveRun = (r: BuildHistoryEntry) => r.status === 'running' || r.status === 'paused';

/**
 * What the whole run usually takes (f195 ①): the sum of what each step it will run usually
 * takes. Gates add nothing (their wait is a person's) and neither do steps it skips; null when
 * a command step it runs has no successful run to go on, rather than a sum that is too small.
 */
export function runEstimate(r: BuildHistoryEntry): number | null {
  let sum = 0;
  for (const s of r.steps) {
    if (s.type === 'action' || isGate(s.type) || stepState(s, r) === 'skipped') continue;
    if (!s.estimatedDuration) return null;
    sum += s.estimatedDuration;
  }
  return sum > 0 ? sum : null;
}

/** The run's progress, step by step: an action waiting for a press is not part of it (f206). */
export function stepStates(r: BuildHistoryEntry): StepState[] {
  return r.steps.filter((s) => !onDemand(s)).map((s) => stepState(s, r));
}

/**
 * Every step of a run as a tile. An action step is one too (2.4.5, f206), as it was in 1.x,
 * with its button at the foot: "on demand" and no bar while it waits for a press; with
 * `auto: true`, the state and time of what the run did there.
 */
export function tilesFor(r: BuildHistoryEntry, now: number): TileModel[] {
  return r.steps
    .map((s, i) => ({ s, i }))
    .map(({ s, i }, n) => {
      if (onDemand(s)) {
        return { key: String(i), number: String(n + 1).padStart(2, '0'), name: s.name, state: 'waiting' as StepState, time: 'on demand', kind: 'action' as const, press: { run: r, index: i } };
      }
      const state = stepState(s, r);
      const el = stepElapsed(s, now);
      const sum = r.substeps?.[String(i + 1)];
      const counter = sum?.unit != null || (sum && !sum.total) ? null : sum;
      let progress = state === 'running' && s.estimatedDuration && el != null ? Math.min(0.97, el / s.estimatedDuration) : null;
      // A step that counts its own work ("::ezp progress 3/10 files") says so under its name.
      if (sum && sum.unit != null && sum.total) progress = sum.done / sum.total;
      // What it usually takes (f195): beside the running step's time, and in place of the empty
      // mark on steps the run has not reached yet. Only while the run goes on: after it, the empty
      // mark is the truth.
      const usual = liveRun(r) && s.estimatedDuration && (state === 'running' || state === 'waiting') ? aboutTime(s.estimatedDuration) : undefined;
      return {
        key: String(i),
        number: String(n + 1).padStart(2, '0'),
        name: s.name,
        state,
        usual,
        time: state === 'approval' ? 'needs you' : s.type === 'switch' && s.path ? `→ ${s.path}` : el != null ? formatDurationCompact(el) : state === 'waiting' && !usual ? EMPTY : undefined,
        progress,
        detail: sum && sum.unit != null && state === 'running' ? `${sum.done}/${sum.total} ${sum.unit}` : undefined,
        substeps: counter ? summaryStates(counter) : undefined,
        ...(s.type === 'action' ? { kind: 'action' as const, auto: true, press: { run: r, index: i } } : {}),
      };
    });
}

/** The step a run page should open on: the one running, waiting, or the first failure. */
export function focusStep(r: BuildHistoryEntry): number | null {
  const by = (pred: (s: RunStep) => boolean) => r.steps.findIndex(pred);
  for (const i of [
    by((s) => s.status === 'running'),
    by((s) => isGate(s.type) && r.status === 'paused' && s.name === r.activeStep),
    by((s) => (s.status === 'failed' || s.status === 'error') && !s.continueOnError),
  ]) if (i >= 0) return i;
  return null;
}

/** A summary's counts as one state per substep, in run order: done, failed, running, then not yet. */
function summaryStates(c: SubstepSummary): StepState[] {
  const rest = Math.max(0, c.total - c.done - c.failed - c.running);
  return [
    ...Array<StepState>(c.done).fill('done'),
    ...Array<StepState>(c.failed).fill('failed'),
    ...Array<StepState>(c.running).fill('running'),
    ...Array<StepState>(rest).fill('waiting'),
  ];
}

export function substepState(s: Substep): StepState {
  return s.status === 'success' ? 'done' : s.status === 'failed' ? 'failed' : s.status === 'running' ? 'running' : 'waiting';
}

/** The direct children of a path ("11" or "11.2"), in order. */
export function childrenOf(subs: Substep[], parent: string): Substep[] {
  const depth = parent.split('.').length + 1;
  return subs
    .filter((s) => s.path.startsWith(`${parent}.`) && s.path.split('.').length === depth)
    .sort((a, b) => Number(a.path.split('.').pop()) - Number(b.path.split('.').pop()));
}

export function childTiles(subs: Substep[], parent: string, now: number): TileModel[] {
  return childrenOf(subs, parent).map((c) => {
    const state = substepState(c);
    const kids = childrenOf(subs, c.path);
    const el = c.startedAt != null ? (c.endedAt ?? (state === 'running' ? now : c.startedAt)) - c.startedAt : null;
    return {
      key: c.path,
      number: shortPath(c.path),
      name: c.name,
      state,
      time: el != null && c.startedAt != null ? formatDurationCompact(el) : state === 'waiting' ? 'not run' : undefined,
      progress: c.total ? (c.done ?? 0) / c.total : null,
      detail: c.total && state === 'running' ? `${c.done ?? 0}/${c.total}${c.unit ? ` ${c.unit}` : ''}` : undefined,
      substeps: kids.length ? kids.map(substepState) : undefined,
    };
  });
}

type OnEvent = (fn: (e: { type: string; buildId?: string; data?: unknown }) => void) => () => void;

/** The run's substep tree: fetched once, then kept current from `substep` events. Null: nothing to fetch. */
export function useSubsteps(buildId: string | null, onEvent: OnEvent) {
  const [subs, setSubs] = useState<Substep[]>([]);
  useEffect(() => {
    if (!buildId) return;
    let cancelled = false;
    const early: Substep[] = [];
    let loaded = false;
    const merge = (list: Substep[], s: Substep) => {
      const i = list.findIndex((x) => x.path === s.path);
      if (i < 0) return [...list, s];
      const next = list.slice();
      next[i] = s;
      return next;
    };
    const off = onEvent((e) => {
      if (e.type !== 'substep' || e.buildId !== buildId) return;
      const s = (e.data as { substep?: Substep })?.substep;
      if (!s) return;
      if (!loaded) early.push(s);
      else setSubs((l) => merge(l, s));
    });
    api<{ substeps: Substep[] }>(`/builds/${encodeURIComponent(buildId)}/substeps`)
      .then((r) => {
        if (cancelled) return;
        loaded = true;
        setSubs(early.reduce(merge, r.substeps));
      })
      .catch(() => { loaded = true; });
    return () => { cancelled = true; off(); };
  }, [buildId, onEvent]);
  return buildId ? subs : NONE;
}

const NONE: Substep[] = [];

/**
 * "…3.2.1.1" for a tile deep down: a number keeps its last four parts, so it
 * fits a tile at any depth. The breadcrumb says the rest.
 */
export function shortPath(path: string): string {
  const parts = path.split('.');
  return parts.length > 4 ? `…${parts.slice(-4).join('.')}` : path;
}

/**
 * The substeps a pipeline's YAML declares, as a waiting tree. Paths number the
 * top-level steps the way a run does (every step counts, actions too). A step
 * that contains itself (an alias loop the server refuses) stops there.
 */
export function declaredSubsteps(steps: DeclaredStep[] | undefined, only?: (index: number) => boolean): Substep[] {
  const out: Substep[] = [];
  const walk = (list: unknown, parent: string, inside: Set<object>) => {
    if (!Array.isArray(list)) return;
    list.forEach((c: DeclaredStep | null, j) => {
      if (!c || typeof c !== 'object' || inside.has(c)) return;
      const path = `${parent}.${j + 1}`;
      out.push({ path, name: String(c.name ?? `Step ${j + 1}`), status: 'pending', startedAt: null, endedAt: null, done: null, total: null, unit: null, source: 'yaml' });
      walk(c.steps, path, new Set([...inside, c]));
    });
  };
  (steps ?? []).forEach((s, i) => { if (s && (!only || only(i))) walk(s.steps, String(i + 1), new Set([s])); });
  return out;
}

/** A never-run pipeline's tiles, from its YAML: all waiting, keyed like a run's. An action has no button yet: no run to press it on. */
export function declaredTiles(steps: DeclaredStep[] | undefined): TileModel[] {
  return (steps ?? [])
    .map((s, i) => ({ s, i }))
    .map(({ s, i }, n) => ({
      key: String(i),
      number: String(n + 1).padStart(2, '0'),
      name: s.name,
      state: 'waiting' as StepState,
      time: s.type !== 'action' ? EMPTY : s.auto ? 'by itself' : 'on demand',
      substeps: Array.isArray(s.steps) && s.steps.length ? s.steps.map((): StepState => 'waiting') : undefined,
      ...(s.type === 'action' ? { kind: 'action' as const, auto: s.auto === true } : {}),
    }));
}

/**
 * Everything a block can drill into. A run: its substep tree (fetched when
 * `fetch`), and, while it is going, the children its YAML declares for steps
 * that have not started, so what is left shows before it runs. No run: the
 * pipeline's YAML tree, all waiting.
 */
export function useStepTree(run: BuildHistoryEntry | undefined, declared: DeclaredStep[] | undefined, onEvent: OnEvent, fetch = true): Substep[] {
  const tree = useSubsteps(fetch && run ? run.id : null, onEvent);
  const live = !!run && (run.status === 'running' || run.status === 'paused');
  return useMemo(() => {
    if (!run) return declaredSubsteps(declared);
    if (!live || !declared?.length) return tree;
    // Only where the run and the file agree on the step, and the run has not reported it yet.
    const ahead = declaredSubsteps(declared, (i) => {
      const s = run.steps[i];
      return !!s && s.name === declared[i]?.name && stepState(s, run) === 'waiting' && !tree.some((t) => t.path.startsWith(`${i + 1}.`));
    });
    return ahead.length ? [...tree, ...ahead] : tree;
  }, [run, live, declared, tree]);
}
