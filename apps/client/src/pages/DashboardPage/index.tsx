/**
 * / (Phase 14, f172): the Dashboard. Overview and Runs were two pages saying
 * much the same, so they are one: at the top what needs a person and how
 * things are going (waiting runs, the four numbers, each group's health), and
 * under it every run, newest first, grouped by day, with the search and
 * filters Runs had. Filters live in the URL (?q, ?status, ?group, ?trigger,
 * ?where, ?pipeline), so a filtered view can be linked; /runs?… lands here.
 */
import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Activity, Laptop, Package, Search, Server, ShieldAlert, X } from 'lucide-react';
import { format, isToday, isYesterday } from 'date-fns';
import { useLive } from '../../contexts/LiveContext';
import { usePageChrome } from '../../components/shell/chrome';
import { Page, PageHeader } from '../../components/shell/states';
import { allGroups, sortRuns, useRunsSummary } from '../../components/shell/useRuns';
import { ExpandAll, PipelineBlock, useOpenBlocks } from '../../components/run/PipelineBlock';
import { TRIGGERS, runDot, runState, triggerOf } from '../../components/run/status';
import { GroupPicker } from '../../components/ui/GroupPicker';
import { UNGROUPED, underOf } from '../../lib/groups';
import { RunPipelineButton } from '../../components/run/RunPipelineButton';
import { useRunCommit } from '../../components/run/RunRow';
import { useNow } from '../../components/run/model';
import { formatDurationCompact } from '../../helpers/formatDuration';
import { Input, Select } from '../../components/ui/Field';
import { Segmented } from '../../components/ui/Tabs';
import { Button, buttonClass } from '../../components/ui/Button';
import { Banner, Card, EmptyState, ErrorState, Skeleton } from '../../components/ui/Feedback';
import { cx } from '../../components/ui/cx';
import { useIsPhone } from '../../hooks/useMediaQuery';
import { THIS_COMPUTER, useRunners, useWhere } from '../../hooks/useRunners';
import { GettingStarted } from '../../components/onboarding/GettingStarted';
import type { BuildHistoryEntry } from '../../types/build';

type StatusFilter = 'all' | 'running' | 'approval' | 'failed' | 'success';
const PAGE = 50;
/** By when the run started (2.1.0, f181); All by default. */
const RANGES = [
  { id: '5m', label: '5m', ms: 5 * 60e3 }, { id: '1h', label: '1h', ms: 3600e3 }, { id: '24h', label: '24h', ms: 24 * 3600e3 },
  { id: '1w', label: '1w', ms: 7 * 864e5 }, { id: '1mo', label: '1mo', ms: 30 * 864e5 }, { id: '1y', label: '1y', ms: 365 * 864e5 }, { id: 'all', label: 'All', ms: 0 },
] as const;
type RangeId = typeof RANGES[number]['id'];

function dayOf(iso: string) {
  const d = new Date(iso);
  return isToday(d) ? 'Today' : isYesterday(d) ? 'Yesterday' : format(d, 'EEEE d MMMM');
}

function Stat({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: string }) {
  return (
    <Card className="flex flex-col gap-1 !p-4">
      <span className="text-[12.5px] text-fg-3">{label}</span>
      <span className={cx('font-mono text-[24px] font-semibold tracking-[-0.02em]', tone)}>{value}</span>
      <span className="text-[12px] text-fg-3">{sub ?? ' '}</span>
    </Card>
  );
}

function WaitingBanner({ r }: { r: BuildHistoryEntry }) {
  const c = useRunCommit(r);
  return (
    <Banner tone="warn" title={<>{r.pipelineName} #{r.buildNumber} needs you</>}
      action={<Link to={`/runs/${r.id}`} className={buttonClass('secondary', 'sm')}>Review</Link>}>
      Waiting at “{r.activeStep}”{c ? <> · <span className="font-mono">{c.shortSha}</span> {c.subject}</> : null}
    </Banner>
  );
}

export default function DashboardPage() {
  usePageChrome([{ label: 'Dashboard' }], <RunPipelineButton />);
  const phone = useIsPhone();
  const { history, pipelines, loaded, error, refresh } = useLive();
  const { live, groups, lastByPipeline } = useRunsSummary();
  // Real groups only: pipelines outside any group are not one.
  const groupCount = useMemo(() => new Set(pipelines.map((p) => (p.group ?? '').split('/')[0]).filter(Boolean)).size, [pipelines]);
  const [params, setParams] = useSearchParams();
  const [q, setQ] = useState(params.get('q') ?? '');
  const status = (params.get('status') as StatusFilter) || 'all';
  const groupPaths = useMemo(() => allGroups(pipelines), [pipelines]);
  const hasUngrouped = pipelines.some((p) => !p.group);
  const everyGroup = useMemo(() => [...groupPaths, ...(hasUngrouped ? [UNGROUPED] : [])], [groupPaths, hasUngrouped]);
  // ?groups=A&groups=A/B (several, 2.1.0); ?groups= alone is none; an older ?group=A is A and what is in it.
  const picked: string[] | null = params.has('groups') ? params.getAll('groups').filter((g, _, a) => !(a.length === 1 && g === '-'))
    : params.get('group') ? underOf(everyGroup, params.get('group') === 'Ungrouped' ? UNGROUPED : params.get('group')!) : null;
  const pickedKey = picked ? picked.join('\n') : null;
  const pickedSet = useMemo(() => (pickedKey === null ? null : new Set(pickedKey ? pickedKey.split('\n') : [])), [pickedKey]);
  const setGroups = (v: string[] | null) => {
    const next = new URLSearchParams(params);
    next.delete('group'); next.delete('groups');
    if (v) { if (v.length) v.forEach((g) => next.append('groups', g)); else next.set('groups', '-'); }
    setParams(next, { replace: true });
    setLimit(PAGE);
  };
  const range = (RANGES.some((r) => r.id === params.get('range')) ? params.get('range') : 'all') as RangeId;
  const trigger = params.get('trigger') ?? '';
  // Where a run ran (2.4.4, f203): 'server', or a computer's id. Only once some pipeline runs on
  // a computer, like the place tags; until then every run is on the server.
  const where = useWhere();
  const runners = useRunners(where.show);
  const place = where.show ? params.get('where') ?? '' : '';
  const pipeline = params.get('pipeline') ?? '';
  const [limit, setLimit] = useState(PAGE);
  const setParam = (k: string, v: string) => {
    const next = new URLSearchParams(params);
    if (v && v !== 'all') next.set(k, v); else next.delete(k);
    setParams(next, { replace: true });
    setLimit(PAGE);
  };

  const all = useMemo(() => sortRuns(history), [history]);
  // This computer first, then every other computer by name that has pipelines or runs, then
  // those that were removed, by the name their runs keep: one option for each name, since a
  // computer forgotten and turned on again is a new one under the same name. The server is
  // the last option. An option's value is its computers' ids, joined with commas.
  const places = useMemo(() => {
    if (!where.show) return [];
    const known = runners ? new Map(runners.runners.map((r) => [r.id, r])) : null;
    const ran = new Map<string, string | null>();
    for (const r of all) if (r.runner && !ran.has(r.runner.id)) ran.set(r.runner.id, r.runner.name ?? null);
    const ids = new Set([...ran.keys(), ...(runners?.runners ?? []).filter((r) => r.pipelines.length).map((r) => r.id)]);
    const out = new Map<string, { ids: string[]; here: boolean; gone: boolean; label: string }>();
    for (const id of ids) {
      const gone = !!known && !known.has(id);
      const here = id === where.hereId;
      const name = known?.get(id)?.name ?? ran.get(id) ?? 'A computer';
      const label = here ? THIS_COMPUTER : gone ? `${name} (removed)` : name;
      const key = gone ? `gone:${label}` : id;
      const o = out.get(key);
      if (o) o.ids.push(id); else out.set(key, { ids: [id], here, gone, label });
    }
    return [...out.values()].map((o) => ({ ...o, id: o.ids.join(',') }))
      .sort((a, b) => Number(b.here) - Number(a.here) || Number(a.gone) - Number(b.gone) || a.label.localeCompare(b.label));
  }, [all, runners, where.show, where.hereId]);
  const placeIds = useMemo(() => new Set(place && place !== 'server' ? place.split(',') : []), [place]);
  const counts = useMemo(() => ({
    running: all.filter((r) => r.status === 'running').length,
    approval: all.filter((r) => r.status === 'paused').length,
  }), [all]);

  // Ticks once a minute, so "last 24h" and "7 days" move on while the page stays open.
  const now = useNow(true, 60_000);
  const stats = useMemo(() => {
    const dayAgo = now - 24 * 3600e3;
    const weekAgo = now - 7 * 24 * 3600e3;
    const today = all.filter((r) => Date.parse(r.startTime) > dayAgo);
    const week = all.filter((r) => Date.parse(r.startTime) > weekAgo && ['success', 'failed', 'error'].includes(r.status));
    const ok = week.filter((r) => r.status === 'success');
    const durs = ok.map((r) => r.duration ?? 0).filter(Boolean).sort((a, b) => a - b);
    return {
      today: today.length,
      failedToday: today.filter((r) => runState(r) === 'failed').length,
      rate: week.length ? Math.round((ok.length / week.length) * 100) : null,
      median: durs.length ? durs[Math.floor(durs.length / 2)] : null,
    };
  }, [all, now]);

  const filtered = useMemo(() => {
    const term = q.trim().toLowerCase().replace(/^#/, '');
    const span = RANGES.find((x) => x.id === range)?.ms ?? 0;
    const from = span ? now - span : 0;
    return all.filter((r) => {
      if (from && Date.parse(r.startTime) < from) return false;
      const s = runState(r);
      if (status === 'running' && !(s === 'running' || s === 'starting')) return false;
      if (status === 'approval' && s !== 'approval') return false;
      if (status === 'failed' && !(s === 'failed' || s === 'warning')) return false;
      if (status === 'success' && s !== 'success') return false;
      if (pickedSet && !pickedSet.has((r.group ?? '').split('/').filter(Boolean).join('/'))) return false;
      if (pipeline && r.pipelineId !== pipeline) return false;
      if (trigger && triggerOf(r.triggeredBy, r.triggerVia).kind !== trigger) return false;
      // By where the run ran, not where its pipeline runs now.
      if (place === 'server' ? !!r.runner : place && !(r.runner && placeIds.has(r.runner.id))) return false;
      if (term) {
        const hay = [r.pipelineName, String(r.buildNumber), r.commitSha ?? '', ...(r.commits ?? []).flatMap((c) => [c.sha, c.subject, c.author])].join(' ').toLowerCase();
        if (!hay.includes(term)) return false;
      }
      return true;
    });
  }, [all, q, status, pickedSet, trigger, place, placeIds, pipeline, range, now]);

  const shown = filtered.slice(0, limit);
  const opened = useOpenBlocks('runs');
  const byId = useMemo(() => new Map(pipelines.map((p) => [p.id, p])), [pipelines]);
  const allOpen = shown.length > 0 && shown.every((r) => opened.isOpen(r.id));
  const byDay: [string, BuildHistoryEntry[]][] = [];
  for (const r of shown) {
    const d = dayOf(r.startTime);
    if (byDay.length && byDay[byDay.length - 1][0] === d) byDay[byDay.length - 1][1].push(r);
    else byDay.push([d, [r]]);
  }
  const waiting = all.filter((r) => r.status === 'paused');
  const onlyPipeline = pipeline ? byId.get(pipeline)?.appName ?? all.find((r) => r.pipelineId === pipeline)?.pipelineName ?? pipeline : null;

  if (!loaded) return <Page><div className="space-y-3"><Skeleton className="h-24 w-full" rounded="rounded-card" />{Array.from({ length: 5 }, (_, i) => <Skeleton key={i} className="h-14 w-full" rounded="rounded-box" />)}</div></Page>;

  return (
    <Page>
      {!phone && <PageHeader title="Dashboard" description={`${pipelines.length} pipeline${pipelines.length === 1 ? '' : 's'} in ${groupCount} group${groupCount === 1 ? '' : 's'}.${counts.running ? ` ${counts.running} running.` : ''}${counts.approval ? ` ${counts.approval} waiting for you.` : ''}`} />}

      {/* The hero: what needs a person, then how things are going. */}
      <div className="flex flex-col gap-4">
        {waiting.length > 0 && (
          <div className="flex flex-col gap-2">
            {waiting.slice(0, 3).map((r) => <WaitingBanner key={r.id} r={r} />)}
            {waiting.length > 3 && <button type="button" onClick={() => setParam('status', 'approval')} className="self-start px-1 text-[13px] text-warn hover:underline">{waiting.length - 3} more waiting for you ↓</button>}
          </div>
        )}
        <GettingStarted />
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat label="Running now" value={String(live)} tone={live ? 'text-run' : undefined} sub={waiting.length ? `${waiting.length} waiting for you` : undefined} />
          <Stat label="Runs, last 24h" value={String(stats.today)} sub={stats.failedToday ? `${stats.failedToday} failed` : 'none failed'} />
          <Stat label="Success rate, 7 days" value={stats.rate == null ? '—' : `${stats.rate}%`} tone={stats.rate != null && stats.rate < 80 ? 'text-warn' : undefined} />
          <Stat label="Median successful run" value={stats.median == null ? '—' : formatDurationCompact(stats.median)} sub="last 7 days" />
        </div>
        {groups.length > 0 && (
          // Each group's health, one line each: a click shows its runs below.
          <div className="flex gap-2 overflow-x-auto pb-1 [scrollbar-width:thin]" role="list" aria-label="Groups">
            {groups.map((g) => {
              const ps = pipelines.filter((p) => ((p.group ?? '').split('/')[0] || 'Ungrouped') === g.name);
              const mine = underOf(everyGroup, g.name === 'Ungrouped' ? UNGROUPED : g.name);
              const on = !!picked && picked.length === mine.length && mine.every((x) => pickedSet?.has(x));
              return (
                <button key={g.name} type="button" role="listitem" onClick={() => setGroups(on ? null : mine)} aria-pressed={on}
                  title={on ? `Show every group's runs` : `Show ${g.name}'s runs`}
                  className={cx('flex min-w-[170px] max-w-[240px] flex-1 flex-col gap-2 rounded-box border px-3 py-2.5 text-left transition-colors',
                    on ? 'border-primary-line bg-primary-soft' : 'border-line bg-surface hover:border-line-2')}>
                  <span className="flex w-full items-center gap-2">
                    {g.last === 'approval' ? <ShieldAlert className="size-3.5 shrink-0 text-warn" /> : <span className={cx('size-2 shrink-0 rounded-full', runDot(g.last))} />}
                    <b className="min-w-0 flex-1 truncate text-[13px] font-semibold">{g.name}</b>
                    <span className="font-mono text-[11.5px] text-fg-3">{g.pipelines}</span>
                  </span>
                  <span className="flex w-full gap-[3px]">
                    {ps.map((p) => {
                      const lr = lastByPipeline.get(p.id);
                      const s = lr ? runState(lr) : null;
                      return <span key={p.id} title={`${p.appName}: ${s ?? 'never run'}`} className={cx('h-1.5 flex-1 rounded-full', s ? runDot(s) : 'bg-surface-3')} />;
                    })}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Every run, with the filters. */}
      <section className="mt-7" aria-labelledby="runs-h">
        <h2 id="runs-h" className="mb-3 text-[15px] font-semibold">Runs</h2>
        <div className="mb-4 flex flex-wrap items-center gap-2.5">
          <Input className="min-w-[240px] flex-1" leading={<Search />} value={q}
            onChange={(e) => { setQ(e.target.value); setLimit(PAGE); }}
            onBlur={() => setParam('q', q.trim())}
            placeholder="Pipeline, run number, commit sha or message" aria-label="Search runs" />
          <div className={phone ? '-mx-4 w-[calc(100%+2rem)] overflow-x-auto px-4 [scrollbar-width:none]' : ''}>
            <Segmented label="Status" value={status} onChange={(v) => setParam('status', v)} className={phone ? 'w-max' : undefined}
              items={[
                { id: 'all', label: 'All' },
                { id: 'running', label: <>Running{counts.running ? <span className="ml-1 font-mono text-[11px] text-run">{counts.running}</span> : null}</> },
                { id: 'approval', label: <>Needs you{counts.approval ? <span className="ml-1 font-mono text-[11px] text-warn">{counts.approval}</span> : null}</> },
                { id: 'failed', label: 'Failed' },
                { id: 'success', label: 'Succeeded' },
              ]} />
          </div>
          {everyGroup.length > 0 && <GroupPicker groups={groupPaths} ungrouped={hasUngrouped} value={picked} onChange={setGroups} />}
          <Segmented label="Started within" size="sm" value={range} onChange={(v) => setParam('range', v)} items={RANGES.map((r) => ({ id: r.id, label: r.label }))} />
          <Select aria-label="Trigger" value={trigger} onChange={(e) => setParam('trigger', e.target.value)} className="w-auto">
            <option value="">Any trigger</option>
            {TRIGGERS.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
          </Select>
          {where.show && (
            <Select aria-label="Where it ran" value={place} onChange={(e) => setParam('where', e.target.value)} className="w-auto"
              leading={!place ? undefined : place !== 'server' ? <Laptop /> : where.serverLabel === 'Container' ? <Package /> : <Server />}>
              <option value="">Anywhere</option>
              {places.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
              {place && place !== 'server' && !places.some((p) => p.id === place) && <option value={place}>A computer no longer listed</option>}
              <option value="server">{where.serverLabel}</option>
            </Select>
          )}
          {shown.length > 0 && <ExpandAll allOpen={allOpen} onAll={(o) => opened.setAll(shown.map((r) => r.id), o)} />}
        </div>
        {onlyPipeline && (
          <p className="-mt-1.5 mb-3 flex items-center gap-2 text-[12.5px] text-fg-2">
            Only <b className="font-semibold text-fg">{onlyPipeline}</b>
            <button type="button" onClick={() => setParam('pipeline', '')} className="inline-flex items-center gap-1 text-fg-3 hover:text-fg"><X className="size-3.5" />Show all pipelines</button>
          </p>
        )}

        {error && !history.length ? (
          <ErrorState title="Runs could not be loaded" detail={error} action={<Button onClick={() => void refresh()}>Try again</Button>} />
        ) : filtered.length === 0 ? (
          <Card pad={false}>
            <EmptyState icon={<Activity />} title={all.length ? 'No runs match these filters' : 'Nothing has run yet'} action={all.length ? undefined : <RunPipelineButton />}>
              {all.length ? 'Clear a filter or search for something else.' : 'Runs show up here, live, the moment they start.'}
            </EmptyState>
          </Card>
        ) : (
          <div className="flex flex-col gap-2">
            {byDay.map(([day, runs]) => (
              <section key={day} className="flex flex-col gap-2">
                <h3 className="mt-3 px-1 text-[12.5px] font-semibold text-fg-2 first:mt-0">{day} <span className="font-normal text-fg-3">· {runs.length} run{runs.length === 1 ? '' : 's'}</span></h3>
                {runs.map((r) => <PipelineBlock key={r.id} of="run" pipeline={byId.get(r.pipelineId)} run={r} showGroup open={opened.isOpen(r.id)} onToggle={() => opened.toggle(r.id)} />)}
              </section>
            ))}
          </div>
        )}
        {filtered.length > limit && (
          <div className="mt-4 flex items-center gap-3 text-[12.5px] text-fg-3">
            <Button variant="ghost" onClick={() => setLimit((l) => l + PAGE)}>Load older runs</Button>
            Showing {shown.length} of {filtered.length}
          </div>
        )}
      </section>
    </Page>
  );
}
