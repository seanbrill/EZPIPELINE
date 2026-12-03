/**
 * A group's settings, in a drawer over Pipelines (design R4, f159).
 *
 * Opened from a group header's Settings or any of its chips, so the list stays
 * behind it. Tabs: Environment, Resources, Auto deploy, Credentials, General.
 * Each tab is the same component a pipeline's page and Settings use.
 */
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { FileArchive, FolderOpen, FolderPlus, Trash2, Upload, X } from 'lucide-react';
import { api } from '../../lib/api';
import type { GroupTab } from '../../lib/urls';
import { useLive } from '../../contexts/LiveContext';
import { useAuth } from '../../contexts/AuthContext';
import { useConfirm } from '../../contexts/ConfirmationContext';
import { useToast } from '../../contexts/ToastContext';
import { Drawer } from '../ui/Drawer';
import { Tabs } from '../ui/Tabs';
import { Button, IconButton } from '../ui/Button';
import { Field, Input } from '../ui/Field';
import { ExportModal } from '../data/ExportModal';
import GitCredentialManager from '../Shared/GitCredentialManager';
import { EnvPanel } from './EnvPanel';
import { ResourcesPanel } from './ResourcesPanel';
import { WatchesPanel } from './WatchesPanel';
import type { GroupSummary } from './useGroupSummary';

const TABS: { id: GroupTab; label: string }[] = [
  { id: 'environment', label: 'Environment' }, { id: 'resources', label: 'Resources' }, { id: 'auto-deploy', label: 'Auto deploy' },
  { id: 'credentials', label: 'Credentials' }, { id: 'general', label: 'General' },
];

interface GroupDrawerProps {
  group: string | null;
  tab: GroupTab;
  summary?: GroupSummary;
  onTab: (t: GroupTab) => void;
  onClose: () => void;
  /** After a rename or delete: where the group went (null when deleted). */
  onMoved: (to: string | null) => void;
  onNewSubgroup: (parent: string) => void;
  /** Something the group shares changed: its counts need reading again. */
  onChanged?: () => void;
}

export function GroupDrawer({ group, tab, summary, onTab, onClose, onMoved, onNewSubgroup, onChanged }: GroupDrawerProps) {
  const { pipelines } = useLive();
  const inside = group ? pipelines.filter((p) => (p.group ?? '') === group || (p.group ?? '').startsWith(`${group}/`)) : [];
  const name = group?.split('/').pop() ?? '';
  const count = (t: GroupTab) => (t === 'environment' ? summary?.variables : t === 'resources' ? summary?.files : t === 'auto-deploy' ? summary?.watchCount : t === 'credentials' ? summary?.credentials : undefined) || undefined;
  return (
    <Drawer open={!!group} onClose={onClose} label={`${name} settings`}>
      {group && (
        <>
          <header className="flex items-start gap-3.5 px-6 pb-0 pt-5">
            <span className="grid size-10 shrink-0 place-items-center rounded-box border border-primary-line bg-primary-soft text-primary-hi"><FolderOpen className="size-[18px]" /></span>
            <div className="min-w-0 flex-1">
              <h2 className="truncate text-[19px] font-semibold tracking-[-0.01em]">{group.split('/').join(' / ')}</h2>
              <p className="mt-1 line-clamp-2 text-[13px] text-fg-3">
                {inside.length === 0 ? 'No pipelines in it yet. What you set here is given to every pipeline you add.'
                  : <>Shared by its {inside.length === 1 ? 'pipeline' : `${inside.length} pipelines`}: {inside.map((p) => p.appName).join(', ')}</>}
              </p>
            </div>
            <IconButton label="Close" onClick={onClose}><X className="size-4" /></IconButton>
          </header>
          <Tabs className="mt-3 px-6" value={tab} onChange={onTab} items={TABS.map((t) => ({ id: t.id, label: t.label, count: count(t.id) }))} />
          <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
            {tab === 'environment' && <EnvPanel scope={{ group }} note={false} onChange={onChanged} />}
            {tab === 'resources' && <ResourcesPanel scope={{ group }} />}
            {tab === 'auto-deploy' && <WatchesPanel group={group} onCredentials={() => onTab('credentials')} onChange={onChanged} />}
            {tab === 'credentials' && <GitCredentialManager group={group} />}
            {tab === 'general' && <General group={group} pipelines={inside.length} onMoved={onMoved} onNewSubgroup={onNewSubgroup} />}
          </div>
          {tab === 'environment' && (
            <footer className="border-t border-line px-6 py-3 text-[12px] leading-relaxed text-fg-3">
              Saved as you go · a description is kept in the .env file as a comment · a secret stays hidden until someone who may change it reveals it, and each reveal is in the audit log · secrets print as [REDACTED] in run logs
            </footer>
          )}
        </>
      )}
    </Drawer>
  );
}

function General({ group, pipelines, onMoved, onNewSubgroup }: { group: string; pipelines: number; onMoved: (to: string | null) => void; onNewSubgroup: (parent: string) => void }) {
  const { isAdmin } = useAuth();
  const { confirm } = useConfirm();
  const toast = useToast();
  const nav = useNavigate();
  const { refresh } = useLive();
  const parent = group.split('/').slice(0, -1).join('/');
  const [path, setPath] = useState(group);
  const [busy, setBusy] = useState(false);
  const [exporting, setExporting] = useState(false);
  const target = path.split('/').map((s) => s.trim()).filter(Boolean).join('/');

  const rename = async () => {
    setBusy(true);
    try {
      await api('/config/rename-folder', { body: { type: 'yaml', oldPath: group, newPath: target } });
      toast.success(`${group} is now ${target}`, { description: 'Its pipelines, environment, files, credentials and watches went with it.' });
      await refresh();
      onMoved(target);
    } catch (e) { toast.error('Could not rename it', { description: (e as Error).message }); }
    setBusy(false);
  };

  const remove = async () => {
    if (!(await confirm({ title: `Delete ${group}?`, message: 'It has no pipelines. Its environment, files and credentials are deleted with it.', confirmText: 'Delete group', isDangerous: true }))) return;
    try {
      await api('/config/delete-folder', { body: { type: 'yaml', path: group } });
      toast.success(`${group} deleted`);
      await refresh();
      onMoved(null);
    } catch (e) { toast.error('Could not delete it', { description: (e as Error).message }); }
  };

  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-3">
        <h3 className="text-[14px] font-semibold">Name and place</h3>
        <Field label="Group path" hint={isAdmin ? 'Rename it, or move it under another group with a slash: Clients/Acme.' : 'Only an admin can rename a group.'}>
          <Input mono value={path} disabled={!isAdmin} onChange={(e) => setPath(e.target.value)} />
        </Field>
        <div><Button disabled={!isAdmin || !target || target === group} loading={busy} onClick={() => void rename()}>Rename</Button></div>
      </section>
      <section className="flex flex-col gap-3 border-t border-line pt-5">
        <h3 className="text-[14px] font-semibold">Subgroups and bundles</h3>
        <div className="flex flex-wrap gap-2">
          <Button icon={<FolderPlus className="size-4" />} onClick={() => onNewSubgroup(group)}>New subgroup</Button>
          {isAdmin && <Button icon={<FileArchive className="size-4" />} onClick={() => setExporting(true)}>Export group…</Button>}
          {isAdmin && <Button icon={<Upload className="size-4" />} onClick={() => nav(`/import?into=${encodeURIComponent(group)}`)}>Import into {group.split('/').pop()}…</Button>}
        </div>
        {parent && <p className="text-[12.5px] text-fg-3">Inside {parent}: it gets {parent}&rsquo;s environment, files and credentials too, and its own win.</p>}
      </section>
      <section className="flex flex-col gap-3 border-t border-line pt-5">
        <h3 className="text-[14px] font-semibold text-fail">Delete</h3>
        {pipelines > 0 ? (
          <p className="text-[13px] text-fg-2">It holds {pipelines} pipeline{pipelines === 1 ? '' : 's'}. Move or delete {pipelines === 1 ? 'it' : 'them'} first (⋯ on a pipeline), so no run history is lost by accident.</p>
        ) : (
          <div><Button variant="danger" icon={<Trash2 className="size-4" />} disabled={!isAdmin} onClick={() => void remove()}>Delete {group.split('/').pop()}</Button></div>
        )}
      </section>
      <ExportModal open={exporting} onClose={() => setExporting(false)} initial={{ type: 'group', group }} />
    </div>
  );
}
