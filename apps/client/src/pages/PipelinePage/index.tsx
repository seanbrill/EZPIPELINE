/**
 * /pipelines/:id/:tab? (design sheet f39, f116; phone f125).
 *
 * History is the run list for this one pipeline, each run a card that opens
 * into v1's step grid, with the commits that have not been deployed yet above
 * it. The other tabs open the pipeline editor until Phase 5 brings them onto
 * this page.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { GitBranch, MoreHorizontal, Play } from 'lucide-react';
import { useLive } from '../../contexts/LiveContext';
import { api } from '../../lib/api';
import { usePageChrome } from '../../components/shell/chrome';
import { Tour } from '../../components/onboarding/Tour';
import { NotFound, Page } from '../../components/shell/states';
import { sortRuns } from '../../components/shell/useRuns';
import { BlockListHeader, PipelineBlock, useOpenBlocks } from '../../components/run/PipelineBlock';
import { useRunActions } from '../../components/run/useRunActions';
import { usePipelineMenu } from '../../components/pipeline/PipelineMenu';
import { groupUrl } from '../../lib/urls';
import { Button } from '../../components/ui/Button';
import { Badge } from '../../components/ui/Badge';
import { EnvTag } from '../../components/ui/EnvTag';
import { PlaceTag } from '../../components/ui/PlaceTag';
import { Tabs } from '../../components/ui/Tabs';
import { Card, EmptyState, Skeleton } from '../../components/ui/Feedback';
import { IconButton } from '../../components/ui/Button';
import { Menu } from '../../components/ui/Menu';
import { EnvPanel } from '../../components/pipeline/EnvPanel';
import { ResourcesPanel } from '../../components/pipeline/ResourcesPanel';
import { SchedulePanel } from '../../components/pipeline/SchedulePanel';
import { WatchesPanel } from '../../components/pipeline/WatchesPanel';
import { PipelineEditor } from '../../components/pipeline/PipelineEditor';
import type { EditorControls, EditorState } from '../../components/pipeline/PipelineEditor';
import { Kbd } from '../../components/ui/Badge';
import VersionsTab from '../../components/pipeline/VersionsTab';
import { useUnsavedGuard } from '../../hooks/useUnsavedGuard';
import type { Commit } from '../../types/build';

type TabId = 'history' | 'steps' | 'environment' | 'resources' | 'schedule' | 'auto-deploy' | 'versions';
const TABS: { id: TabId; label: string }[] = [
  { id: 'history', label: 'History' }, { id: 'steps', label: 'Steps' }, { id: 'environment', label: 'Environment' },
  { id: 'resources', label: 'Resources' }, { id: 'schedule', label: 'Schedule' }, { id: 'auto-deploy', label: 'Auto deploy' }, { id: 'versions', label: 'Versions' },
];

function NotDeployed({ pipelineId }: { pipelineId: string }) {
  const { history } = useLive();
  const [data, setData] = useState<{ commits: Commit[]; branch: string | null; reason?: string } | null>(null);
  const lastSuccess = history.find((h) => h.pipelineId === pipelineId && h.status === 'success')?.id;
  useEffect(() => {
    api<{ commits: Commit[]; branch: string | null; reason?: string }>(`/pipelines/${encodeURIComponent(pipelineId)}/pending-commits`)
      .then(setData).catch(() => setData(null));
  }, [pipelineId, lastSuccess]);
  if (!data || data.reason === 'no-watch' || data.commits.length === 0) return null;
  return (
    <Card className="!p-0">
      <div className="flex items-center gap-2 border-b border-line px-4 py-3 text-[13.5px]">
        <GitBranch className="size-4 text-auto" />
        <b className="font-semibold">{data.commits.length} new commit{data.commits.length === 1 ? '' : 's'} on {data.branch}</b>
        <span className="text-fg-3">not deployed yet</span>
      </div>
      <ul>
        {data.commits.slice(0, 6).map((c) => (
          <li key={c.sha} className="flex items-center gap-3 border-b border-line px-4 py-2 text-[13px] last:border-0">
            <span className="font-mono text-fg-3">{c.shortSha ?? c.sha.slice(0, 7)}</span>
            <span className="min-w-0 flex-1 truncate">{c.subject}</span>
            <span className="text-fg-3 max-sm:hidden">{c.author}</span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

export default function PipelinePage() {
  const { id = '', tab = 'history' } = useParams();
  const nav = useNavigate();
  const { pipelines, history, loaded, refresh } = useLive();
  const { run } = useRunActions();
  const p = pipelines.find((x) => x.id === id);
  const runs = useMemo(() => sortRuns(history.filter((h) => h.pipelineId === id)), [history, id]);
  const opened = useOpenBlocks('runs');
  const menu = usePipelineMenu(p);
  // The Steps editor's state, for the save bar in the top bar.
  const [edit, setEdit] = useState<EditorState>({ dirty: false, changes: 0, canSave: false, saving: false, errors: 0 });
  const controls = useRef<EditorControls | null>(null);
  const onEditState = useCallback((s: EditorState) => setEdit((e) => (JSON.stringify(e) === JSON.stringify(s) ? e : s)), []);
  const guard = useUnsavedGuard(edit.dirty);
  const current = (TABS.some((t) => t.id === tab) ? tab : 'history') as TabId;
  const go = (t: TabId) => void guard(() => nav(`/pipelines/${encodeURIComponent(id)}/${t === 'history' ? '' : t}`));
  const onSteps = current === 'steps';
  const runButtons = p && (
    <div className="flex items-center gap-2">
      {menu.items.length > 0 && <Menu title={p.appName} trigger={<IconButton label="More"><MoreHorizontal className="size-4" /></IconButton>} items={menu.items} />}
      {p.permissions?.canRun !== false && <Button data-tour="run" variant={onSteps ? 'secondary' : 'primary'} icon={<Play className="size-4" />} onClick={() => void run(p, { open: true })}>Run</Button>}
    </div>
  );
  // On Steps the top bar is the file's: what is unsaved, Discard, Save (design R5).
  const saveBar = p && p.permissions?.canEditYaml !== false && (
    <div className="flex items-center gap-3">
      {edit.dirty && <span className="flex items-center gap-1.5 text-[12.5px] text-fg-2 max-sm:hidden"><span className="size-1.5 rounded-full bg-warn" />{edit.changes} unsaved change{edit.changes === 1 ? '' : 's'}</span>}
      {edit.dirty && edit.errors > 0 && <span className="text-[12.5px] text-fail max-sm:hidden">{edit.errors} to fix first</span>}
      {edit.dirty && <Button size="sm" variant="ghost" onClick={() => controls.current?.discard()}>Discard</Button>}
      <Button size="sm" variant="primary" loading={edit.saving} loadingText="Saving…" disabled={!edit.canSave} onClick={() => controls.current?.save()}>
        Save <Kbd className="ml-1 !border-primary-ink/25 !bg-primary-ink/10 !text-primary-ink max-sm:hidden">⌘S</Kbd>
      </Button>
    </div>
  );

  usePageChrome(
    p ? [{ label: 'Pipelines', to: '/pipelines' }, ...(p.group ? [{ label: p.group, to: groupUrl(p.group) }] : []), { label: p.appName }] : [{ label: 'Pipelines', to: '/pipelines' }],
    p ? (onSteps ? saveBar : runButtons) : undefined,
    [p?.id, menu.items, onSteps, edit],
  );

  if (!loaded) return <Page><Skeleton className="h-32 w-full" rounded="rounded-card" /></Page>;
  if (!p) return <NotFound />;
  const shownRuns = runs.slice(0, 60);

  return (
    <Page wide={current === 'steps'}>
      <Tour steps={p.steps?.length ?? 0} />
      <div className="mb-5 flex items-start gap-4">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-[24px] font-semibold tracking-[-0.01em]">{p.appName}</h1>
            {p.environment && <EnvTag env={p.environment} group={p.group} className="!h-[22px]" />}
            <PlaceTag runner={p.runsOn} className="!h-[22px]" />
            {p.version && <Badge className="font-mono">v{p.version}</Badge>}
          </div>
          {p.description && <p className="mt-1 max-w-[70ch] text-[14px] text-fg-2">{p.description}</p>}
          <p className="mt-1 font-mono text-[12px] text-fg-3">{p.id}{p.group ? ` · ${p.group}` : ''}</p>
        </div>
        {/* On Steps the top bar holds Save, so Run moves down here. */}
        {onSteps && runButtons}
      </div>
      <Tabs className="mb-5" value={current} onChange={go}
        items={TABS.map((t) => ({ id: t.id, label: t.label, count: t.id === 'history' ? runs.length : t.id === 'steps' ? p.steps?.length || undefined : undefined }))} />

      {current === 'steps' && (p.filePath
        ? <PipelineEditor pipelineId={p.id} filePath={p.filePath} canEdit={p.permissions?.canEditYaml !== false} onSaved={() => void refresh()} onState={onEditState} controls={controls} />
        : <Card>This pipeline&rsquo;s file could not be found.</Card>)}
      {current === 'environment' && <EnvPanel scope={{ pipeline: p.id }} />}
      {current === 'resources' && <ResourcesPanel scope={{ pipeline: p.id }} />}
      {current === 'schedule' && <SchedulePanel pipelineId={p.id} canEdit={p.permissions?.canRun !== false} />}
      {current === 'auto-deploy' && <WatchesPanel pipelineId={p.id} />}
      {current === 'versions' && <Card><VersionsTab pipelineTarget={p.id} /></Card>}

      {current === 'history' && <div className="flex flex-col gap-3">
        <NotDeployed pipelineId={id} />
        {runs.length === 0 ? (
          <Card pad={false}><EmptyState icon={<Play />} title="This pipeline has not run yet"
            action={p.permissions?.canRun !== false ? <Button variant="primary" icon={<Play className="size-4" />} onClick={() => void run(p, { open: true })}>Run it now</Button> : undefined}>
            Each run appears here with its commit, its steps and its log.
          </EmptyState></Card>
        ) : (
          <div className="flex flex-col gap-2">
            <BlockListHeader allOpen={shownRuns.every((r, i) => opened.isOpen(r.id, i === 0))} onAll={(o) => opened.setAll(shownRuns.map((r) => r.id), o)} />
            {/* The newest run opens unless someone closed it. */}
            {shownRuns.map((r, i) => <PipelineBlock key={r.id} of="run" pipeline={p} run={r} open={opened.isOpen(r.id, i === 0)} onToggle={() => opened.toggle(r.id, i === 0)} />)}
          </div>
        )}
        {runs.length > 60 && <Link to={`/?pipeline=${encodeURIComponent(id)}`} className="text-[13px] text-fg-2 hover:text-fg">All {runs.length} runs →</Link>}
      </div>}
      {menu.dialogs}
    </Page>
  );
}
