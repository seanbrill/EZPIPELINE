/**
 * New pipeline (design R6, f162).
 *
 * Left: what to start from, a template or a copy of a pipeline you have, each
 * saying up front what it needs (a plugin to install, a tool that is built in).
 * Right: the name, the group and the environment, and the file exactly as it
 * will be written, redrawn as you type. Under it, which variables the steps
 * use that nothing gives them yet. ↑↓ picks a template, ⌘↵ creates.
 */
import { EnvSelect } from './EnvSelect';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Box, Check, Cloud, Copy, Folder, Layers, Plus, Server, SquareTerminal, TriangleAlert } from 'lucide-react';
import { api } from '../../lib/api';
import { useLive } from '../../contexts/LiveContext';
import { useToast } from '../../contexts/ToastContext';
import { Modal } from '../ui/Modal';
import { Button } from '../ui/Button';
import { Field, Input, Select } from '../ui/Field';
import { Kbd } from '../ui/Badge';
import { Skeleton } from '../ui/Feedback';
import { cx } from '../ui/cx';
import { YamlView } from './YamlView';
import { BUILT_INS } from './EnvPanel';

interface Template {
  id: string; name: string; description: string; steps: string[]; body: string;
  needs: { plugin?: string; builtin?: string }; ready: boolean; pluginName?: string;
}
type Source = { kind: 'template'; id: string } | { kind: 'copy' };

const ICON: Record<string, ReactNode> = { 'static-site': <Cloud />, 'node-ssh': <Server />, docker: <Box />, terraform: <Layers />, blank: <SquareTerminal /> };
/** The server's rule (services/setup.ts safeName). */
/** The server's rule (services/setup.ts NAME_RE). */
const NAME_OK = /^[\p{L}\p{N}_][\p{L}\p{N}_ .()[\]+,&@#-]*$/u;
const q = (s: string) => JSON.stringify(s);
/** Variables a file reads: $NAME and ${NAME}. */
const usedVars = (text: string) => [...new Set([...text.matchAll(/\$\{?([A-Za-z_][A-Za-z0-9_]*)\}?/g)].map((m) => m[1]))];
const ALWAYS = new Set([...BUILT_INS.map(([k]) => k), 'HOME', 'PATH', 'USER', 'PWD', 'SHELL']);
const list = (xs: string[]) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

/** The same header the server writes (services/setup.ts head), without the id it makes up. */
const templateFile = (t: Template, name: string, environment: string) =>
  `appName: ${q(name)}\nversion: "1.0.0"\n${environment ? `environment: ${environment}\n` : ''}description: ${q(t.description)}\n\nsteps:\n${t.body}`;
/** A copy as the server writes it (ConfigController.copyPipelineBundleFromPath, withEnvironment). */
function copyFile(src: string, name: string, environment: string | null) {
  let c = src.replace(/^id:.*(?:\r?\n|$)/m, '');
  c = /^appName:.*$/m.test(c) ? c.replace(/^appName:.*$/m, `appName: ${name}`) : `appName: ${name}\n${c}`;
  if (environment === null) return c;
  if (!environment) return c.replace(/^environment:.*(?:\r?\n|$)/m, '');
  if (/^environment:.*$/m.test(c)) return c.replace(/^environment:.*$/m, `environment: ${environment}`);
  if (/^version:.*$/m.test(c)) return c.replace(/^(version:.*)$/m, `$1\nenvironment: ${environment}`);
  return c.replace(/^(appName:.*)$/m, `$1\nenvironment: ${environment}`);
}

interface Props {
  open: boolean;
  onClose: () => void;
  /** Every group there is, for the Group list. */
  groups: string[];
  defaultGroup?: string;
  onCreated?: () => void;
}

export function NewPipelineModal({ open, onClose, groups, defaultGroup, onCreated }: Props) {
  const { pipelines, refresh } = useLive();
  const toast = useToast();
  const nav = useNavigate();
  const [templates, setTemplates] = useState<Template[] | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [source, setSource] = useState<Source>({ kind: 'template', id: 'blank' });
  const [copyId, setCopyId] = useState('');
  const [copyText, setCopyText] = useState<string | null>(null);
  const [copyErr, setCopyErr] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [group, setGroup] = useState(defaultGroup ?? '');
  const [groupTouched, setGroupTouched] = useState(false);
  const [environment, setEnvironment] = useState('');
  const [envTouched, setEnvTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [layers, setLayers] = useState<{ label: string; keys: string[] }[] | null>(null);
  const [envErr, setEnvErr] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

  // Opened again: start over, in the group it was opened from.
  useEffect(() => {
    if (!open) return;
    setName(''); setGroup(defaultGroup ?? ''); setGroupTouched(false); setEnvironment(''); setEnvTouched(false);
    setError(null); setBusy(false); setCopyId(''); setCopyText(null); setCopyErr(null);
    if (!templates) {
      api<{ templates: Template[] }>('/templates').then((r) => {
        setTemplates(r.templates);
        // The first one that is ready to go.
        setSource({ kind: 'template', id: r.templates.find((t) => t.ready && t.id !== 'blank')?.id ?? 'blank' });
      }).catch((e) => setLoadErr((e as Error).message));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, defaultGroup]);

  // What the chosen group already gives a pipeline: its variables and those above it.
  useEffect(() => {
    if (!open) return;
    let live = true;
    setLayers(null);
    setEnvErr(null);
    const qs = group ? `group=${encodeURIComponent(group)}` : 'global=1';
    // A failed read leaves layers null: an empty list would make every variable the steps read look missing.
    // A slower answer for a previously chosen group must not replace the current group's layers.
    api<{ layers: { label: string; vars: { key: string }[] }[] }>(`/env?${qs}`)
      .then((r) => live && setLayers(r.layers.map((l) => ({ label: l.label, keys: l.vars.map((v) => v.key) }))))
      .catch((e) => live && setEnvErr((e as Error).message));
    return () => { live = false; };
  }, [open, group]);

  const copyable = useMemo(() => [...pipelines].sort((a, b) => `${a.group ?? ''}/${a.appName}`.localeCompare(`${b.group ?? ''}/${b.appName}`)), [pipelines]);
  const copySrc = copyable.find((p) => p.id === copyId);

  // The copy's file, read once per source. A failed read keeps copyText null: an empty file would
  // look like a real one, and the hint would then call every variable missing.
  useEffect(() => {
    if (source.kind !== 'copy' || !copySrc?.filePath) { setCopyText(null); setCopyErr(null); return; }
    let live = true;
    setCopyText(null);
    setCopyErr(null);
    api<{ content: string }>('/config/content', { body: { type: 'yaml', path: copySrc.filePath } })
      .then((r) => live && setCopyText(r.content)).catch((e) => live && setCopyErr((e as Error).message));
    return () => { live = false; };
  }, [source.kind, copySrc?.filePath]);

  const pickCopy = (id: string) => {
    setCopyId(id);
    const p = copyable.find((x) => x.id === id);
    if (!p) return;
    setName((n) => (!n.trim() || copyable.some((x) => `${x.appName} copy` === n) ? `${p.appName} copy` : n));
    if (!groupTouched) setGroup(p.group ?? '');
    if (!envTouched) setEnvironment(p.environment ?? '');
  };

  const template = source.kind === 'template' ? templates?.find((t) => t.id === source.id) : undefined;
  const shownName = name.trim() || 'Untitled';
  const file = source.kind === 'copy'
    ? (copyText == null ? null : copyFile(copyText, shownName, envTouched ? environment : null))
    : template ? templateFile(template, shownName, environment) : null;

  const trimmed = name.trim();
  const nameErr = !trimmed ? null
    : trimmed.length > 100 || !NAME_OK.test(trimmed) || trimmed.includes('..') || trimmed.endsWith('.') ? 'Letters, digits, spaces and . _ - ( ) [ ] + , & @ #, starting with a letter or digit.'
      : pipelines.some((p) => (p.group ?? '') === group && p.appName.toLowerCase() === trimmed.toLowerCase()) ? `${group || 'Ungrouped'} already has a pipeline called ${trimmed}.`
        : null;
  const canCreate = !!trimmed && !nameErr && !busy && (source.kind === 'template' ? !!template : !!copySrc);

  // Which variables its steps read that nothing gives it yet. A failed read is reported as such and
  // no variable is called missing: without the group's layers every variable would look missing.
  const hint = useMemo<{ text: string; warn: boolean } | null>(() => {
    if (envErr) return { text: `Could not read the environment: ${envErr}`, warn: true };
    if (!file || !layers) return null;
    const have = new Set(layers.flatMap((l) => l.keys));
    const used = usedVars(file.split(/^steps:/m)[1] ?? file).filter((v) => !ALWAYS.has(v));
    const given = used.filter((v) => have.has(v));
    const missing = used.filter((v) => !have.has(v) && !(source.kind === 'copy'));
    const from = layers.filter((l) => l.keys.length > 0);
    const n = new Set(from.flatMap((l) => l.keys)).size;
    const parts: string[] = [];
    if (n > 0) parts.push(`It starts with ${n} variable${n === 1 ? '' : 's'} from ${list(from.map((l) => l.label))}${given.length ? `, ${list(given.slice(0, 2))} among them` : ''}.`);
    if (missing.length) parts.push(`Add ${list(missing)} on its Environment tab once it is made.`);
    const text = parts.join(' ');
    return text ? { text, warn: missing.length > 0 } : null;
  }, [file, layers, source.kind, envErr]);

  const create = async () => {
    if (!canCreate) return;
    setBusy(true); setError(null);
    try {
      const r = source.kind === 'copy'
        ? await api<{ id: string }>('/config/copy-pipeline', { body: { sourceId: copyId, name: trimmed, group, ...(envTouched ? { environment } : {}) } })
        : await api<{ id: string }>('/config/create-pipeline', { body: { name: trimmed, group, template: template!.id, environment: environment || undefined } });
      await refresh();
      onCreated?.();
      toast.success(`${trimmed} is ready`, { description: source.kind === 'copy' ? `A copy of ${copySrc?.appName}${group ? `, in ${group}` : ''}.` : `Its steps are open to change${group ? `, in ${group}` : ''}.` });
      onClose();
      if (r?.id) nav(`/pipelines/${encodeURIComponent(r.id)}/steps`);
    } catch (e) { setError((e as Error).message); }
    setBusy(false);
  };

  // ↑↓ moves through the choices, as a radio group does.
  const choices: Source[] = [...(templates ?? []).map((t) => ({ kind: 'template', id: t.id }) as Source), { kind: 'copy' }];
  const at = choices.findIndex((c) => (c.kind === 'copy' ? source.kind === 'copy' : source.kind === 'template' && c.id === source.id));
  const onListKey = (e: KeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    if ((e.target as HTMLElement).tagName === 'SELECT') return;
    e.preventDefault();
    const next = choices[(at + (e.key === 'ArrowDown' ? 1 : -1) + choices.length) % choices.length];
    setSource(next);
    requestAnimationFrame(() => listRef.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus());
  };

  const path = `${group ? `${group}/` : ''}${trimmed || '…'}/pipeline.yaml`;

  return (
    <Modal open={open} onClose={onClose} size="xl" icon={<Plus />} iconTone="ok" title="New pipeline"
      description="Start from a template or copy one you have. It writes plain YAML you can change afterwards."
      dirty={!!trimmed} busy={busy} onSubmit={() => void create()} error={error}
      bodyClassName="mt-4 border-t border-line p-0 md:overflow-hidden"
      footerStart={
        <span className="flex items-center gap-4 text-[12px] text-fg-3 max-sm:hidden">
          <span className="flex items-center gap-1"><Kbd>↑</Kbd><Kbd>↓</Kbd> template</span>
          <span className="flex items-center gap-1"><Kbd>⌘</Kbd><Kbd>↵</Kbd> create</span>
        </span>
      }
      footer={<>
        <Button variant="secondary" data-cancel onClick={onClose}>Cancel</Button>
        <Button variant="primary" disabled={!canCreate} loading={busy} onClick={() => void create()}>{source.kind === 'copy' ? 'Copy pipeline' : 'Create pipeline'}</Button>
      </>}
    >
      <div className="grid min-h-0 md:h-[min(660px,calc(100dvh-340px))] md:grid-cols-[minmax(0,380px)_minmax(0,1fr)] md:grid-rows-[minmax(0,1fr)]">
        {/* What to start from */}
        <div className="min-h-0 overflow-y-auto border-line bg-bg-2/40 px-6 py-5 md:border-r">
          <div className="mb-3 text-[13px] font-medium text-fg-2">Start from</div>
          {loadErr ? <p className="text-[13px] text-fail">Could not read the templates: {loadErr}</p>
            : !templates ? <div className="flex flex-col gap-2">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-[76px] w-full" rounded="rounded-box" />)}</div>
              : (
                <div ref={listRef} role="radiogroup" aria-label="Start from" className="flex flex-col gap-2" onKeyDown={onListKey}>
                  {templates.map((t) => (
                    <Choice key={t.id} on={source.kind === 'template' && source.id === t.id} icon={ICON[t.id] ?? <SquareTerminal />} title={t.name}
                      onSelect={() => setSource({ kind: 'template', id: t.id })}
                      sub={t.id === 'blank' ? 'One step. Write the rest yourself.' : t.steps.join(', ')}
                      note={t.needs.plugin
                        ? t.ready
                          ? <span className="inline-flex items-center gap-1 text-primary-hi"><Check className="size-3.5" />{t.pluginName ?? t.needs.plugin} plugin installed</span>
                          : <span className="text-warn">Needs the {t.pluginName ?? t.needs.plugin} plugin · <Link to="/settings/plugins" className="underline-offset-2 hover:underline" onClick={onClose}>Settings › Plugins</Link></span>
                        : t.needs.builtin ? <span className="text-fg-3">{t.needs.builtin} {/ and /.test(t.needs.builtin) ? 'are' : 'is'} built in</span> : null} />
                  ))}
                  <div className="my-1.5 flex items-center gap-3 text-[11.5px] text-fg-3"><span className="h-px flex-1 bg-line" />or<span className="h-px flex-1 bg-line" /></div>
                  <Choice on={source.kind === 'copy'} icon={<Copy />} title="Copy a pipeline"
                    onSelect={() => { setSource({ kind: 'copy' }); if (!copyId && copyable[0]) pickCopy(copyable[0].id); }}
                    sub="Its steps, environment and files, under a new name" />
                </div>
              )}
        </div>

        {/* Name, place, and the file it writes */}
        <div className="flex min-h-0 flex-col gap-4 overflow-y-auto px-6 py-5 md:overflow-hidden">
          {source.kind === 'copy' && (
            <Field label="Copy">
              <Select leading={<Copy />} value={copyId} onChange={(e) => pickCopy(e.target.value)}>
                {copyable.map((p) => <option key={p.id} value={p.id}>{p.group ? `${p.group.split('/').join(' / ')} / ` : ''}{p.appName}</option>)}
              </Select>
            </Field>
          )}
          <Field label="Name" error={nameErr ?? undefined}>
            <Input data-autofocus value={name} placeholder={template?.id === 'static-site' ? 'Docs site' : 'My app'} onChange={(e) => setName(e.target.value)} />
          </Field>
          <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_auto]">
            <Field label="Group">
              <Select leading={<Folder />} value={group} onChange={(e) => { setGroup(e.target.value); setGroupTouched(true); }}>
                <option value="">No group</option>
                {groups.filter(Boolean).map((g) => <option key={g} value={g}>{g.split('/').join(' / ')}</option>)}
              </Select>
            </Field>
            <Field label="Environment" className="sm:w-[200px]">
              <EnvSelect value={environment} group={group} onChange={(v) => { setEnvironment(v); setEnvTouched(true); }} />
            </Field>
          </div>
          <div className="flex min-h-0 flex-1 flex-col gap-2">
            <div className="flex items-baseline justify-between gap-3">
              <span className="text-[13px] font-medium text-fg-2">It will write</span>
              <span className="min-w-0 truncate font-mono text-[11.5px] text-fg-3" title={path}>{path}</span>
            </div>
            {file == null
              ? source.kind === 'copy' && copyErr
                ? <p className="text-[13px] text-fail">Could not read {copySrc?.appName}&apos;s pipeline file: {copyErr}</p>
                : <Skeleton className="h-[300px] w-full" rounded="rounded-box" />
              : <YamlView text={file} className="max-h-[380px] min-h-[220px] flex-1 rounded-box border border-line md:max-h-none md:min-h-[160px]" />}
            {hint && <p role={envErr ? 'alert' : undefined} className={`flex items-start gap-1.5 text-[12.5px] leading-relaxed ${envErr ? 'text-fail' : 'text-fg-3'}`}>{hint.warn && <TriangleAlert className="mt-0.5 size-3.5 shrink-0 text-warn" />}{hint.text}</p>}
          </div>
        </div>
      </div>
    </Modal>
  );
}

function Choice({ on, icon, title, sub, note, onSelect }: { on: boolean; icon: ReactNode; title: ReactNode; sub: ReactNode; note?: ReactNode; onSelect: () => void }) {
  return (
    <div role="radio" aria-checked={on} tabIndex={on ? 0 : -1} onClick={onSelect}
      onKeyDown={(e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); onSelect(); } }}
      className={cx(
        'relative flex cursor-pointer gap-3 rounded-box border px-3.5 py-3 text-left outline-none transition-colors duration-[var(--dur-fast)]',
        'focus-visible:ring-2 focus-visible:ring-primary/50',
        on ? 'border-primary-line bg-primary-soft/60 shadow-[0_0_0_1px_var(--primary-line)]' : 'border-line bg-surface hover:border-line-2 hover:bg-surface-2',
      )}>
      <span className={cx('grid size-8 shrink-0 place-items-center rounded-[8px] border [&>svg]:size-4', on ? 'border-primary-line bg-primary-soft text-primary-hi' : 'border-line-2 bg-surface-2 text-fg-2')}>{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block text-[13.5px] font-semibold text-fg">{title}</span>
        <span className="mt-0.5 block text-[12.5px] text-fg-3">{sub}</span>
        {note && <span className="mt-2 block text-[12px]">{note}</span>}
      </span>
      {on && <span aria-hidden className="absolute right-3 top-3 grid size-4 place-items-center rounded-full border-2 border-primary"><span className="size-1.5 rounded-full bg-primary" /></span>}
    </div>
  );
}
