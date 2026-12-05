/**
 * Settings › Admin › Data › Storage (Phase 14, f173; in Data since f198, was in System health).
 *
 * What uses the data volume, by what you can decide about, and a way to free
 * each: workspaces (per pipeline), run history (old runs, run folders with no
 * run), the database (compact), backups, and caches. Nothing here touches a
 * run that is going or waiting, and each action says what it will remove
 * before it does.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Archive, Box, ChevronRight, Database, FolderGit2, HardDrive, History, Package, RefreshCw, ScrollText, Trash2 } from 'lucide-react';
import { api } from '../../lib/api';
import { ago, bytes } from '../../lib/format';
import { useConfirm } from '../../contexts/ConfirmationContext';
import { useToast } from '../../contexts/ToastContext';
import { Button } from '../../components/ui/Button';
import { Badge } from '../../components/ui/Badge';
import { Card, Skeleton, Banner } from '../../components/ui/Feedback';
import { Field, Input, Select } from '../../components/ui/Field';
import { Checkbox } from '../../components/ui/Toggle';
import { Modal } from '../../components/ui/Modal';
import { cx } from '../../components/ui/cx';

type CategoryId = 'workspaces' | 'history' | 'database' | 'backups' | 'plugins' | 'gitCache' | 'exports' | 'logs' | 'config' | 'other';
interface Workspace { pipelineId: string | null; name: string; group: string; rel: string; bytes: number; busy: boolean; lastRunAt: string | null }
interface Report {
  measuredAt: string;
  disk: { total: number; free: number } | null;
  total: number;
  categories: { id: CategoryId; bytes: number }[];
  workspaces: Workspace[];
  history: { runs: number; oldest: string | null; fileBytes: number; logBytes: number; logLines: number; orphans: number; orphanBytes: number; perPipeline: { pipelineId: string; name: string; runs: number; bytes: number }[] };
  database: { bytes: number; walBytes: number; reclaimable: number };
  backups: { name: string; bytes: number; at: string | null }[];
  busy: number;
}
interface Cleaned { freed: number; removed: number; skipped: string[]; note?: string }

const CAT: Record<CategoryId, { label: string; tone: string }> = {
  workspaces: { label: 'Workspaces', tone: 'bg-run' },
  history: { label: 'Run history', tone: 'bg-primary' },
  database: { label: 'Database', tone: 'bg-auto' },
  backups: { label: 'Backups', tone: 'bg-warn' },
  plugins: { label: 'Plugins', tone: 'bg-fg-3' },
  gitCache: { label: 'Git cache', tone: 'bg-[color-mix(in_srgb,var(--run)_45%,var(--surface-3))]' },
  exports: { label: 'Exports', tone: 'bg-[color-mix(in_srgb,var(--warn)_45%,var(--surface-3))]' },
  logs: { label: 'Server logs', tone: 'bg-[color-mix(in_srgb,var(--fg)_25%,var(--surface-3))]' },
  config: { label: 'Pipeline settings and files', tone: 'bg-[color-mix(in_srgb,var(--primary)_45%,var(--surface-3))]' },
  other: { label: 'Other', tone: 'bg-line-3' },
};

export function Storage() {
  const { confirm } = useConfirm();
  const toast = useToast();
  const [r, setR] = useState<Report | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [measuring, setMeasuring] = useState(false);
  const [working, setWorking] = useState<string | null>(null);
  const [showWs, setShowWs] = useState(false);
  const [pruning, setPruning] = useState(false);

  const load = useCallback(async (fresh = false) => {
    setMeasuring(true);
    try { setR(await api<Report>(`/system/storage${fresh ? '?fresh=1' : ''}`)); setErr(null); }
    catch (e) { setErr((e as Error).message); } finally { setMeasuring(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const clean = async (key: string, body: Record<string, unknown>, what: string) => {
    setWorking(key);
    try {
      const res = await api<Cleaned>('/system/storage/clean', { body });
      const msg = res.removed ? `Freed ${bytes(res.freed)}` : 'Nothing to free';
      toast.success(`${what}: ${msg}`, { description: [...res.skipped.map((s) => `Kept ${s}.`), res.note].filter(Boolean).join(' ') || undefined });
      await load();
    } catch (e) { toast.error(`${what}: not done`, { description: (e as Error).message }); }
    setWorking(null);
  };

  const cat = useMemo(() => Object.fromEntries((r?.categories ?? []).map((c) => [c.id, c.bytes])) as Record<CategoryId, number>, [r]);
  if (err && !r) return <Banner tone="fail" className="mt-3">Storage could not be measured: {err}</Banner>;
  if (!r) return <Card className="mt-3"><Skeleton className="h-5 w-40" /><Skeleton className="mt-3 h-3 w-full" /><Skeleton className="mt-4 h-24 w-full" /></Card>;

  const used = r.disk ? r.disk.total - r.disk.free : null;
  const pct = r.disk && used != null ? Math.round((used / r.disk.total) * 100) : null;
  const idle = r.workspaces.filter((w) => !w.busy);
  const idleBytes = idle.reduce((a, w) => a + w.bytes, 0);
  const shownCats = r.categories.filter((c) => c.bytes > 0);

  return (
    <Card className="mt-3" pad={false}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-5 pt-4">
        <h2 className="text-[14px] font-semibold">Storage</h2>
        <span className="text-[13px] text-fg-3">
          EZPipeline uses {bytes(r.total)}{r.disk && used != null ? <> · the disk has {bytes(r.disk.free)} free of {bytes(r.disk.total)} ({pct}% used)</> : null}
        </span>
        <span className="flex-1" />
        <span className="text-[12px] text-fg-3">Measured {ago(r.measuredAt)}</span>
        <Button size="sm" variant="ghost" icon={<RefreshCw className={cx('size-3.5', measuring && 'animate-spin')} />} onClick={() => void load(true)} disabled={measuring}>Measure again</Button>
      </div>

      {/* One bar, by what it is. */}
      <div className="px-5 pt-3">
        <div className="flex h-2.5 gap-[2px] overflow-hidden rounded-full bg-surface-3" role="img" aria-label={shownCats.map((c) => `${CAT[c.id].label} ${bytes(c.bytes)}`).join(', ')}>
          {shownCats.map((c) => <span key={c.id} className={cx('h-full first:rounded-l-full last:rounded-r-full', CAT[c.id].tone)} style={{ width: `${Math.max(0.6, (c.bytes / (r.total || 1)) * 100)}%` }} title={`${CAT[c.id].label}: ${bytes(c.bytes)}`} />)}
        </div>
        <ul className="mt-2.5 flex flex-wrap gap-x-5 gap-y-1.5 text-[12.5px] text-fg-2">
          {shownCats.map((c) => (
            <li key={c.id} className="inline-flex items-center gap-1.5"><span className={cx('size-2 rounded-full', CAT[c.id].tone)} />{CAT[c.id].label} <span className="font-mono text-[12px] text-fg-3">{bytes(c.bytes)}</span></li>
          ))}
        </ul>
      </div>

      {r.busy > 0 && <p className="mx-5 mt-3 rounded-ctl bg-surface-2 px-3 py-2 text-[12.5px] text-fg-2">{r.busy === 1 ? 'A pipeline has a run' : `${r.busy} pipelines have runs`} going or waiting: {r.busy === 1 ? 'its' : 'their'} workspace and runs are left alone.</p>}

      <ul className="mt-4 border-t border-line">
        <Row icon={<HardDrive />} tone={CAT.workspaces.tone} title="Workspaces" size={cat.workspaces}
          text={<>Each pipeline&rsquo;s checkout and build output, kept between runs. A fresh run wipes its workspace anyway: clearing one only loses &ldquo;re-run from a step&rdquo; of its last run.</>}
          action={<Button size="sm" disabled={!idleBytes} loading={working === 'workspaces'} icon={<Trash2 className="size-3.5" />}
            onClick={async () => { if (await confirm({ title: `Clear ${idle.length} idle workspace${idle.length === 1 ? '' : 's'}?`, message: `Frees about ${bytes(idleBytes)}. The next run of each checks out again, so it may take a little longer. Workspaces with a run going or waiting stay.`, confirmText: 'Clear them', isDangerous: true })) void clean('workspaces', { action: 'workspaces' }, 'Workspaces'); }}>
            Clear idle ({bytes(idleBytes)})</Button>}>
          {r.workspaces.length > 0 && (
            <div className="mt-2">
              <button type="button" onClick={() => setShowWs((s) => !s)} className="inline-flex items-center gap-1 text-[12.5px] text-fg-2 hover:text-fg">
                <ChevronRight className={cx('size-3.5 transition-transform', showWs && 'rotate-90')} />{showWs ? 'Hide' : 'Show'} the {r.workspaces.length} workspace{r.workspaces.length === 1 ? '' : 's'}
              </button>
              {showWs && (
                <ul className="mt-2 overflow-hidden rounded-box border border-line">
                  {r.workspaces.map((w) => {
                    const key = `ws:${w.rel}`;
                    return (
                      <li key={w.rel} className="grid grid-cols-[minmax(0,1fr)_120px_76px_auto] items-center gap-3 border-t border-line px-3 py-2 first:border-t-0 max-sm:grid-cols-[minmax(0,1fr)_auto]">
                        <span className="min-w-0">
                          {w.pipelineId
                            ? <Link to={`/pipelines/${encodeURIComponent(w.pipelineId)}`} className="block truncate text-[13px] font-medium hover:underline">{w.name}</Link>
                            : <span className="block truncate text-[13px] font-medium">{w.name} <span className="font-normal text-fg-3">· no pipeline</span></span>}
                          <span className="block truncate text-[11.5px] text-fg-3">{w.group || 'Ungrouped'} · last run {ago(w.lastRunAt, 'never')}</span>
                        </span>
                        <span className="h-1.5 overflow-hidden rounded-full bg-surface-3 max-sm:hidden"><span className={cx('block h-full rounded-full', CAT.workspaces.tone)} style={{ width: `${Math.max(2, (w.bytes / (r.workspaces[0]?.bytes || 1)) * 100)}%` }} /></span>
                        <span className="text-right font-mono text-[12px] text-fg-2 max-sm:hidden">{bytes(w.bytes)}</span>
                        {w.busy ? <Badge tone="run" className="!h-6">In use</Badge> : (
                          <Button size="sm" variant="ghost" loading={working === key} disabled={!w.bytes}
                            onClick={() => void clean(key, w.pipelineId ? { action: 'workspace', pipelineId: w.pipelineId } : { action: 'workspace', rel: w.rel }, `${w.name}'s workspace`)}>Clear</Button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          )}
        </Row>

        <Row icon={<History />} tone={CAT.history.tone} title="Run history" size={cat.history}
          text={<>{r.history.runs.toLocaleString()} run{r.history.runs === 1 ? '' : 's'}{r.history.oldest ? `, the oldest ${ago(r.history.oldest)}` : ''}: {bytes(r.history.logBytes)} of log lines in the database ({r.history.logLines.toLocaleString()} lines) and {bytes(r.history.fileBytes)} of run folders.</>}
          action={<Button size="sm" icon={<Trash2 className="size-3.5" />} disabled={!r.history.runs} onClick={() => setPruning(true)}>Delete old runs…</Button>}>
          {r.history.orphans > 0 && (
            <div className="mt-2 flex flex-wrap items-center gap-2 text-[12.5px] text-fg-2">
              {r.history.orphans} run folder{r.history.orphans === 1 ? '' : 's'} whose run is gone ({bytes(r.history.orphanBytes)}).
              <Button size="sm" variant="ghost" loading={working === 'orphans'} onClick={() => void clean('orphans', { action: 'orphans' }, 'Run folders')}>Remove them</Button>
            </div>
          )}
          {r.history.perPipeline.length > 0 && (
            <p className="mt-1.5 text-[12px] text-fg-3">Most: {r.history.perPipeline.slice(0, 3).map((p) => `${p.name} (${p.runs} runs, ${bytes(p.bytes)})`).join(' · ')}</p>
          )}
        </Row>

        <Row icon={<Database />} tone={CAT.database.tone} title="Database" size={r.database.bytes + r.database.walBytes}
          text={<>Users, settings, run records and their log lines, in one file{r.database.reclaimable > 0 ? <>; {bytes(r.database.reclaimable)} of it is free space that compacting gives back</> : null}. Compacting holds the database for a few seconds, so it waits until nothing runs.</>}
          action={<Button size="sm" loading={working === 'compact'} disabled={r.busy > 0} title={r.busy > 0 ? 'Waits until nothing runs' : undefined} onClick={() => void clean('compact', { action: 'compact' }, 'Database')}>Compact</Button>} />

        <Row icon={<Archive />} tone={CAT.backups.tone} title="Backups" size={cat.backups}
          text={r.backups.length ? 'Copies kept by upgrades and restores. Keep the newest until you are sure you will not go back.' : 'None in the data folder.'}>
          {r.backups.length > 0 && (
            <ul className="mt-2 overflow-hidden rounded-box border border-line">
              {r.backups.map((b) => (
                <li key={b.name} className="flex items-center gap-3 border-t border-line px-3 py-2 first:border-t-0">
                  <span className="min-w-0 flex-1"><code className="block truncate font-mono text-[12.5px]">{b.name}</code><span className="text-[11.5px] text-fg-3">{b.at ? `made ${ago(b.at)}` : ''}</span></span>
                  <span className="font-mono text-[12px] text-fg-2">{bytes(b.bytes)}</span>
                  <Button size="sm" variant="ghost" loading={working === `b:${b.name}`}
                    onClick={async () => { if (await confirm({ title: `Delete ${b.name}?`, message: `Frees ${bytes(b.bytes)}. It cannot be brought back.`, confirmText: 'Delete backup', isDangerous: true })) void clean(`b:${b.name}`, { action: 'backup', name: b.name }, b.name); }}>Delete</Button>
                </li>
              ))}
            </ul>
          )}
        </Row>

        <Row icon={<FolderGit2 />} tone={CAT.gitCache.tone} title="Git cache" size={cat.gitCache} text="Copies of repositories that auto deploy reads. Rebuilt as needed."
          action={<Button size="sm" variant="ghost" loading={working === 'gitCache'} disabled={!cat.gitCache || r.busy > 0} onClick={() => void clean('gitCache', { action: 'gitCache' }, 'Git cache')}>Clear</Button>} />
        <Row icon={<Box />} tone={CAT.exports.tone} title="Exports" size={cat.exports} text="Bundles made by Export, kept for download."
          action={<Button size="sm" variant="ghost" loading={working === 'exports'} disabled={!cat.exports} onClick={() => void clean('exports', { action: 'exports' }, 'Exports')}>Clear</Button>} />
        <Row icon={<ScrollText />} tone={CAT.logs.tone} title="Server logs" size={cat.logs} text="The server's own log files. Clearing keeps the last week."
          action={<Button size="sm" variant="ghost" loading={working === 'logs'} disabled={!cat.logs} onClick={() => void clean('logs', { action: 'logs' }, 'Server logs')}>Clear older</Button>} />
        <Row icon={<Package />} tone={CAT.plugins.tone} title="Plugins" size={cat.plugins} text={<>Command-line tools steps use. Remove one in <Link to="/settings/plugins" className="text-fg-2 underline-offset-2 hover:underline">Settings › Plugins</Link>.</>} />
      </ul>

      <PruneModal open={pruning} onClose={() => setPruning(false)} onDone={async (res) => {
        setPruning(false);
        toast.success(`Deleted ${res.removed} run${res.removed === 1 ? '' : 's'}: freed ${bytes(res.freed)}`, { description: [...res.skipped.map((s) => `Kept ${s}.`), res.note].filter(Boolean).join(' ') || undefined });
        await load();
      }} />
    </Card>
  );
}

function Row({ icon, tone, title, size, text, action, children }: { icon: React.ReactNode; tone: string; title: string; size: number | undefined; text: React.ReactNode; action?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <li className="flex items-start gap-3 border-t border-line px-5 py-3.5 first:border-t-0">
      <span className="relative mt-0.5 grid size-8 shrink-0 place-items-center rounded-ctl bg-surface-2 text-fg-2 [&>svg]:size-4">
        {icon}<span className={cx('absolute -right-0.5 -top-0.5 size-2 rounded-full ring-2 ring-surface', tone)} />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2"><b className="text-[13.5px] font-semibold">{title}</b><span className="font-mono text-[12.5px] text-fg-2">{bytes(size ?? 0)}</span></div>
        <p className="mt-0.5 text-[12.5px] leading-relaxed text-fg-3">{text}</p>
        {children}
      </div>
      {action && <div className="shrink-0 pt-0.5">{action}</div>}
    </li>
  );
}

function PruneModal({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: (r: Cleaned) => void }) {
  const [days, setDays] = useState('30');
  const [keep, setKeep] = useState('10');
  const [images, setImages] = useState(true);
  type Plan = { runs: number; bytes: number; logLines: number; keptWithImages: number };
  const [got, setGot] = useState<{ query: string; plan: Plan } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const k = Math.max(0, Math.floor(Number(keep) || 0));
  const query = `days=${days}&keep=${k}&keepImages=${images ? 1 : 0}`;
  // A plan counted for other settings is no plan: "Counting…" until this one arrives.
  const plan = got?.query === query ? got.plan : null;

  useEffect(() => {
    if (!open) return;
    let off = false;
    const t = window.setTimeout(() => {
      api<Plan>(`/system/storage/runs-plan?${query}`)
        .then((p) => { if (!off) { setGot({ query, plan: p }); setErr(null); } }).catch((e) => { if (!off) setErr((e as Error).message); });
    }, 250);
    return () => { off = true; window.clearTimeout(t); };
  }, [open, query]);

  const go = async () => {
    setBusy(true); setErr(null);
    try { onDone(await api<Cleaned>('/system/storage/clean', { body: { action: 'runs', days: Number(days), keep: k, keepImages: images } })); }
    catch (e) { setErr((e as Error).message); }
    setBusy(false);
  };

  return (
    <Modal open={open} onClose={onClose} size="sm" icon={<History />} iconTone="warn" title="Delete old runs" busy={busy} error={err}
      description="Their logs, steps and folders go. Runs that are going or waiting are never touched."
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="danger" loading={busy} disabled={!plan || plan.runs === 0} onClick={() => void go()}>{plan ? `Delete ${plan.runs.toLocaleString()} run${plan.runs === 1 ? '' : 's'}` : 'Delete'}</Button></>}>
      <div className="flex flex-col gap-4">
        <div className="grid grid-cols-2 gap-3">
          <Field label="Older than">
            <Select value={days} onChange={(e) => setDays(e.target.value)}>
              <option value="7">7 days</option><option value="30">30 days</option><option value="90">90 days</option><option value="180">6 months</option><option value="365">a year</option>
            </Select>
          </Field>
          <Field label="Keep per pipeline" hint="Its newest, whatever their age">
            <Input type="number" min={0} max={1000} value={keep} onChange={(e) => setKeep(e.target.value)} />
          </Field>
        </div>
        <Checkbox checked={images} onChange={setImages} label="Keep runs that pushed an image" hint="A rollback goes back to one of those." />
        <p className="rounded-ctl bg-surface-2 px-3 py-2.5 text-[13px] text-fg-2">
          {!plan ? 'Counting…' : plan.runs === 0 ? 'Nothing matches: every run is newer, or among the ones kept.'
            : <>Deletes <b className="text-fg">{plan.runs.toLocaleString()} run{plan.runs === 1 ? '' : 's'}</b> and about <b className="text-fg">{bytes(plan.bytes)}</b> ({plan.logLines.toLocaleString()} log lines).{plan.keptWithImages ? ` Keeps ${plan.keptWithImages} that pushed an image.` : ''}</>}
        </p>
      </div>
    </Modal>
  );
}
