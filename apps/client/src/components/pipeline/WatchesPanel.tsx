/**
 * Auto deploy: the git watches of a group's pipelines, or of one pipeline
 * (design R7, f163). Every row is two lines on the same columns, so the
 * switches sit in one straight line however narrow the drawer is:
 *
 *   [switch 44px] branch → pipeline ............ [gates] [state] [⋯]
 *                 repo · last commit · subject ............ checked …
 *
 * A watch that cannot read its repository says why underneath, with the way
 * to fix it (a deploy key) one click away.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { formatDistanceToNowStrict } from 'date-fns';
import { ArrowRight, Check, GitBranch, MoreHorizontal, Plus, ShieldCheck, TriangleAlert } from 'lucide-react';
import { api } from '../../lib/api';
import { groupUrl } from '../../lib/urls';
import { useLive } from '../../contexts/LiveContext';
import { useToast } from '../../contexts/ToastContext';
import { useConfirm } from '../../contexts/ConfirmationContext';
import { Button, IconButton } from '../ui/Button';
import { Field, Input, Select } from '../ui/Field';
import { Switch } from '../ui/Toggle';
import { Segmented } from '../ui/Tabs';
import { Menu } from '../ui/Menu';
import { Badge } from '../ui/Badge';
import { Card, EmptyState, ErrorState, Skeleton } from '../ui/Feedback';
import { cx } from '../ui/cx';

interface Watch {
  id: number; pipeline_target: string; group_path: string | null; repo_url: string; branch: string; poll_seconds: number;
  enabled: number; auto_approve: number; last_sha: string | null; last_checked_at: string | null; last_triggered_at: string | null; last_error: string | null;
}

const ago = (s: string | null) => (s ? formatDistanceToNowStrict(new Date(s.includes('T') ? s : `${s.replace(' ', 'T')}Z`), { addSuffix: true }) : null);
const shortRepo = (u: string) => u.replace(/^https?:\/\//, '').replace(/\.git$/, '');
/**
 * git's own words without the command that ran them:
 * "Command failed: git ls-remote … \n git@github.com: Permission denied (publickey).\n fatal: Could not read …"
 * → "git@github.com: Permission denied (publickey). Could not read …"
 */
const gitError = (e: string) => {
  const s = e.replace(/^Command failed:[^\n]*?(?:\n|(?=\s(?:fatal|error|remote):))/, '')
    .replace(/\b(?:fatal|error):\s*/g, '').replace(/\s+/g, ' ').trim();
  return s || e;
};
/** The repository refused us, as opposed to being down or misspelt: a deploy key fixes it. */
const needsKey = (e: string) => /permission denied|publickey|authenticat|could not read username|access denied|403|401/i.test(e);

/** Branch chip: the same one the run blocks use for a commit's branch. */
function BranchChip({ branch }: { branch: string }) {
  return (
    <span className="inline-flex h-6 shrink-0 items-center gap-1.5 rounded-[6px] border border-line-2 bg-bg-2 px-2 font-mono text-[12px] text-fg">
      <GitBranch className="size-3.5 text-fg-3" />{branch}
    </span>
  );
}

/**
 * A watch whose runs skip every gate. Line 1 has no room for it below sm, so
 * phones get a copy on its own line under line 1; the two copies share this so
 * the wording and colour cannot drift apart. Each caller passes its own display classes.
 */
function AutoApproveNote({ className }: { className: string }) {
  return (
    <span className={cx('shrink-0 items-center gap-1 text-[12px] text-warn', className)} title="Runs this watch starts pass every approval gate">
      <ShieldCheck className="size-3.5" />gates approve themselves
    </span>
  );
}

interface WatchesPanelProps {
  group?: string;
  pipelineId?: string;
  /** In the group drawer: switch to its Credentials tab rather than leave the page. */
  onCredentials?: () => void;
  /** A watch was added, removed or switched: whatever counts them needs reading again. */
  onChange?: () => void;
}

export function WatchesPanel({ group, pipelineId, onCredentials, onChange }: WatchesPanelProps) {
  const toast = useToast();
  const { confirm } = useConfirm();
  const { pipelines, history } = useLive();
  const [list, setList] = useState<Watch[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({ repoUrl: '', branch: 'main', pipeline: pipelineId ?? '', autoApprove: false });
  // The repository's branches, read once per address (2.2.0, f192 ③): the list to pick from, and the check.
  const [heads, setHeads] = useState<{ url: string; ok: boolean; branches?: { name: string; sha: string }[]; error?: string } | 'checking' | null>(null);
  const [busy, setBusy] = useState(false);

  const mine = useMemo(() => pipelines.filter((p) => (pipelineId ? p.id === pipelineId : group && ((p.group ?? '') === group || (p.group ?? '').startsWith(`${group}/`)))), [pipelines, group, pipelineId]);
  const load = useCallback(() => {
    api<{ watches: Watch[] }>('/git-watches').then((r) => { setList(r.watches); setErr(null); }).catch((e) => setErr((e as Error).message));
  }, []);
  useEffect(load, [load]);

  const rows = (list ?? []).filter((w) => mine.some((p) => p.id === w.pipeline_target || p.appName === w.pipeline_target));
  const pipelineOf = (t: string) => mine.find((p) => p.id === t || p.appName === t);
  const nameOf = (t: string) => pipelineOf(t)?.appName ?? t;
  const editable = (t: string) => pipelineOf(t)?.permissions?.canEditYaml !== false;
  // Where its deploy key would go: the group the watch reads with.
  const keyGroup = (w: Watch) => w.group_path || pipelineOf(w.pipeline_target)?.group || group || '';

  const patch = async (w: Watch, body: Record<string, unknown>) => {
    try { await api(`/git-watches/${w.id}`, { method: 'PATCH', body }); load(); onChange?.(); }
    catch (e) { toast.error('Could not change it', { description: (e as Error).message }); }
  };
  const setAuto = async (w: Watch, on: boolean) => {
    if (on && !(await confirm({ title: `Approve ${nameOf(w.pipeline_target)}’s gates automatically?`, message: `Runs this watch starts on ${w.branch} will pass every approval gate without anyone looking. A run someone starts by hand still waits.`, confirmText: 'Approve automatically', isDangerous: true }))) return;
    void patch(w, { autoApprove: on });
  };
  const remove = async (w: Watch) => {
    if (!(await confirm({ title: `Stop watching ${w.branch}?`, message: `${nameOf(w.pipeline_target)} will no longer run when ${w.branch} moves.`, confirmText: 'Stop watching', isDangerous: true }))) return;
    try { await api(`/git-watches/${w.id}`, { method: 'DELETE' }); load(); onChange?.(); } catch (e) { toast.error('Could not remove it', { description: (e as Error).message }); }
  };

  const readGroup = (id: string) => mine.find((x) => x.id === id)?.group ?? group ?? mine[0]?.group ?? null;
  const listBranches = async (repoUrl: string, pipeline: string) => {
    const url = repoUrl.trim();
    if (!url) { setHeads(null); return; }
    if (heads !== 'checking' && heads?.url === url) return;
    setHeads('checking');
    try { setHeads({ url, ...await api<{ ok: boolean; branches?: { name: string; sha: string }[]; error?: string }>('/git-watches/branches', { body: { repoUrl: url, groupPath: readGroup(pipeline) } }) }); }
    catch (e) { setHeads({ url, ok: false, error: (e as Error).message }); }
  };
  /** Its pipeline's repository, unless someone typed another for this watch. */
  const choose = (pipeline: string, prev = form) => {
    const was = mine.find((x) => x.id === prev.pipeline)?.repository;
    const repo = mine.find((x) => x.id === pipeline)?.repository;
    const typed = prev.repoUrl.trim() && prev.repoUrl.trim() !== was?.url;
    const next = typed ? { ...prev, pipeline } : { ...prev, pipeline, repoUrl: repo?.url ?? '', branch: repo?.branch ?? (prev.branch || 'main') };
    setForm(next);
    if (next.repoUrl) void listBranches(next.repoUrl, pipeline);
  };
  const close = () => { setAdding(false); setHeads(null); };
  const add = async () => {
    const p = mine.find((x) => x.id === form.pipeline);
    if (!p) return;
    setBusy(true);
    try {
      await api('/git-watches', { body: { pipelineTarget: p.id, groupPath: p.group ?? null, repoUrl: form.repoUrl.trim(), branch: form.branch.trim(), autoApprove: form.autoApprove } });
      toast.success(`Watching ${form.branch.trim()}`, { description: `${p.appName} runs when it moves.` });
      close();
      setForm((f) => ({ ...f, repoUrl: '', branch: 'main', autoApprove: false }));
      load();
      onChange?.();
    } catch (e) { toast.error('Could not start watching', { description: (e as Error).message }); }
    setBusy(false);
  };

  if (err) return <ErrorState title="Could not load the watches" detail={err} action={<Button onClick={load}>Try again</Button>} />;
  if (!list) return <Skeleton className="h-40 w-full" rounded="rounded-card" />;
  const choices = mine.filter((p) => p.permissions?.canEditYaml !== false);
  const repo = mine.find((x) => x.id === form.pipeline)?.repository;
  const fromPipeline = !!repo && form.repoUrl.trim() === repo.url;
  // A list read for an address since changed says nothing about this one.
  const read = heads === 'checking' || heads?.url === form.repoUrl.trim() ? heads : null;
  const branches = read && read !== 'checking' && read.ok ? read.branches ?? [] : [];
  const head = branches.find((b) => b.name === form.branch.trim());

  return (
    <div className="flex flex-col gap-4">
      <p className="text-[13px] leading-relaxed text-fg-3">A watch checks a branch every minute and runs its pipeline when the branch moves. The run knows its commit before it starts.</p>
      <Card pad={false} className="overflow-hidden">
        <div className="flex items-center gap-2 border-b border-line bg-bg-2/40 px-3.5 py-2.5">
          <b className="text-[13px] font-semibold">{rows.length} watch{rows.length === 1 ? '' : 'es'}</b>
          <span className="flex-1" />
          {choices.length > 0 && !adding && (
            <Button size="sm" variant="primary" icon={<Plus className="size-4" />}
              onClick={() => { setAdding(true); choose(form.pipeline || choices[0]?.id || ''); }}>
              Watch a branch
            </Button>
          )}
        </div>

        {rows.length === 0 && !adding && (
          <EmptyState icon={<GitBranch />} title="Nothing runs by itself yet">Watch a branch and its pipeline runs on every push, with the commit on the run from the start.</EmptyState>
        )}

        {rows.map((w) => {
          const lastRun = history.find((h) => h.pipelineId === w.pipeline_target && /watch/i.test(h.triggeredBy ?? ''));
          const live = lastRun && (lastRun.status === 'running' || lastRun.status === 'paused');
          const subject = w.last_sha ? history.find((h) => h.commitSha === w.last_sha)?.commits?.find((c) => c.sha === w.last_sha)?.subject : undefined;
          const on = !!w.enabled;
          const canEdit = editable(w.pipeline_target);
          const broken = !!w.last_error && on;
          const when = !on ? (w.last_checked_at ? `last checked ${ago(w.last_checked_at)}` : 'never checked') : w.last_error && !w.last_sha ? 'never read' : w.last_checked_at ? `checked ${ago(w.last_checked_at)}` : 'not checked yet';
          return (
            <div key={w.id}
              className={cx('grid grid-cols-[44px_minmax(0,1fr)_28px] items-start gap-x-3 border-b border-line px-3.5 py-3 last:border-0', broken && 'bg-fail-soft/30')}>
              {/* As tall as line 1, so the switch is centred on it whatever line 2 does. */}
              <span className="flex h-6 items-center">
                <Switch checked={on} disabled={!canEdit} onChange={(c) => void patch(w, { enabled: c })} />
              </span>

              <div className="flex min-w-0 flex-col gap-1.5">
                <div className={cx('flex min-w-0 items-center gap-2', !on && 'opacity-60')}>
                  <BranchChip branch={w.branch} />
                  <ArrowRight className="size-3.5 shrink-0 text-fg-3" />
                  <b className="min-w-0 truncate text-[13.5px] font-semibold text-fg" title={nameOf(w.pipeline_target)}>{nameOf(w.pipeline_target)}</b>
                  <span className="flex-1" />
                  {!!w.auto_approve && <AutoApproveNote className="hidden sm:inline-flex" />}
                  {broken ? <Badge tone="fail" icon={<TriangleAlert className="size-3" />}>cannot read</Badge>
                    : !on ? <Badge>paused</Badge>
                      : live ? <Badge tone="run" live>running #{lastRun!.buildNumber}</Badge>
                        : <Badge tone="ok">up to date</Badge>}
                </div>
                {!!w.auto_approve && <AutoApproveNote className="inline-flex sm:hidden" />}
                <div className={cx('flex min-w-0 items-center gap-1.5 text-[12px] text-fg-3', !on && 'opacity-80')}>
                  <span className="min-w-0 max-w-[50%] shrink truncate font-mono text-[11.5px]" title={w.repo_url}>{shortRepo(w.repo_url)}</span>
                  {w.last_sha && <><span aria-hidden>·</span><span className="shrink-0 font-mono text-[11.5px] text-fg-2">{w.last_sha.slice(0, 7)}</span></>}
                  {subject ? <span className="min-w-0 flex-1 truncate text-fg-2" title={subject}>{subject}</span> : <span className="flex-1" />}
                  <span className="shrink-0 whitespace-nowrap">{when}</span>
                </div>
                {broken && (
                  <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-[8px] border border-fail-line bg-fail-soft px-3 py-2 text-[12px]">
                    <span className="min-w-0 flex-1 break-words font-mono text-fail" title={w.last_error!}>{gitError(w.last_error!)}</span>
                    {needsKey(w.last_error!) && (onCredentials
                      ? <button type="button" onClick={onCredentials} className="inline-flex shrink-0 items-center gap-1 font-medium text-primary-hi hover:underline">Add a deploy key in Credentials<ArrowRight className="size-3.5" /></button>
                      : keyGroup(w) && <Link to={groupUrl(keyGroup(w), 'credentials')} className="inline-flex shrink-0 items-center gap-1 font-medium text-primary-hi hover:underline">Add a deploy key in Credentials<ArrowRight className="size-3.5" /></Link>)}
                  </div>
                )}
              </div>

              <span className="flex h-6 items-center justify-end">
                {canEdit && (
                  <Menu title={w.branch} trigger={<IconButton size="sm" label="Watch options"><MoreHorizontal className="size-4" /></IconButton>}
                    items={[
                      { label: w.auto_approve ? 'Let gates wait for someone' : 'Approve gates automatically…', onSelect: () => void setAuto(w, !w.auto_approve) },
                      { label: 'Stop watching', danger: true, onSelect: () => void remove(w) },
                    ]} />
                )}
              </span>
            </div>
          );
        })}

        {adding && (
          <div className="flex flex-col gap-3 border-t border-line bg-bg-2/40 px-3.5 pb-3.5 pt-3">
            <div className="font-mono text-[10.5px] uppercase tracking-[0.1em] text-fg-3">Watch a branch</div>
            <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_180px]">
              <Field label="Repository" hint={fromPipeline ? 'Set in its pipeline settings. Change it there, or type another for this watch.' : repo ? undefined : 'Set it in the pipeline settings to have it here next time.'}>
                <Input mono autoFocus={!form.repoUrl} value={form.repoUrl} placeholder="git@github.com:you/app.git"
                  leading={<GitBranch />}
                  trailing={fromPipeline ? <span className="rounded-full border border-primary-line bg-primary-soft px-2 py-0.5 font-sans text-[11px] text-primary-hi">from the pipeline</span> : undefined}
                  onChange={(e) => { setForm({ ...form, repoUrl: e.target.value }); if (heads !== 'checking' && heads?.url !== e.target.value.trim()) setHeads(null); }}
                  onBlur={() => void listBranches(form.repoUrl, form.pipeline)} />
              </Field>
              <Field label="Branch">
                <Input mono value={form.branch} list="watch-branches" onChange={(e) => setForm({ ...form, branch: e.target.value })} />
              </Field>
              <datalist id="watch-branches">{branches.map((b) => <option key={b.name} value={b.name} />)}</datalist>
              <Field label="Runs">
                <Select value={form.pipeline} disabled={!!pipelineId} onChange={(e) => choose(e.target.value)}>
                  {choices.map((p) => <option key={p.id} value={p.id}>{p.appName}</option>)}
                </Select>
              </Field>
              <Field label="Gates">
                <Segmented label="Gates" className="flex h-9 w-full [&>button]:h-full [&>button]:flex-1 [&>button]:justify-center"
                  value={form.autoApprove ? 'approve' : 'wait'}
                  onChange={(v) => setForm({ ...form, autoApprove: v === 'approve' })}
                  items={[{ id: 'wait', label: 'Wait' }, { id: 'approve', label: 'Approve' }]} />
              </Field>
            </div>
            {form.autoApprove && (
              <p className="flex items-start gap-1.5 text-[12.5px] text-warn"><ShieldCheck className="mt-px size-3.5 shrink-0" />Runs this watch starts pass every approval gate without anyone looking. A run started by hand still waits.</p>
            )}
            {read && (
              <p className={cx('flex items-center gap-1.5 text-[12.5px]', read === 'checking' ? 'text-fg-3' : !read.ok || !head ? 'text-fail' : 'text-primary-hi')}>
                {read === 'checking' ? 'Reading its branches…'
                  : !read.ok ? <><TriangleAlert className="size-3.5 shrink-0" /><span className="min-w-0 break-words">{read.error}</span></>
                    : head ? <><Check className="size-3.5 shrink-0" /><span className="min-w-0">Reachable · <span className="font-mono">{head.name}</span> is at <span className="font-mono">{head.sha.slice(0, 7)}</span> · {branches.length} branch{branches.length === 1 ? '' : 'es'}</span></>
                      : <><TriangleAlert className="size-3.5 shrink-0" /><span className="min-w-0 break-words">It has no branch <span className="font-mono">{form.branch.trim() || '(none)'}</span>. Its branches: <span className="font-mono">{branches.slice(0, 6).map((b) => b.name).join(', ') || 'none'}</span>{branches.length > 6 ? ' …' : ''}</span></>}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="ghost" onClick={close}>Cancel</Button>
              <Button size="sm" variant="primary" loading={busy}
                disabled={!form.repoUrl.trim() || !form.branch.trim() || !form.pipeline || (read !== null && read !== 'checking' && (!read.ok || !head))}
                onClick={() => void add()}>
                Watch {form.branch.trim() || 'a branch'}
              </Button>
            </div>
          </div>
        )}
      </Card>
    </div>
  );
}
