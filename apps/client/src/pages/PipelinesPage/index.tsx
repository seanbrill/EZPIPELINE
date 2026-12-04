/**
 * /pipelines (design R3, f158; Phase 14, f168): every pipeline, in its group.
 *
 * Groups nest as a tree: a group shows its own pipelines, then the groups
 * inside it, indented under its chevron on a guide line, so nothing inside a
 * group sits further left than the group itself. The header is quiet: name,
 * count, what needs attention, and a star; what a group shares (variables,
 * files, auto deploy, git credentials) lives in its settings drawer (R4),
 * whose tabs count them. A group folds to one line; folding is remembered.
 * There is one arrangement, by group: the flat list was the Runs page's job.
 *
 * URL: ?group=X shows that group alone, unfolded (old /groups/X links land
 * here). ?settings=<tab> opens the drawer, for ?of=<group> or else ?group.
 * ?new=1 opens New pipeline (in ?in, or ?group when set).
 */
import { useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ChevronRight, ChevronsDownUp, ChevronsUpDown, FileArchive, FolderOpen, FolderPlus, MoreHorizontal, Pencil, Plus, Search, Settings, Star, Trash2, Upload, Workflow, Zap } from 'lucide-react';
import { formatDistanceToNowStrict } from 'date-fns';
import { useLive } from '../../contexts/LiveContext';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import { usePageChrome } from '../../components/shell/chrome';
import { Page, PageHeader } from '../../components/shell/states';
import { allGroups, useRunsSummary } from '../../components/shell/useRuns';
import { PipelineBlock, useOpenBlocks } from '../../components/run/PipelineBlock';
import { runDot, runState } from '../../components/run/status';
import { GroupDrawer } from '../../components/pipeline/GroupDrawer';
import { useGroupSummary } from '../../components/pipeline/useGroupSummary';
import type { GroupSummary } from '../../components/pipeline/useGroupSummary';
import { Button, IconButton } from '../../components/ui/Button';
import { Badge } from '../../components/ui/Badge';
import { Field, Input, Select } from '../../components/ui/Field';
import { Modal } from '../../components/ui/Modal';
import { Menu } from '../../components/ui/Menu';
import type { MenuEntry } from '../../components/ui/Menu';
import { EmptyState, Skeleton } from '../../components/ui/Feedback';
import { cx } from '../../components/ui/cx';
import { api } from '../../lib/api';
import type { GroupTab } from '../../lib/urls';
import { useStarred } from '../../hooks/useStarred';
import { NewPipelineModal } from '../../components/pipeline/NewPipelineModal';
import type { BuildHistoryEntry, PipelineInfo } from '../../types/build';

const UNGROUPED = '';
const TAB_IDS: GroupTab[] = ['environment', 'resources', 'auto-deploy', 'credentials', 'general'];

/** A group in the tree: its own pipelines, then the groups inside it. */
interface Node {
  path: string;
  own: PipelineInfo[];
  /** Its own pipelines that pass the filters. */
  shown: PipelineInfo[];
  kids: Node[];
  /** Every pipeline under it, nested ones included. */
  all: PipelineInfo[];
  /** Something under it passes the filters. */
  visible: boolean;
}

export default function PipelinesPage() {
  const nav = useNavigate();
  const { pipelines, loaded } = useLive();
  const { lastByPipeline } = useRunsSummary();
  const { groups: summary, reload } = useGroupSummary();
  const starred = useStarred();
  const [params, setParams] = useSearchParams();
  const only = params.get('group') ?? '';
  const settingsTab = params.get('settings') as GroupTab | null;
  const drawerGroup = settingsTab && TAB_IDS.includes(settingsTab) ? (params.get('of') ?? only) || null : null;
  const creating = params.get('new') === '1';
  const [q, setQ] = useState('');
  const [env, setEnv] = useState('');
  const [newGroup, setNewGroup] = useState<{ parent: string } | null>(null);
  const opened = useOpenBlocks('pipelines');
  const folded = useOpenBlocks('groups-folded');

  const patch = (set: Record<string, string | null>) => {
    const n = new URLSearchParams(params);
    for (const [k, v] of Object.entries(set)) if (v === null || v === '') n.delete(k); else n.set(k, v);
    setParams(n, { replace: true });
  };
  const openSettings = (g: string, tab: GroupTab = 'environment') => patch({ settings: tab, of: g === only ? null : g });
  const newPipeline = (g?: string) => patch({ new: '1', in: g ?? null });

  usePageChrome(
    only ? [{ label: 'Pipelines', to: '/pipelines' }, { label: only }] : [{ label: 'Pipelines' }],
    <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => newPipeline(only || undefined)}>New pipeline</Button>,
    [only, params.toString()],
  );

  const sum = useMemo(() => new Map((summary ?? []).map((s) => [s.group, s])), [summary]);
  const envs = useMemo(() => [...new Set(pipelines.map((p) => p.environment).filter(Boolean) as string[])].sort(), [pipelines]);
  const groupPaths = useMemo(() => {
    // Every ancestor too, so a group made on disk two levels down still hangs from its parents.
    const out = new Set(allGroups(pipelines));
    for (const s of summary ?? []) { const parts = s.group.split('/'); for (let i = 1; i <= parts.length; i++) out.add(parts.slice(0, i).join('/')); }
    return [...out].sort((a, b) => a.localeCompare(b));
  }, [pipelines, summary]);
  const topCount = new Set(groupPaths.map((g) => g.split('/')[0])).size;

  const term = q.trim().toLowerCase();
  const filtering = !!term || !!env;

  const roots = useMemo(() => {
    const matches = (p: PipelineInfo) => {
      if (env && p.environment !== env) return false;
      if (!term) return true;
      const last = lastByPipeline.get(p.id);
      const c = last?.commits?.[0];
      return `${p.appName} ${p.id} ${p.description ?? ''} ${p.group ?? ''} ${(p.steps ?? []).map((s) => s.name).join(' ')} ${c?.subject ?? ''} ${c?.sha ?? last?.commitSha ?? ''}`.toLowerCase().includes(term);
    };
    const build = (path: string): Node => {
      const own = pipelines.filter((p) => (p.group ?? '') === path);
      const kids = path === UNGROUPED ? [] : groupPaths.filter((g) => g.startsWith(`${path}/`) && !g.slice(path.length + 1).includes('/')).map(build);
      const shown = own.filter(matches);
      return { path, own, shown, kids, all: [...own, ...kids.flatMap((k) => k.all)], visible: shown.length > 0 || kids.some((k) => k.visible) || (!filtering) };
    };
    const tops = only ? [only] : groupPaths.filter((g) => !g.includes('/'));
    const list = tops.map(build);
    if (!only && pipelines.some((p) => !p.group)) list.push(build(UNGROUPED));
    return list.filter((n) => n.visible);
  }, [groupPaths, pipelines, only, term, env, filtering, lastByPipeline]);

  const isFolded = (n: Node) => !filtering && !(only && n.path === only) && folded.isOpen(n.path || '(ungrouped)');
  const foldKey = (n: Node) => n.path || '(ungrouped)';
  // The pipelines shown under a group: its own, then its open subgroups', all the way down.
  const shownUnder = (n: Node): string[] => (isFolded(n) ? [] : [...n.shown.map((p) => p.id), ...n.kids.filter((k) => k.visible).flatMap(shownUnder)]);
  // Every group that folds, at every level (not a group's own page's root). The ones on
  // screen decide the label: Collapse while any of them is open, Expand once all are folded.
  const foldable: string[] = [];
  let anyGroupOpen = false;
  const collect = (n: Node, onScreen: boolean) => {
    if (!(only && n.path === only)) { foldable.push(foldKey(n)); if (onScreen && !folded.isOpen(foldKey(n))) anyGroupOpen = true; }
    n.kids.filter((k) => k.visible).forEach((k) => collect(k, onScreen && !isFolded(n)));
  };
  roots.forEach((n) => collect(n, true));

  const renderNode = (n: Node, depth: number): ReactNode => {
    const fold = isFolded(n);
    const kids = n.kids.filter((k) => k.visible);
    const isRoot = depth === 0;
    const ids = shownUnder(n);
    const pipesOpen = ids.length > 0 && ids.every((id) => opened.isOpen(id));
    return (
      <section key={n.path || '(ungrouped)'} className="flex flex-col gap-2" aria-label={n.path || 'Ungrouped'}>
        <GroupHeader group={n.path} full={isRoot && !!only} node={n} summary={sum.get(n.path)} folded={fold}
          lastOf={(id) => lastByPipeline.get(id)}
          starred={!!n.path && starred.isStarred('group', n.path)}
          onStar={() => starred.toggle('group', n.path)}
          onFold={filtering || (only && n.path === only) ? undefined : () => folded.toggle(n.path || '(ungrouped)')}
          onSettings={(t) => openSettings(n.path, t)}
          onNew={() => newPipeline(n.path || undefined)}
          onSubgroup={() => setNewGroup({ parent: n.path })}
          pipes={ids.length > 0 ? { allOpen: pipesOpen, onAll: (o) => opened.setAll(ids, o) } : undefined} />
        {!fold && (
          <div className="ml-[9px] flex flex-col gap-2 border-l border-line pl-[19px]">
            {n.shown.map((p) => (
              <PipelineBlock key={p.id} pipeline={p} run={lastByPipeline.get(p.id)} open={opened.isOpen(p.id)} onToggle={() => opened.toggle(p.id)} />
            ))}
            {n.own.length === 0 && kids.length === 0 && n.path && (
              <button type="button" onClick={() => newPipeline(n.path)}
                className="flex items-center gap-2 rounded-card border border-dashed border-line-2 px-5 py-3.5 text-left text-[13.5px] text-fg-2 hover:border-primary-line hover:text-fg">
                <Plus className="size-4 text-primary-hi" />No pipelines in {n.path.split('/').pop()} yet. <span className="text-primary-hi">New pipeline</span>
              </button>
            )}
            {kids.length > 0 && <div className={cx('flex flex-col gap-4', (n.shown.length > 0 || n.own.length > 0) && 'mt-2')}>{kids.map((k) => renderNode(k, depth + 1))}</div>}
          </div>
        )}
      </section>
    );
  };

  return (
    <Page>
      <PageHeader
        title={only ? only.split('/').join(' / ') : 'Pipelines'}
        description={only
          ? <Link to="/pipelines" className="hover:text-fg">← All pipelines</Link>
          : `${pipelines.length} pipeline${pipelines.length === 1 ? '' : 's'} in ${topCount} group${topCount === 1 ? '' : 's'}. A group shares its environment, files, auto deploy and git credentials with every pipeline in it.`}
        actions={<>
          <Button icon={<Upload className="size-4" />} onClick={() => nav(only ? `/import?into=${encodeURIComponent(only)}` : '/import')}>Import</Button>
          <Button icon={<FolderPlus className="size-4" />} onClick={() => setNewGroup({ parent: only })}>{only ? 'New subgroup' : 'New group'}</Button>
        </>}
      />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Input className="min-w-[220px] flex-1 basis-64 md:max-w-[320px]" leading={<Search />} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter by name, step or commit" aria-label="Filter pipelines" />
        {!only && groupPaths.length > 0 && (
          <Select className="!w-auto" value="" onChange={(e) => e.target.value && patch({ group: e.target.value })} aria-label="Group">
            <option value="">Group: All</option>
            {groupPaths.map((g) => <option key={g} value={g}>{g}</option>)}
          </Select>
        )}
        {envs.length > 0 && (
          <Select className="!w-auto" value={env} onChange={(e) => setEnv(e.target.value)} aria-label="Environment">
            <option value="">Environment: All</option>
            {envs.map((e) => <option key={e} value={e}>{e}</option>)}
          </Select>
        )}
        <span className="flex-1" />
        {/* Groups only; each group's header opens and closes its own pipelines (f176). */}
        {!filtering && foldable.length > 0 && (
          <Button size="sm" icon={anyGroupOpen ? <ChevronsDownUp className="size-3.5" /> : <ChevronsUpDown className="size-3.5" />} onClick={() => folded.setAll(foldable, anyGroupOpen)}>
            {anyGroupOpen ? 'Collapse all groups' : 'Expand all groups'}
          </Button>
        )}
      </div>

      {!loaded ? (
        <div className="space-y-2">{[1, 2, 3].map((i) => <Skeleton key={i} className="h-20 w-full" rounded="rounded-card" />)}</div>
      ) : pipelines.length === 0 && groupPaths.length === 0 ? (
        <EmptyState icon={<Workflow />} title="No pipelines yet"
          action={<div className="flex flex-wrap justify-center gap-2"><Button variant="primary" icon={<Plus className="size-4" />} onClick={() => newPipeline()}>New pipeline</Button><Button onClick={() => nav('/import')}>Import a bundle</Button></div>}>
          Write one in YAML, start from a template, or bring pipelines, groups and their settings from another EZPipeline in one .ezp file.
        </EmptyState>
      ) : roots.length === 0 ? (
        <EmptyState icon={<Search />} title="No pipeline matches" action={<Button onClick={() => { setQ(''); setEnv(''); }}>Clear the filters</Button>}>
          Searched names, step names and the last run&rsquo;s commit.
        </EmptyState>
      ) : (
        <div className="flex flex-col gap-5">
          {roots.map((n) => renderNode(n, 0))}
          {!only && !filtering && (
            <button type="button" onClick={() => setNewGroup({ parent: '' })}
              className="flex flex-wrap items-center gap-x-2.5 gap-y-1 rounded-card border border-dashed border-line-2 px-5 py-4 text-left text-[13.5px] hover:border-primary-line">
              <FolderPlus className="size-4 text-primary-hi" /><b className="font-semibold">New group</b>
              <span className="text-fg-3">A folder of pipelines that share environment, files, auto deploy and git credentials.</span>
            </button>
          )}
        </div>
      )}

      <GroupDrawer group={drawerGroup} tab={settingsTab ?? 'environment'} summary={drawerGroup ? sum.get(drawerGroup) : undefined}
        onTab={(t) => patch({ settings: t })}
        onClose={() => { patch({ settings: null, of: null }); reload(); }}
        onMoved={(to) => {
          reload();
          if (drawerGroup) starred.rename(drawerGroup, to);
          // Renamed: stay on its General tab under the new name. Deleted: close.
          if (!to) patch({ settings: null, of: null, group: only === drawerGroup ? null : only });
          else if (only === drawerGroup) patch({ group: to, of: null });
          else patch({ of: to });
        }}
        onNewSubgroup={(parent) => setNewGroup({ parent })}
        onChanged={reload} />
      {newGroup && <NewGroupModal parent={newGroup.parent} groups={groupPaths} onClose={() => setNewGroup(null)}
        onMade={(g) => { setNewGroup(null); reload(); folded.setAll([g, ...g.split('/').map((_, i, a) => a.slice(0, i + 1).join('/'))], false); }} />}
      <NewPipelineModal open={creating} onClose={() => patch({ new: null, in: null })} onCreated={reload} groups={groupPaths} defaultGroup={params.get('in') ?? (only || undefined)} />
    </Page>
  );
}

/* ── A group's header ─────────────────────────────────────────────────────── */

function FoldedSummary({ pipelines, lastOf }: { pipelines: PipelineInfo[]; lastOf: (id: string) => BuildHistoryEntry | undefined }) {
  const lasts = pipelines.map((p) => lastOf(p.id));
  const newest = lasts.filter((r): r is BuildHistoryEntry => !!r).sort((a, b) => b.startTime.localeCompare(a.startTime))[0];
  return (
    <span className="flex min-w-0 items-center gap-2 text-[12.5px] text-fg-3">
      <span className="flex gap-1">{lasts.slice(0, 12).map((r, i) => <span key={i} title={pipelines[i].appName} className={cx('size-2 rounded-full', runDot(r ? runState(r) : null))} />)}</span>
      <span className="truncate max-sm:hidden">{newest ? `last run ${formatDistanceToNowStrict(new Date(newest.startTime))} ago` : 'never run'}</span>
    </span>
  );
}

function GroupHeader({ group, full, node, summary, folded, lastOf, starred, onStar, onFold, onSettings, onNew, onSubgroup, pipes }: {
  group: string; full: boolean; node: Node; summary?: GroupSummary; folded: boolean;
  lastOf: (id: string) => BuildHistoryEntry | undefined;
  starred: boolean; onStar: () => void;
  onFold?: () => void; onSettings: (t: GroupTab) => void; onNew: () => void; onSubgroup: () => void;
  /** Every pipeline shown under this group, open or closed together. Absent while it is folded. */
  pipes?: { allOpen: boolean; onAll: (open: boolean) => void };
}) {
  const nav = useNavigate();
  const { isAdmin } = useAuth();
  // Folded, it speaks for everything inside it; open, each group for its own.
  const counted = folded ? node.all : node.own;
  const states = counted.map((p) => { const r = lastOf(p.id); return r ? runState(r) : null; });
  const running = states.filter((s) => s === 'running' || s === 'starting').length;
  const waiting = states.filter((s) => s === 'approval').length;
  const failed = states.filter((s) => s === 'failed').length;
  const parts = group.split('/');
  const name = parts[parts.length - 1];
  const canWrite = summary?.canWrite ?? node.own.some((p) => p.permissions?.canEditYaml !== false);
  const watches = summary?.watches ?? [];

  const chevron = onFold ? (
    <button type="button" onClick={onFold} aria-expanded={!folded} aria-label={folded ? `Show ${name || 'Ungrouped'}` : `Fold ${name || 'Ungrouped'}`}
      className="grid size-5 shrink-0 place-items-center rounded-[5px] text-fg-3 hover:bg-surface-3 hover:text-fg">
      <ChevronRight className={cx('size-4 transition-transform duration-[var(--dur-fast)]', !folded && 'rotate-90')} />
    </button>
  ) : <span className="w-5 shrink-0" />;

  const pipesLabel = pipes?.allOpen ? 'Collapse pipelines' : 'Expand pipelines';
  const pipesButton = pipes && (
    <Button size="sm" variant="ghost" icon={pipes.allOpen ? <ChevronsDownUp className="size-3.5" /> : <ChevronsUpDown className="size-3.5" />}
      onClick={() => pipes.onAll(!pipes.allOpen)} aria-label={`${pipesLabel} in ${name || 'Ungrouped'}`} title={pipesLabel}>
      <span className="max-sm:hidden">{pipesLabel}</span>
    </Button>
  );

  if (!group) {
    return (
      <div className="flex min-h-8 flex-wrap items-center gap-x-2.5 gap-y-1">
        {chevron}
        <span className="grid size-7 place-items-center rounded-[7px] border border-line-2 bg-surface-2 text-fg-3"><Workflow className="size-3.5" /></span>
        <b className="text-[15px] font-semibold">Ungrouped</b>
        <span className="rounded-full bg-surface-3 px-1.5 font-mono text-[11px] text-fg-3">{node.own.length}</span>
        {folded ? <FoldedSummary pipelines={node.own} lastOf={lastOf} /> : <span className="text-[12.5px] text-fg-3 max-md:hidden">App-wide settings only. Move one into a group (⋯ on it) to give it shared settings.</span>}
        <span className="flex-1" />
        {pipesButton}
      </div>
    );
  }

  const more: MenuEntry[] = [
    { label: starred ? 'Unstar' : 'Star', icon: <Star className="size-4" />, onSelect: onStar },
    { separator: true as const },
    ...(isAdmin ? [{ label: 'Rename or move…', icon: <Pencil className="size-4" />, onSelect: () => onSettings('general') }] : []),
    ...(canWrite ? [{ label: 'New subgroup…', icon: <FolderPlus className="size-4" />, onSelect: onSubgroup }] : []),
    ...(isAdmin ? [
      { label: 'Export group…', icon: <FileArchive className="size-4" />, onSelect: () => onSettings('general') },
      { label: `Import into ${name}…`, icon: <Upload className="size-4" />, onSelect: () => nav(`/import?into=${encodeURIComponent(group)}`) },
      { separator: true as const },
      { label: 'Delete group…', icon: <Trash2 className="size-4" />, danger: true, onSelect: () => onSettings('general') },
    ] : []),
  ];

  return (
    <div className="group/gh flex min-h-8 flex-wrap items-center gap-x-2.5 gap-y-1.5">
      {chevron}
      <span className="grid size-7 shrink-0 place-items-center rounded-[7px] border border-primary-line bg-primary-soft text-primary-hi"><FolderOpen className="size-3.5" /></span>
      <span className="flex min-w-0 items-center gap-2">
        <button type="button" onClick={onFold ?? (() => onSettings('environment'))} className="min-w-0 truncate text-left text-[15px] font-semibold hover:underline">
          {full && parts.length > 1 && <span className="font-normal text-fg-3">{parts.slice(0, -1).join(' / ')} / </span>}{name}
        </button>
        <span className="rounded-full bg-surface-3 px-1.5 font-mono text-[11px] text-fg-3" title={`${node.all.length} pipeline${node.all.length === 1 ? '' : 's'}${node.kids.length ? `, ${node.own.length} directly in it` : ''}`}>{node.all.length}</span>
        {watches.length > 0 && (
          <button type="button" onClick={() => onSettings('auto-deploy')} title={`Auto deploy on ${watches.join(', ')}`} aria-label={`Auto deploy on ${watches.join(', ')}`}
            className="grid size-5 place-items-center rounded-[5px] text-auto hover:bg-surface-3"><Zap className="size-3.5" /></button>
        )}
        {waiting > 0 && <Badge tone="warn" className="!h-5">{waiting} waiting</Badge>}
        {running > 0 && <Badge tone="run" live className="!h-5">{running} running</Badge>}
        {failed > 0 && <Badge tone="fail" className="!h-5">{failed} failed</Badge>}
      </span>
      {folded && <FoldedSummary pipelines={node.all} lastOf={lastOf} />}
      <span className="flex-1" />
      <span className="flex items-center gap-1">
        <IconButton size="sm" label={starred ? `Unstar ${name}` : `Star ${name}`} onClick={onStar}
          className={cx(starred ? 'text-warn' : 'opacity-0 focus-visible:opacity-100 group-hover/gh:opacity-100 max-md:hidden')}>
          <Star className="size-4" fill={starred ? 'currentColor' : 'none'} />
        </IconButton>
        {pipesButton}
        <Button size="sm" variant="ghost" icon={<Settings className="size-3.5" />} onClick={() => onSettings('environment')}>Settings</Button>
        {canWrite && <IconButton size="sm" label={`New pipeline in ${name}`} onClick={onNew}><Plus className="size-4" /></IconButton>}
        <Menu title={name} items={more} trigger={<IconButton size="sm" label={`More for ${name}`}><MoreHorizontal className="size-4" /></IconButton>} />
      </span>
    </div>
  );
}

/* ── New group ────────────────────────────────────────────────────────────── */

function NewGroupModal({ parent, groups, onClose, onMade }: { parent: string; groups: string[]; onClose: () => void; onMade: (g: string) => void }) {
  const toast = useToast();
  const [name, setName] = useState('');
  const [under, setUnder] = useState(parent);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const clean = name.trim();
  // The server refuses these too (ConfigController); saying so as you type is quicker.
  const bad = !clean ? null
    : /[\\/]/.test(clean) ? 'One name, no slashes: pick the group it goes in below.'
      : clean === '.' || clean === '..' ? 'That name is taken by the file system.'
        : /^(yaml|env|resources)$/i.test(clean) ? `“${clean}” is used inside groups for their files.` : null;
  const path = under ? `${under}/${clean}` : clean;
  const exists = groups.includes(path);
  const go = async () => {
    if (!clean || bad || exists) return;
    setBusy(true); setErr(null);
    try {
      await api('/config/create-folder', { body: { type: 'yaml', path } });
      toast.success(`${path} created`, { description: 'Set what it shares, then add pipelines to it.' });
      onMade(path);
    } catch (e) { setErr((e as Error).message); }
    setBusy(false);
  };
  return (
    <Modal open onClose={onClose} size="sm" icon={<FolderPlus />} iconTone="ok" title={under ? `New subgroup in ${under}` : 'New group'} busy={busy} error={err} onSubmit={() => void go()} dirty={!!clean}
      description="A folder of pipelines. What you set on it (environment, files, auto deploy, git credentials) every pipeline in it gets."
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} disabled={!clean || !!bad || exists} onClick={() => void go()}>Create group</Button></>}>
      <div className="flex flex-col gap-4">
        <Field label="Name" error={bad ?? (exists ? `${path} already exists.` : undefined)}><Input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Clients" /></Field>
        <Field label="Inside">
          <Select value={under} onChange={(e) => setUnder(e.target.value)}>
            <option value="">Top level</option>
            {groups.map((g) => <option key={g} value={g}>{g}</option>)}
          </Select>
        </Field>
      </div>
    </Modal>
  );
}
