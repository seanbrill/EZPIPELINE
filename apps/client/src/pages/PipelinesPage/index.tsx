/**
 * /pipelines (design R3, f158): every pipeline, in its group.
 *
 * Groups left the sidebar and live here, where they are defined and
 * configured. Each group is a section: its header says how many pipelines it
 * has, what needs attention, and what it shares with them (variables, files,
 * auto deploy, git credentials); each of those opens the group's settings
 * drawer (R4) at that tab. Under it, one block (R2) per pipeline with its last
 * run. A group folds to one line; folding is remembered.
 *
 * URL: ?group=X shows that group alone, unfolded (old /groups/X links land
 * here). ?settings=<tab> opens the drawer, for ?of=<group> or else ?group.
 * ?new=1 opens New pipeline (in ?in, or ?group when set).
 */
import { useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Braces, ChevronRight, FileArchive, FileText, FolderOpen, FolderPlus, KeyRound, MoreHorizontal, Pencil, Plus, Search, Settings, Trash2, Upload, Workflow, Zap } from 'lucide-react';
import { formatDistanceToNowStrict } from 'date-fns';
import { useLive } from '../../contexts/LiveContext';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import { usePageChrome } from '../../components/shell/chrome';
import { Page, PageHeader } from '../../components/shell/states';
import { allGroups, useRunsSummary } from '../../components/shell/useRuns';
import { BlockListHeader, PipelineBlock, useOpenBlocks } from '../../components/run/PipelineBlock';
import { runState } from '../../components/run/status';
import type { RunState } from '../../components/run/status';
import { GroupDrawer } from '../../components/pipeline/GroupDrawer';
import { useGroupSummary } from '../../components/pipeline/useGroupSummary';
import type { GroupSummary } from '../../components/pipeline/useGroupSummary';
import { Button, IconButton } from '../../components/ui/Button';
import { Badge } from '../../components/ui/Badge';
import { Field, Input, Select } from '../../components/ui/Field';
import { Modal } from '../../components/ui/Modal';
import { Menu } from '../../components/ui/Menu';
import type { MenuEntry } from '../../components/ui/Menu';
import { Segmented } from '../../components/ui/Tabs';
import { EmptyState, Skeleton } from '../../components/ui/Feedback';
import { cx } from '../../components/ui/cx';
import { api } from '../../lib/api';
import type { GroupTab } from '../../lib/urls';
import { NewPipelineModal } from '../../components/pipeline/NewPipelineModal';
import type { BuildHistoryEntry, PipelineInfo } from '../../types/build';

const UNGROUPED = '';
const VIEW_KEY = 'ezp.pipelines.view';
const TAB_IDS: GroupTab[] = ['environment', 'resources', 'auto-deploy', 'credentials', 'general'];

const dotTone = (s: RunState | null) => (s === 'failed' ? 'bg-fail' : s === 'approval' || s === 'warning' ? 'bg-warn' : s === 'running' || s === 'starting' ? 'bg-run' : s ? 'bg-primary' : 'border border-dashed border-line-3');

export default function PipelinesPage() {
  const nav = useNavigate();
  const { pipelines, loaded } = useLive();
  const { lastByPipeline } = useRunsSummary();
  const { groups: summary, reload } = useGroupSummary();
  const [params, setParams] = useSearchParams();
  const only = params.get('group') ?? '';
  const settingsTab = params.get('settings') as GroupTab | null;
  const drawerGroup = settingsTab && TAB_IDS.includes(settingsTab) ? (params.get('of') ?? only) || null : null;
  const creating = params.get('new') === '1';
  const [q, setQ] = useState('');
  const [env, setEnv] = useState('');
  const [view, setViewState] = useState<'group' | 'flat'>(() => (localStorage.getItem(VIEW_KEY) === 'flat' ? 'flat' : 'group'));
  const setView = (v: 'group' | 'flat') => { setViewState(v); try { localStorage.setItem(VIEW_KEY, v); } catch { /* private mode */ } };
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
  const groupPaths = useMemo(() => [...new Set([...allGroups(pipelines), ...(summary ?? []).map((s) => s.group)])].sort((a, b) => a.localeCompare(b)), [pipelines, summary]);
  const topCount = new Set(groupPaths.map((g) => g.split('/')[0])).size;

  const term = q.trim().toLowerCase();
  const filtering = !!term || !!env;

  const { sections, flat } = useMemo(() => {
    const matches = (p: PipelineInfo) => {
      if (env && p.environment !== env) return false;
      if (!term) return true;
      const last = lastByPipeline.get(p.id);
      const c = last?.commits?.[0];
      return `${p.appName} ${p.id} ${p.description ?? ''} ${p.group ?? ''} ${(p.steps ?? []).map((s) => s.name).join(' ')} ${c?.subject ?? ''} ${c?.sha ?? last?.commitSha ?? ''}`.toLowerCase().includes(term);
    };
    const inScope = (g: string) => !only || g === only || g.startsWith(`${only}/`);
    const paths = [...groupPaths.filter(inScope), ...(!only && pipelines.some((p) => !p.group) ? [UNGROUPED] : [])];
    const sections = paths.map((g) => {
      const all = pipelines.filter((p) => (p.group ?? '') === g);
      return { group: g, all, shown: all.filter(matches) };
    }).filter((s) => !filtering || s.shown.length > 0);
    // Flat: one list, the pipeline that ran last first (never-run ones last, by name).
    const flat = pipelines.filter((p) => inScope(p.group ?? '') && matches(p)).sort((a, b) => {
      const la = lastByPipeline.get(a.id)?.startTime ?? '';
      const lb = lastByPipeline.get(b.id)?.startTime ?? '';
      return lb.localeCompare(la) || a.appName.localeCompare(b.appName);
    });
    return { sections, flat };
  }, [groupPaths, pipelines, only, term, env, filtering, lastByPipeline]);

  const visibleIds = view === 'flat' ? flat.map((p) => p.id) : sections.filter((s) => only || filtering || !folded.isOpen(s.group)).flatMap((s) => s.shown.map((p) => p.id));
  const allOpen = visibleIds.length > 0 && visibleIds.every((id) => opened.isOpen(id));

  const block = (p: PipelineInfo, showGroup = false) => (
    <PipelineBlock key={p.id} pipeline={p} run={lastByPipeline.get(p.id)} open={opened.isOpen(p.id)} onToggle={() => opened.toggle(p.id)} showGroup={showGroup} />
  );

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
        <Segmented label="Arrange" value={view} onChange={setView} items={[{ id: 'group', label: 'By group' }, { id: 'flat', label: 'Flat' }]} />
      </div>

      {!loaded ? (
        <div className="space-y-2">{[1, 2, 3].map((i) => <Skeleton key={i} className="h-20 w-full" rounded="rounded-card" />)}</div>
      ) : pipelines.length === 0 && groupPaths.length === 0 ? (
        <EmptyState icon={<Workflow />} title="No pipelines yet"
          action={<div className="flex flex-wrap justify-center gap-2"><Button variant="primary" icon={<Plus className="size-4" />} onClick={() => newPipeline()}>New pipeline</Button><Button onClick={() => nav('/import')}>Import a bundle</Button></div>}>
          Write one in YAML, start from a template, or bring pipelines, groups and their settings from another EZPipeline in one .ezp file.
        </EmptyState>
      ) : (view === 'flat' ? flat.length === 0 : sections.length === 0) ? (
        <EmptyState icon={<Search />} title="No pipeline matches" action={<Button onClick={() => { setQ(''); setEnv(''); }}>Clear the filters</Button>}>
          Searched names, step names and the last run&rsquo;s commit.
        </EmptyState>
      ) : (
        <>
          <BlockListHeader first="Pipeline" allOpen={allOpen} onAll={(o) => opened.setAll(visibleIds, o)} />
          {view === 'flat' ? (
            <div className="flex flex-col gap-2">{flat.map((p) => block(p, true))}</div>
          ) : (
            <div className="flex flex-col gap-6">
              {sections.map((s) => {
                const isFolded = !only && !filtering && folded.isOpen(s.group);
                const hasSubgroups = !!s.group && groupPaths.some((g) => g.startsWith(`${s.group}/`));
                return (
                  <section key={s.group || '(ungrouped)'} className="flex flex-col gap-2">
                    <GroupHeader group={s.group} pipelines={s.all} summary={sum.get(s.group)} folded={isFolded}
                      lastOf={(id) => lastByPipeline.get(id)}
                      onFold={only || filtering ? undefined : () => folded.toggle(s.group)}
                      onSettings={(t) => openSettings(s.group, t)}
                      onNew={() => newPipeline(s.group || undefined)}
                      onSubgroup={() => setNewGroup({ parent: s.group })} />
                    {!isFolded && (s.shown.length > 0 ? s.shown.map((p) => block(p)) : hasSubgroups ? null : (
                      <button type="button" onClick={() => newPipeline(s.group || undefined)}
                        className="flex items-center gap-2 rounded-card border border-dashed border-line-2 px-5 py-4 text-left text-[13.5px] text-fg-2 hover:border-primary-line hover:text-fg">
                        <Plus className="size-4 text-primary-hi" />No pipelines in {s.group.split('/').pop()} yet. <span className="text-primary-hi">New pipeline</span>
                      </button>
                    ))}
                  </section>
                );
              })}
              {!only && !filtering && (
                <button type="button" onClick={() => setNewGroup({ parent: '' })}
                  className="flex flex-wrap items-center gap-x-2.5 gap-y-1 rounded-card border border-dashed border-line-2 px-5 py-4 text-left text-[13.5px] hover:border-primary-line">
                  <FolderPlus className="size-4 text-primary-hi" /><b className="font-semibold">New group</b>
                  <span className="text-fg-3">A folder of pipelines that share environment, files, auto deploy and git credentials.</span>
                </button>
              )}
            </div>
          )}
        </>
      )}

      <GroupDrawer group={drawerGroup} tab={settingsTab ?? 'environment'} summary={drawerGroup ? sum.get(drawerGroup) : undefined}
        onTab={(t) => patch({ settings: t })}
        onClose={() => { patch({ settings: null, of: null }); reload(); }}
        onMoved={(to) => {
          reload();
          // Renamed: stay on its General tab under the new name. Deleted: close.
          if (!to) patch({ settings: null, of: null, group: only === drawerGroup ? null : only });
          else if (only === drawerGroup) patch({ group: to, of: null });
          else patch({ of: to });
        }}
        onNewSubgroup={(parent) => setNewGroup({ parent })}
        onChanged={reload} />
      {newGroup && <NewGroupModal parent={newGroup.parent} groups={groupPaths} onClose={() => setNewGroup(null)}
        onMade={(g) => { setNewGroup(null); reload(); folded.setAll([g], false); }} />}
      <NewPipelineModal open={creating} onClose={() => patch({ new: null, in: null })} onCreated={reload} groups={groupPaths} defaultGroup={params.get('in') ?? (only || undefined)} />
    </Page>
  );
}

/* ── A group's header ─────────────────────────────────────────────────────── */

function Chip({ icon, children, onClick, dashed }: { icon?: ReactNode; children: ReactNode; onClick: () => void; dashed?: boolean }) {
  return (
    <button type="button" onClick={onClick}
      className={cx('inline-flex h-7 max-w-[240px] items-center gap-1.5 rounded-full border px-2.5 text-[12px] text-fg-2 transition-colors hover:border-line-3 hover:text-fg [&>svg]:size-3.5 [&>svg]:shrink-0 [&>svg]:text-fg-3',
        dashed ? 'border-dashed border-line-2' : 'border-line-2 bg-surface')}>
      {icon}<span className="truncate">{children}</span>
    </button>
  );
}

function FoldedSummary({ pipelines, lastOf }: { pipelines: PipelineInfo[]; lastOf: (id: string) => BuildHistoryEntry | undefined }) {
  const lasts = pipelines.map((p) => lastOf(p.id));
  const newest = lasts.filter((r): r is BuildHistoryEntry => !!r).sort((a, b) => b.startTime.localeCompare(a.startTime))[0];
  return (
    <span className="flex min-w-0 items-center gap-2 text-[12.5px] text-fg-3">
      <span className="flex gap-1">{lasts.slice(0, 12).map((r, i) => <span key={i} title={pipelines[i].appName} className={cx('size-2 rounded-full', dotTone(r ? runState(r) : null))} />)}</span>
      <span className="truncate">{newest ? `last run ${formatDistanceToNowStrict(new Date(newest.startTime))} ago` : 'never run'}</span>
    </span>
  );
}

function GroupHeader({ group, pipelines, summary, folded, lastOf, onFold, onSettings, onNew, onSubgroup }: {
  group: string; pipelines: PipelineInfo[]; summary?: GroupSummary; folded: boolean;
  lastOf: (id: string) => BuildHistoryEntry | undefined;
  onFold?: () => void; onSettings: (t: GroupTab) => void; onNew: () => void; onSubgroup: () => void;
}) {
  const nav = useNavigate();
  const { isAdmin } = useAuth();
  const states = pipelines.map((p) => { const r = lastOf(p.id); return r ? runState(r) : null; });
  const running = states.filter((s) => s === 'running' || s === 'starting').length;
  const waiting = states.filter((s) => s === 'approval').length;
  const failed = states.filter((s) => s === 'failed').length;
  const parts = group.split('/');
  const name = parts[parts.length - 1];
  const canWrite = summary?.canWrite ?? pipelines.some((p) => p.permissions?.canEditYaml !== false);
  const s = summary;
  const shares = !!s && (s.variables > 0 || s.files > 0 || s.watches.length > 0 || s.credentials > 0);

  if (!group) {
    return (
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-1 pt-1">
        <span className="w-5 shrink-0" />
        <span className="grid size-7 place-items-center rounded-[7px] border border-line-2 bg-surface-2 text-fg-3"><Workflow className="size-3.5" /></span>
        <b className="text-[15px] font-semibold">Ungrouped</b>
        <span className="rounded-full bg-surface-3 px-1.5 font-mono text-[11px] text-fg-3">{pipelines.length}</span>
        <span className="text-[12.5px] text-fg-3">App-wide settings only. Move one into a group (⋯ on it) to give it shared settings.</span>
      </div>
    );
  }

  const more: MenuEntry[] = [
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
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-1 pt-1">
      {onFold ? (
        <button type="button" onClick={onFold} aria-expanded={!folded} aria-label={folded ? `Show ${name}` : `Fold ${name}`}
          className="grid size-5 shrink-0 place-items-center rounded-[5px] text-fg-3 hover:bg-surface-3 hover:text-fg">
          <ChevronRight className={cx('size-4 transition-transform duration-[var(--dur-fast)]', !folded && 'rotate-90')} />
        </button>
      ) : <span className="w-5 shrink-0" />}
      <span className="grid size-7 shrink-0 place-items-center rounded-[7px] border border-primary-line bg-primary-soft text-primary-hi"><FolderOpen className="size-3.5" /></span>
      <span className="flex min-w-0 items-center gap-2">
        <b className="truncate text-[15px] font-semibold">{parts.length > 1 && <span className="font-normal text-fg-3">{parts.slice(0, -1).join(' / ')} / </span>}{name}</b>
        <span className="rounded-full bg-surface-3 px-1.5 font-mono text-[11px] text-fg-3">{pipelines.length}</span>
        {waiting > 0 && <Badge tone="warn" className="!h-5">{waiting} waiting</Badge>}
        {running > 0 && <Badge tone="run" live className="!h-5">{running} running</Badge>}
        {failed > 0 && <Badge tone="fail" className="!h-5">{failed} failed</Badge>}
      </span>
      {folded && <FoldedSummary pipelines={pipelines} lastOf={lastOf} />}
      <span className="flex-1" />
      <span className="flex flex-wrap items-center justify-end gap-1.5 max-md:hidden">
        {s && s.variables > 0 && <Chip icon={<Braces />} onClick={() => onSettings('environment')}>{s.variables} variable{s.variables === 1 ? '' : 's'}</Chip>}
        {s && s.files > 0 && <Chip icon={<FileText />} onClick={() => onSettings('resources')}>{s.files} file{s.files === 1 ? '' : 's'}</Chip>}
        {s && s.watches.length > 0 && <Chip icon={<Zap />} onClick={() => onSettings('auto-deploy')}>Auto deploy · {s.watches.join(', ')}</Chip>}
        {s && s.credentials > 0 && <Chip icon={<KeyRound />} onClick={() => onSettings('credentials')}>{s.credentials === 1 ? 'Deploy key' : `${s.credentials} credentials`}</Chip>}
        {s && !shares && <Chip dashed onClick={() => onSettings('environment')}>Shares nothing yet</Chip>}
      </span>
      <span className="mx-1 h-5 w-px bg-line-2 max-md:hidden" />
      <span className="flex items-center gap-1">
        <Button size="sm" variant="ghost" icon={<Settings className="size-3.5" />} onClick={() => onSettings('environment')}>Settings</Button>
        {canWrite && <IconButton size="sm" label={`New pipeline in ${name}`} onClick={onNew}><Plus className="size-4" /></IconButton>}
        {more.length > 0 && <Menu title={name} items={more} trigger={<IconButton size="sm" label={`More for ${name}`}><MoreHorizontal className="size-4" /></IconButton>} />}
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
