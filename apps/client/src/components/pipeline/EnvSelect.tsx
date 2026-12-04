/**
 * A pipeline's environment, from a list (2.1.0, design f180): its groups'
 * environments first, nearest first, then everywhere's, and New environment.
 * The YAML keeps the name (environment: prod). A name no list has (from an
 * import, or typed into the YAML) still shows, grey, with Add it.
 */
import { useState } from 'react';
import { ChevronDown, Plus } from 'lucide-react';
import { api } from '../../lib/api';
import { useToast } from '../../contexts/ToastContext';
import { envChoices, resolveEnv, setEnvironments, useEnvironments } from '../../hooks/useEnvironments';
import type { EnvData } from '../../hooks/useEnvironments';
import { Button } from '../ui/Button';
import { EnvTag } from '../ui/EnvTag';
import { Menu } from '../ui/Menu';
import type { MenuEntry } from '../ui/Menu';
import { NewEnvironmentModal } from '../settings/Environments';

export function EnvSelect({ value, group, disabled, onChange }: { value: string; group?: string | null; disabled?: boolean; onChange: (v: string) => void }) {
  const d = useEnvironments();
  const toast = useToast();
  const [making, setMaking] = useState(false);
  const g = group ?? '';
  const choices = envChoices(d, g);
  const known = !value || resolveEnv(d, value, g).color !== null;
  const items: MenuEntry[] = [
    { label: <span className="text-fg-2">None</span>, text: 'None', checked: !value, onSelect: () => onChange('') },
    ...choices.flatMap(({ scope, items: rows }) => [
      { heading: scope ? scope.split('/').join(' / ') : 'Everywhere' } as MenuEntry,
      ...rows.map((r): MenuEntry => ({ label: <EnvTag env={r.name} group={g} />, text: r.name, checked: value.toLowerCase() === r.name.toLowerCase(), onSelect: () => onChange(r.name) })),
    ]),
    { separator: true },
    { label: <span className="text-primary-hi">New environment{g ? ` for ${g.split('/').pop()}` : ''}…</span>, text: 'New environment', icon: <Plus className="size-4 text-primary-hi" />, onSelect: () => setMaking(true) },
  ];
  const addIt = async () => {
    try { setEnvironments(await api<EnvData>('/environments', { method: 'PUT', body: { group: g, name: value, color: 'slate' } })); }
    catch (e) { toast.error((e as Error).message); }
  };

  return (
    <div className="flex flex-col gap-2">
      {disabled ? (
        <span className="flex h-9 items-center px-1">{value ? <EnvTag env={value} group={g} /> : <span className="text-[13px] text-fg-3">None</span>}</span>
      ) : (
        <Menu align="start" width={260} title="Environment" items={items} trigger={
          <button type="button" aria-label={`Environment: ${value || 'none'}`}
            className="flex h-9 w-full items-center gap-2 rounded-ctl border border-line-2 bg-bg-2 px-2.5 text-left hover:border-line-3 aria-expanded:border-primary-line">
            {value ? <EnvTag env={value} group={g} /> : <span className="text-[13px] text-fg-3">None</span>}
            <span className="flex-1" /><ChevronDown className="size-4 text-fg-3" />
          </button>
        } />
      )}
      {!known && d && (
        <div className="flex items-center gap-2 rounded-box border border-line bg-surface-2 px-2.5 py-1.5 text-[12px] text-fg-3">
          <span className="min-w-0 flex-1">In no list: from an import, or typed in the YAML.</span>
          {!disabled && <Button size="sm" variant="ghost" onClick={() => void addIt()}>Add it</Button>}
        </div>
      )}
      <NewEnvironmentModal open={making} group={g} onClose={() => setMaking(false)} onMade={(n) => { setMaking(false); onChange(n); }} />
    </div>
  );
}
