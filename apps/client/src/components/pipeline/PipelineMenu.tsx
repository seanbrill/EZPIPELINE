/**
 * A pipeline's ⋯ menu (R2, f157): Run from a step, Duplicate, Move to group,
 * Export, Delete; and, on a block showing one run, that run's own entries.
 *
 * The same items on every block and on the pipeline's page, so a pipeline is
 * managed from wherever it is shown. Returns the entries and the dialogs they
 * open; the caller puts the dialogs anywhere in its tree.
 */
import { useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { Copy, FileArchive, FolderInput, Link2, ListStart, Trash2, Undo2, Zap } from 'lucide-react';
import { api } from '../../lib/api';
import { useLive } from '../../contexts/LiveContext';
import { useAuth } from '../../contexts/AuthContext';
import { useConfirm } from '../../contexts/ConfirmationContext';
import { useToast } from '../../contexts/ToastContext';
import type { BuildHistoryEntry, PipelineInfo } from '../../types/build';
import { Button } from '../ui/Button';
import { Field, Input, Select } from '../ui/Field';
import { Modal } from '../ui/Modal';
import type { MenuEntry } from '../ui/Menu';
import { ExportModal } from '../data/ExportModal';
import { useRunActions } from '../run/useRunActions';
import { isGate } from '../run/gates';
import { pressState } from '../../helpers/anytime';
import { allGroups } from '../shell/useRuns';

type Dialog = 'from-step' | 'duplicate' | 'move' | 'export' | null;

/**
 * What moves when a pipeline changes group. A bundle (Group/Name/pipeline.yaml
 * with its .pipeline marker) moves as its folder, environment and files and
 * all. An older loose file (Group/name.yaml, or Group/yaml/name.yaml) moves on
 * its own: moving its folder would move the whole group.
 */
function moveSource(p: PipelineInfo): { from: string; name: string } | null {
  const parts = (p.filePath ?? '').split('/').filter(Boolean);
  const file = parts.pop();
  if (!file || (p.filePath ?? '').startsWith('/')) return null;
  const dir = parts[parts.length - 1];
  if (dir && dir !== 'yaml' && parts.slice(0, -1).join('/') === (p.group ?? '')) return { from: parts.join('/'), name: dir };
  return { from: [...parts, file].join('/'), name: file };
}

export function usePipelineMenu(p: PipelineInfo | undefined, run?: BuildHistoryEntry) {
  const [dialog, setDialog] = useState<Dialog>(null);
  const { isAdmin } = useAuth();
  const { confirm } = useConfirm();
  const toast = useToast();
  const nav = useNavigate();
  const { refresh, history } = useLive();
  const actions = useRunActions();

  const remove = async () => {
    if (!p) return;
    const fp = await api<{ runs: number; schedules: number; watches: number; live: number }>(`/pipelines/${encodeURIComponent(p.id)}/footprint`).catch(() => null);
    if (fp?.live) { toast.error('A run of this pipeline is going', { description: 'Cancel it first, then delete the pipeline.' }); return; }
    const parts = fp ? [`${fp.runs} run${fp.runs === 1 ? '' : 's'} and their logs`, fp.schedules ? `${fp.schedules} schedule${fp.schedules === 1 ? '' : 's'}` : '', fp.watches ? `${fp.watches} branch watch${fp.watches === 1 ? '' : 'es'}` : '', 'its files, environment and resources'].filter(Boolean) : ['its files and history'];
    const ok = await confirm({ title: `Delete ${p.appName}?`, message: <>This removes {parts.join(', ')}. It cannot be undone.</>, confirmText: 'Delete pipeline', isDangerous: true, requireText: p.appName });
    if (!ok) return;
    try {
      await api(`/pipelines/${encodeURIComponent(p.id)}`, { method: 'DELETE', body: { confirm: p.appName } });
      toast.success(`${p.appName} deleted`);
      await refresh();
      if (window.location.pathname.startsWith(`/pipelines/${encodeURIComponent(p.id)}`)) nav('/pipelines');
    } catch (e) { toast.error('Could not delete it', { description: (e as Error).message }); }
  };

  const canRun = !!p && p.permissions?.canRun !== false;
  const canEdit = !!p && p.permissions?.canEditYaml !== false;
  const live = run && (run.status === 'running' || run.status === 'paused');
  const steps = (p?.steps ?? []).filter((s) => !isGate(s.type) && s.type !== 'action');

  const items = useMemo<MenuEntry[]>(() => {
    const out: MenuEntry[] = [];
    if (run) {
      // The run's own buttons (steps of `type: action`), as the run page's Actions menu had them.
      const anytime = run.steps.map((s, i) => ({ s, i })).filter(({ s }) => s.type === 'action');
      if (canRun && anytime.length) {
        out.push({ heading: 'Actions' });
        // The same rules and words as the button on its tile (helpers/anytime.ts).
        const newer = history.filter((h) => h.pipelineId === run.pipelineId && h.buildNumber > run.buildNumber);
        for (const { s, i } of anytime) {
          const st = pressState(run, i, newer);
          out.push({
            label: s.name, text: s.name, hint: st.why ?? s.description, icon: <Zap className="size-4" />,
            disabled: st.kind !== 'ready',
            onSelect: () => void actions.press(run, s.name, !!s.confirm),
          });
        }
        out.push({ separator: true });
      }
      out.push({ label: 'Copy link to this run', icon: <Link2 className="size-4" />, onSelect: () => {
        void navigator.clipboard?.writeText(`${window.location.origin}/runs/${run.id}`).then(() => toast.info('Link copied'));
      } });
      if (canRun && run.status === 'success' && (run.artifacts ?? []).some((a) => a.rollbackable)) {
        out.push({ label: 'Roll back to this run', icon: <Undo2 className="size-4" />, onSelect: () => void actions.rollback(run) });
      }
    }
    if (p) {
      if (out.length) out.push({ separator: true });
      if (canRun && steps.length > 1) out.push({ label: 'Run from a step…', icon: <ListStart className="size-4" />, disabled: !!live, onSelect: () => setDialog('from-step') });
      if (canEdit) {
        out.push({ label: 'Duplicate…', icon: <Copy className="size-4" />, onSelect: () => setDialog('duplicate') });
        out.push({ label: 'Move to group…', icon: <FolderInput className="size-4" />, onSelect: () => setDialog('move') });
      }
      if (isAdmin) out.push({ label: 'Export…', icon: <FileArchive className="size-4" />, onSelect: () => setDialog('export') });
    }
    const danger: MenuEntry[] = [];
    if (run && isAdmin && !live) danger.push({ label: 'Delete this run…', icon: <Trash2 className="size-4" />, danger: true, onSelect: () => void actions.removeRun(run) });
    if (p && canEdit) danger.push({ label: 'Delete pipeline…', icon: <Trash2 className="size-4" />, danger: true, onSelect: () => void remove() });
    if (danger.length && out.length) out.push({ separator: true });
    return [...out, ...danger];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p, run, canRun, canEdit, isAdmin, live, steps.length, history]);

  const dialogs: ReactNode = p ? (
    <>
      {dialog === 'from-step' && <FromStepModal p={p} onClose={() => setDialog(null)} onPick={(name) => { setDialog(null); void actions.run(p, { open: true, fromStep: name }); }} />}
      {dialog === 'duplicate' && <DuplicateModal p={p} onClose={() => setDialog(null)} />}
      {dialog === 'move' && <MoveModal p={p} onClose={() => setDialog(null)} />}
      <ExportModal open={dialog === 'export'} onClose={() => setDialog(null)} initial={{ type: 'pipeline', pipeline: p.id }} />
    </>
  ) : null;

  return { items, dialogs, remove };
}

function FromStepModal({ p, onClose, onPick }: { p: PipelineInfo; onClose: () => void; onPick: (name: string) => void }) {
  const steps = (p.steps ?? []).map((s, i) => ({ ...s, n: i + 1 })).filter((s) => s.type !== 'action');
  return (
    <Modal open onClose={onClose} size="sm" icon={<ListStart />} title={`Run ${p.appName} from a step`}
      description="The steps before it are skipped. Its workspace starts fresh, so a step that needs an earlier one's files may fail.">
      <ol className="flex max-h-[50vh] flex-col overflow-y-auto rounded-box border border-line">
        {steps.map((s) => (
          <li key={s.n} className="border-b border-line last:border-0">
            <button type="button" disabled={isGate(s.type)} onClick={() => onPick(s.name)}
              className="flex w-full items-center gap-3 px-3 py-2.5 text-left text-[13.5px] hover:bg-surface-3 disabled:cursor-not-allowed disabled:opacity-50">
              <span className="w-6 font-mono text-[12px] text-fg-3">{String(s.n).padStart(2, '0')}</span>
              <span className="min-w-0 flex-1 truncate">{s.name}</span>
              {isGate(s.type) && <span className="text-[12px] text-warn">gate</span>}
            </button>
          </li>
        ))}
      </ol>
    </Modal>
  );
}

function DuplicateModal({ p, onClose }: { p: PipelineInfo; onClose: () => void }) {
  const { pipelines, refresh } = useLive();
  const toast = useToast();
  const groups = allGroups(pipelines);
  const [name, setName] = useState(`${p.appName} copy`);
  const [group, setGroup] = useState(p.group ?? '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const go = async () => {
    setBusy(true); setErr(null);
    try {
      await api('/config/copy-pipeline', { body: { sourceId: p.id, name: name.trim(), group } });
      toast.success(`${name.trim()} created from ${p.appName}`);
      await refresh();
      onClose();
    } catch (e) { setErr((e as Error).message); }
    setBusy(false);
  };
  return (
    <Modal open onClose={onClose} size="sm" icon={<Copy />} title={`Duplicate ${p.appName}`} busy={busy} error={err} onSubmit={() => void go()}
      description="Its steps, environment and resource files are copied. Runs, schedules and branch watches are not."
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} disabled={!name.trim()} onClick={() => void go()}>Duplicate</Button></>}>
      <div className="flex flex-col gap-4">
        <Field label="Name"><Input autoFocus value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="Group">
          <Select value={group} onChange={(e) => setGroup(e.target.value)}>
            <option value="">No group</option>
            {groups.map((g) => <option key={g} value={g}>{g}</option>)}
          </Select>
        </Field>
      </div>
    </Modal>
  );
}

function MoveModal({ p, onClose }: { p: PipelineInfo; onClose: () => void }) {
  const { pipelines, refresh } = useLive();
  const toast = useToast();
  const groups = allGroups(pipelines);
  const [group, setGroup] = useState(p.group ?? '');
  const [newGroup, setNewGroup] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const target = (group === '__new' ? newGroup : group).split('/').map((s) => s.trim()).filter(Boolean).join('/');
  const src = moveSource(p);
  const go = async () => {
    if (!src) return;
    setBusy(true); setErr(null);
    try {
      await api('/config/move', { body: { type: 'yaml', currentPath: src.from, newPath: target ? `${target}/${src.name}` : src.name } });
      toast.success(`${p.appName} moved to ${target || 'no group'}`);
      await refresh();
      onClose();
    } catch (e) { setErr((e as Error).message); }
    setBusy(false);
  };
  return (
    <Modal open onClose={onClose} size="sm" icon={<FolderInput />} title={`Move ${p.appName}`} busy={busy} error={err} onSubmit={() => void go()}
      description="It takes its environment and files with it, and starts using the new group's shared settings."
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} disabled={!src || target === (p.group ?? '') || (group === '__new' && !target)} onClick={() => void go()}>Move</Button></>}>
      <div className="flex flex-col gap-4">
        <Field label="To group">
          <Select value={group} onChange={(e) => setGroup(e.target.value)}>
            <option value="">No group</option>
            {groups.map((g) => <option key={g} value={g}>{g}{g === p.group ? ' (now)' : ''}</option>)}
            <option value="__new">A new group…</option>
          </Select>
        </Field>
        {group === '__new' && <Field label="New group" hint="Use / for a subgroup: Clients/Acme"><Input autoFocus value={newGroup} onChange={(e) => setNewGroup(e.target.value)} /></Field>}
      </div>
    </Modal>
  );
}
