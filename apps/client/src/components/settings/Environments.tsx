/**
 * Environments (2.1.0, design f180): the tag a pipeline wears and its colour.
 *
 *  - EnvironmentsAdmin: Settings › Environments, the list everywhere. Name, the
 *    tag as it shows, a colour (ten, or a hex), how many pipelines wear it.
 *    Renaming renames it in every pipeline; one in use is deleted only once
 *    nothing wears it. Names pipelines wear that no list has: Add it.
 *  - GroupEnvironments: a group's Environments tab. Ones it adds for itself
 *    and the groups inside it, and the ones from further up, any of which it
 *    can colour differently for its own pipelines (Reset goes back).
 *  - ColorPicker: the swatches and the hex.
 */
import { useState } from 'react';
import { Check, ChevronDown, MoreHorizontal, Pencil, Plus, Trash2 } from 'lucide-react';
import { api } from '../../lib/api';
import { useToast } from '../../contexts/ToastContext';
import { useConfirm } from '../../contexts/ConfirmationContext';
import { ENV_PALETTE, colorLabel, scopesOf, setEnvironments, useEnvironments } from '../../hooks/useEnvironments';
import type { EnvData, EnvRow } from '../../hooks/useEnvironments';
import { Button, IconButton } from '../ui/Button';
import { EnvTag, Swatch } from '../ui/EnvTag';
import { Input } from '../ui/Field';
import { Menu } from '../ui/Menu';
import { Popover } from '../ui/Popover';
import { Skeleton } from '../ui/Feedback';
import { Modal } from '../ui/Modal';
import { cx } from '../ui/cx';

const NAME = /^[A-Za-z0-9][\w.-]{0,29}$/;

/* ── Colour ──────────────────────────────────────────────────────────────── */

export function ColorPicker({ value, onChange, label = 'Colour', disabled }: { value: string; onChange: (c: string) => void; label?: string; disabled?: boolean }) {
  const [hex, setHex] = useState(value.startsWith('#') ? value : '');
  const okHex = /^#?[0-9a-f]{6}$/i.test(hex.trim());
  if (disabled) return <span className="inline-flex h-8 items-center gap-2 px-2 text-[12.5px] text-fg-2"><Swatch color={value} />{colorLabel(value)}</span>;
  return (
    <Popover hover={false} width={292} align="end" triggerLabel={`${label}: ${colorLabel(value)}`}
      triggerClassName="inline-flex h-8 items-center gap-2 rounded-ctl border border-line-2 bg-surface-2 px-2.5 text-[12.5px] text-fg-2 hover:border-line-3 aria-expanded:border-primary-line"
      trigger={<><Swatch color={value} /><span className="w-[52px] truncate text-left">{colorLabel(value)}</span><ChevronDown className="size-3.5 text-fg-3" /></>}>
      <div className="p-3">
        <div className="grid grid-cols-5 gap-2">
          {ENV_PALETTE.map((p) => (
            <button key={p.id} type="button" title={p.label} aria-label={p.label} aria-pressed={value === p.id} onClick={() => onChange(p.id)}
              className={cx('grid size-8 place-items-center rounded-full transition-transform hover:scale-110', value === p.id && 'ring-2 ring-fg ring-offset-2 ring-offset-chrome')}
              style={{ background: p.hex }}>
              {value === p.id && <Check className="size-4 text-black/70" strokeWidth={3} />}
            </button>
          ))}
        </div>
        <form className="mt-3 flex items-center gap-2" onSubmit={(e) => { e.preventDefault(); if (okHex) onChange(`#${hex.trim().replace(/^#/, '').toLowerCase()}`); }}>
          <span className="text-[12px] text-fg-3">or</span>
          <Input mono value={hex} onChange={(e) => setHex(e.target.value)} placeholder="#60a5fa" aria-label="A colour as hex" className="!h-8 flex-1" />
          <Button size="sm" type="submit" disabled={!okHex}>Use</Button>
        </form>
      </div>
    </Popover>
  );
}

/* ── Shared calls ────────────────────────────────────────────────────────── */

function useEnvCalls() {
  const toast = useToast();
  const { confirm } = useConfirm();
  const call = async (path: string, init: { method?: string; body: unknown }) => {
    try { const d = await api<EnvData>(path, init); setEnvironments(d); return d; } catch (e) { toast.error((e as Error).message); return null; }
  };
  return {
    put: (group: string, name: string, color: string) => call('/environments', { method: 'PUT', body: { group, name, color } }),
    remove: (group: string, name: string) => call('/environments', { method: 'DELETE', body: { group, name } }),
    rename: async (group: string, name: string, to: string) => {
      const d = await call('/environments/rename', { body: { group, name, to } }) as (EnvData & { pipelines?: number }) | null;
      if (d) toast.success(`${name} is now ${to}`, { description: d.pipelines ? `In ${d.pipelines} pipeline${d.pipelines === 1 ? '' : 's'} too: their YAML says environment: ${to}.` : undefined });
      return d;
    },
    confirm,
  };
}

/** Click the name to rename it; Enter saves, Esc leaves it. */
function NameCell({ name, editing, onDone }: { name: string; editing: boolean; onDone: (to: string | null) => void }) {
  const [v, setV] = useState(name);
  if (!editing) return <span className="truncate font-mono text-[13px]">{name}</span>;
  const bad = !NAME.test(v.trim());
  return (
    <form className="flex items-center gap-1.5" onSubmit={(e) => { e.preventDefault(); if (!bad) onDone(v.trim()); }}>
      <Input mono autoFocus value={v} onChange={(e) => setV(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onDone(null); } }}
        aria-label={`New name for ${name}`} aria-invalid={bad} className="!h-8 w-[150px]" />
      <IconButton size="sm" type="submit" label="Save the name" disabled={bad}><Check className="size-4" /></IconButton>
    </form>
  );
}

/** "Name it" row: a name, a colour, Add. */
function AddRow({ placeholder, taken, onAdd, cta = 'Add' }: { placeholder: string; taken: (n: string) => boolean; onAdd: (name: string, color: string) => Promise<unknown>; cta?: string }) {
  const [name, setName] = useState('');
  const [color, setColor] = useState('slate');
  const [busy, setBusy] = useState(false);
  const n = name.trim();
  const why = !n ? null : !NAME.test(n) ? 'One short word: letters, digits, dots, dashes.' : taken(n) ? `${n} is already there.` : null;
  return (
    <div>
      <form className="flex items-center gap-2" onSubmit={async (e) => {
        e.preventDefault(); if (!n || why) return;
        setBusy(true); const ok = await onAdd(n, color); setBusy(false);
        if (ok) { setName(''); setColor('slate'); }
      }}>
        <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={placeholder} aria-label="New environment's name" className="flex-1" />
        <ColorPicker value={color} onChange={setColor} />
        <Button type="submit" variant="primary" icon={<Plus className="size-4" />} loading={busy} disabled={!n || !!why}>{cta}</Button>
      </form>
      {why && <p className="mt-1.5 text-[12px] text-fail">{why}</p>}
    </div>
  );
}

/* ── Settings › Environments ─────────────────────────────────────────────── */

export function EnvironmentsAdmin() {
  const d = useEnvironments();
  const calls = useEnvCalls();
  const [editing, setEditing] = useState<string | null>(null);
  if (!d) return <Skeleton className="h-64 w-full" />;
  const taken = (n: string) => d.everywhere.some((r) => r.name.toLowerCase() === n.toLowerCase());

  return (
    <div className="flex flex-col gap-4">
      <div className="overflow-hidden rounded-box border border-line">
        <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_132px_72px_36px] items-center gap-3 bg-bg-2 px-3.5 py-2 font-mono text-[10.5px] uppercase tracking-[0.06em] text-fg-3 max-sm:grid-cols-[minmax(0,1fr)_132px_36px]">
          <span>Name</span><span className="max-sm:hidden">Tag</span><span>Colour</span><span className="max-sm:hidden">Pipelines</span><span />
        </div>
        {d.everywhere.length === 0 && <p className="border-t border-line px-3.5 py-4 text-[13px] text-fg-3">None yet. Add the first below.</p>}
        {d.everywhere.map((r) => (
          <div key={r.name} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_132px_72px_36px] items-center gap-3 border-t border-line px-3.5 py-2 max-sm:grid-cols-[minmax(0,1fr)_132px_36px]">
            <NameCell name={r.name} editing={editing === r.name} onDone={async (to) => { setEditing(null); if (to && to !== r.name) await calls.rename('', r.name, to); }} />
            <span className="max-sm:hidden"><EnvTag env={r.name} color={r.color} /></span>
            <ColorPicker value={r.color} onChange={(c) => void calls.put('', r.name, c)} />
            <span className="font-mono text-[12.5px] text-fg-3 max-sm:hidden">{r.pipelines}</span>
            <Menu title={r.name} trigger={<IconButton size="sm" label={`More for ${r.name}`}><MoreHorizontal className="size-4" /></IconButton>} items={[
              { label: 'Rename…', icon: <Pencil className="size-4" />, onSelect: () => setEditing(r.name) },
              { separator: true },
              {
                label: r.pipelines ? `In use by ${r.pipelines}` : 'Delete', icon: <Trash2 className="size-4" />, danger: true, disabled: r.pipelines > 0,
                onSelect: async () => {
                  if (await calls.confirm({ title: `Delete ${r.name}?`, message: 'No pipeline wears it. Groups that coloured it lose that colour too.', confirmText: 'Delete', isDangerous: true })) void calls.remove('', r.name);
                },
              },
            ]} />
          </div>
        ))}
      </div>
      <AddRow placeholder="New environment, e.g. qa" taken={taken} onAdd={(n, c) => calls.put('', n, c)} />
      <p className="text-[12.5px] text-fg-3">Renaming one renames it in every pipeline that wears it. One in use is deleted only once no pipeline has it. A group can add its own, or colour one differently, in its settings.</p>

      {d.unlisted.length > 0 && (
        <div className="mt-2 flex flex-col gap-2">
          <h3 className="text-[13.5px] font-semibold">Worn, but in no list</h3>
          <p className="-mt-1 text-[12.5px] text-fg-3">From an import, or typed into a pipeline&rsquo;s YAML. They show grey until a list has them.</p>
          {d.unlisted.map((u) => (
            <div key={u.name} className="flex items-center gap-3 rounded-box border border-line bg-surface px-3.5 py-2">
              <EnvTag env={u.name} />
              <span className="min-w-0 flex-1 truncate text-[12.5px] text-fg-3">{u.pipelines} pipeline{u.pipelines === 1 ? '' : 's'}{u.groups.filter(Boolean).length ? ` in ${u.groups.filter(Boolean).join(', ')}` : ''}</span>
              <Button size="sm" icon={<Plus className="size-3.5" />} onClick={() => void calls.put('', u.name, 'slate')}>Add it</Button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/* ── A group's Environments tab ──────────────────────────────────────────── */

export function GroupEnvironments({ group, canWrite }: { group: string; canWrite: boolean }) {
  const d = useEnvironments();
  const calls = useEnvCalls();
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  if (!d) return <Skeleton className="h-48 w-full" />;
  const name = group.split('/').pop();
  const lower = (s: string) => s.toLowerCase();
  const above = scopesOf(group).slice(1); // the groups it is in, nearest first, then everywhere
  const rowsAt = (s: string): EnvRow[] => (s ? d.groups[s] ?? [] : d.everywhere);
  const knownAbove = (n: string) => above.some((s) => rowsAt(s).some((r) => lower(r.name) === lower(n)));
  const own = rowsAt(group);
  const added = own.filter((r) => !knownAbove(r.name));
  const tint = new Map(own.filter((r) => knownAbove(r.name)).map((r) => [lower(r.name), r]));
  // From further up: each name once, where it is nearest.
  const seen = new Set<string>();
  const inherited: { scope: string; row: EnvRow }[] = [];
  for (const s of above) for (const r of rowsAt(s)) if (!seen.has(lower(r.name))) { seen.add(lower(r.name)); inherited.push({ scope: s, row: r }); }
  const taken = (n: string) => own.some((r) => lower(r.name) === lower(n)) || knownAbove(n);

  return (
    <div className="flex flex-col gap-5">
      <section className="flex flex-col gap-2">
        <h3 className="font-mono text-[10.5px] uppercase tracking-[0.08em] text-fg-3">Added for {name} and its subgroups</h3>
        {added.map((r) => (
          <div key={r.name} className="flex items-center gap-3 rounded-box border border-line bg-surface px-3.5 py-2">
            {editing === r.name
              ? <NameCell name={r.name} editing onDone={async (to) => { setEditing(null); if (to && to !== r.name) await calls.rename(group, r.name, to); }} />
              : <EnvTag env={r.name} color={r.color} />}
            <span className="flex-1" />
            <ColorPicker value={r.color} disabled={!canWrite} onChange={(c) => void calls.put(group, r.name, c)} />
            {canWrite && (
              <Menu title={r.name} trigger={<IconButton size="sm" label={`More for ${r.name}`}><MoreHorizontal className="size-4" /></IconButton>} items={[
                { label: 'Rename…', icon: <Pencil className="size-4" />, onSelect: () => setEditing(r.name) },
                { separator: true },
                { label: 'Delete', icon: <Trash2 className="size-4" />, danger: true, onSelect: async () => {
                  if (await calls.confirm({ title: `Delete ${r.name}?`, message: `Only once no pipeline in ${name} wears it.`, confirmText: 'Delete', isDangerous: true })) void calls.remove(group, r.name);
                } },
              ]} />
            )}
          </div>
        ))}
        {canWrite && (adding ? (
          <AddRow placeholder={`New environment for ${name}, e.g. preview`} taken={taken} onAdd={async (n, c) => { const ok = await calls.put(group, n, c); if (ok) setAdding(false); return ok; }} />
        ) : (
          <button type="button" onClick={() => setAdding(true)}
            className="flex items-center gap-2 rounded-box border border-dashed border-line-2 px-3.5 py-2.5 text-left text-[13px] text-fg-2 hover:border-primary-line hover:text-fg">
            <Plus className="size-4 text-primary-hi" />Add an environment for {name}
          </button>
        ))}
        {!canWrite && added.length === 0 && <p className="text-[12.5px] text-fg-3">None. Changing these needs edit rights on {name}.</p>}
      </section>

      <section className="flex flex-col gap-2">
        <h3 className="font-mono text-[10.5px] uppercase tracking-[0.08em] text-fg-3">From further up</h3>
        {inherited.map(({ scope, row }) => {
          const here = tint.get(lower(row.name));
          const from = scope ? scope.split('/').pop() : 'everywhere';
          return (
            <div key={row.name} className="flex items-center gap-3 rounded-box border border-line bg-surface px-3.5 py-2">
              <EnvTag env={row.name} color={here?.color ?? row.color} />
              <span className="flex-1" />
              {here ? (
                <>
                  <span className="text-[12.5px] text-fg-2 max-sm:hidden">{colorLabel(here.color)} here</span>
                  <span className="text-[12px] text-fg-3 max-sm:hidden">{colorLabel(row.color)} {scope ? `in ${from}` : 'everywhere'}</span>
                  {canWrite && <ColorPicker value={here.color} onChange={(c) => void calls.put(group, row.name, c)} />}
                  {canWrite && <Button size="sm" variant="ghost" onClick={() => void calls.remove(group, row.name)}>Reset</Button>}
                </>
              ) : canWrite ? (
                <ColorPicker label={`Colour ${row.name} in ${name}`} value={row.color} onChange={(c) => { if (c !== row.color) void calls.put(group, row.name, c); }} />
              ) : (
                <span className="text-[12.5px] text-fg-3">{colorLabel(row.color)}</span>
              )}
            </div>
          );
        })}
        <p className="text-[12.5px] text-fg-3">The groups inside {name} see these too, and can add their own or colour one again. The nearest group wins.</p>
      </section>
    </div>
  );
}

/** "New environment for FileFreak…" from a pipeline's dropdown: added for its group (or everywhere), then picked. */
export function NewEnvironmentModal({ open, group, onClose, onMade }: { open: boolean; group: string; onClose: () => void; onMade: (name: string) => void }) {
  const d = useEnvironments();
  const calls = useEnvCalls();
  const lower = (x: string) => x.toLowerCase();
  const taken = (n: string) => scopesOf(group).some((sc) => (sc ? d?.groups[sc] ?? [] : d?.everywhere ?? []).some((r) => lower(r.name) === lower(n)));
  const where = group ? `${group.split('/').pop()} and its subgroups` : 'everywhere';
  return (
    <Modal open={open} onClose={onClose} size="sm" title={group ? `New environment for ${group.split('/').pop()}` : 'New environment'}
      description={`Added for ${where}. Its pipelines pick it from their dropdown.`}>
      <AddRow placeholder="e.g. preview" taken={taken} cta="Add and use"
        onAdd={async (n, c) => { const ok = await calls.put(group, n, c); if (ok) onMade(n); return ok; }} />
    </Modal>
  );
}
