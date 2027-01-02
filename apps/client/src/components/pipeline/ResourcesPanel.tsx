/**
 * Resources, by layer (design sheet f141; P3, f170). Files copied into
 * $RESOURCES for every run, from every layer. A file with the same path in a
 * more specific layer replaces the other.
 *
 * The same shape as the Environment tab: what this level inherits at the top,
 * folded; then one card for this level, with Upload in its header and the
 * whole card a drop target (an empty card is one big drop area); then a
 * full-width strip on using them in a step, as wide as the card.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Download, File, KeyRound, MoreHorizontal, Upload } from 'lucide-react';
import { api, errorText } from '../../lib/api';
import API_URL from '../../config/api';
import { useToast } from '../../contexts/ToastContext';
import { useConfirm } from '../../contexts/ConfirmationContext';
import { Button, IconButton } from '../ui/Button';
import { Menu } from '../ui/Menu';
import { ErrorState, Skeleton } from '../ui/Feedback';
import { cx } from '../ui/cx';
import { FromAbove } from './EnvPanel';
import type { EnvScope } from './EnvPanel';

interface FileRow { path: string; size: number; modified: string }
interface Layer { id: string; label: string; kind: string; editable: boolean; files: FileRow[] }

const qs = (s: EnvScope) => ('pipeline' in s ? `pipeline=${encodeURIComponent(s.pipeline)}` : 'group' in s ? `group=${encodeURIComponent(s.group)}` : 'global=1');
const size = (n: number) => (n < 1024 ? `${n} B` : n < 1024 ** 2 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1024 ** 2).toFixed(1)} MB`);
const isKey = (p: string) => /\.(pem|key)$|(^|\/)id_[a-z0-9]+$/i.test(p);

export function ResourcesPanel({ scope }: { scope: EnvScope }) {
  const toast = useToast();
  const { confirm } = useConfirm();
  const [layers, setLayers] = useState<Layer[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const q = qs(scope);

  const load = useCallback(() => {
    api<{ layers: Layer[] }>(`/resources?${q}`).then((r) => { setLayers(r.layers); setErr(null); }).catch((e) => setErr((e as Error).message));
  }, [q]);
  useEffect(load, [load]);

  const own = layers?.[layers.length - 1];

  const send = async (files: FileList | File[]) => {
    if (!own?.editable) return;
    setBusy(true);
    for (const f of Array.from(files)) {
      const body = new FormData();
      body.append('layer', own.id);
      body.append('file', f);
      try {
        const res = await fetch(`${API_URL}/api/resources`, { method: 'POST', body, headers: { Authorization: `Bearer ${localStorage.getItem('token') ?? ''}` } });
        if (!res.ok) throw new Error(errorText(await res.json().catch(() => null)) ?? res.statusText);
      } catch (e) { toast.error(`Could not upload ${f.name}`, { description: (e as Error).message }); }
    }
    setBusy(false);
    load();
  };

  const download = async (l: Layer, f: FileRow) => {
    const res = await fetch(`${API_URL}/api/resources/file?layer=${encodeURIComponent(l.id)}&path=${encodeURIComponent(f.path)}`, { headers: { Authorization: `Bearer ${localStorage.getItem('token') ?? ''}` } });
    if (!res.ok) { toast.error('Could not download it'); return; }
    const url = URL.createObjectURL(await res.blob());
    const a = document.createElement('a');
    a.href = url; a.download = f.path.split('/').pop() ?? 'file'; a.click();
    URL.revokeObjectURL(url);
  };

  const remove = async (l: Layer, f: FileRow) => {
    if (!(await confirm({ title: `Delete ${f.path}?`, message: `Runs from now on will not have $RESOURCES/${f.path}${layers && layers.length > 1 ? ' unless another layer has it' : ''}.`, confirmText: 'Delete', isDangerous: true }))) return;
    try { await api('/resources', { method: 'DELETE', body: { layer: l.id, path: f.path } }); load(); }
    catch (e) { toast.error('Could not delete it', { description: (e as Error).message }); }
  };

  if (err) return <ErrorState title="Could not load the files" detail={err} action={<Button onClick={load}>Try again</Button>} />;
  if (!layers) return <Skeleton className="h-64 w-full" rounded="rounded-card" />;

  // Later layers replace earlier files at the same path.
  const winner = new Map<string, string>();
  for (const l of layers) for (const f of l.files) winner.set(f.path, l.id);
  const mine = (own?.files ?? []).slice().sort((a, b) => a.path.localeCompare(b.path));
  const above = layers.slice(0, -1).filter((l) => l.files.length > 0);
  const label = own?.kind === 'pipeline' ? 'this pipeline' : own?.kind === 'global' ? 'app-wide' : own?.label.split('/').pop();
  const total = mine.reduce((n, f) => n + f.size, 0);
  const drop = own?.editable ? {
    onDragOver: (e: React.DragEvent) => { e.preventDefault(); setOver(true); },
    onDragLeave: (e: React.DragEvent) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false); },
    onDrop: (e: React.DragEvent) => { e.preventDefault(); setOver(false); void send(e.dataTransfer.files); },
  } : {};

  const row = (l: Layer, f: FileRow, readOnly = false) => {
    const shadowed = winner.get(f.path) !== l.id;
    return (
      <li key={`${l.id}|${f.path}`} className={cx('grid min-h-[52px] grid-cols-[20px_minmax(0,1fr)_72px_28px] items-center gap-3 border-t border-line px-3.5 py-2 first:border-t-0 max-sm:grid-cols-[20px_minmax(0,1fr)_28px]', shadowed && 'opacity-55')}>
        <span className="text-fg-3">{isKey(f.path) ? <KeyRound className="size-4" /> : <File className="size-4" />}</span>
        <span className="flex min-w-0 flex-col gap-0.5">
          <b className={cx('truncate font-mono text-[13px] font-medium', shadowed && 'line-through')}>{f.path}</b>
          <small className="truncate font-mono text-[11.5px] text-fg-3">{shadowed ? 'not used: this level has a file at the same path' : `$RESOURCES/${f.path}${isKey(f.path) ? ' · readable by the run only' : ''}`}</small>
        </span>
        <span className="text-right font-mono text-[12px] text-fg-3 max-sm:hidden">{size(f.size)}</span>
        <span>
          {l.editable && !readOnly && (
            <Menu title={f.path} trigger={<IconButton size="sm" label={`${f.path} options`}><MoreHorizontal className="size-4" /></IconButton>}
              items={[{ label: 'Download', icon: <Download className="size-4" />, onSelect: () => void download(l, f) }, { label: 'Delete', danger: true, onSelect: () => void remove(l, f) }]} />
          )}
        </span>
      </li>
    );
  };

  return (
    <div className="flex flex-col gap-3">
      <p className="text-[13px] text-fg-2">Files copied into every run&rsquo;s <code className="font-mono text-[12px] text-primary-hi">$RESOURCES</code> folder. A file at the same path further down (a group inside, or a pipeline) replaces this one.</p>

      {above.length > 0 && (
        <FromAbove summary={above.map((l) => `${l.kind === 'global' ? 'App-wide' : `${l.label} group`} · ${l.files.length} file${l.files.length === 1 ? '' : 's'}`).join(' · ')}>
          {above.map((l) => (
            <div key={l.id} className="overflow-hidden rounded-box border border-line bg-surface">
              <div className="flex h-9 items-center bg-surface-2 px-3.5 text-[12.5px] font-semibold text-fg-2">{l.kind === 'global' ? 'App-wide' : l.label}</div>
              <ul className="border-t border-line">{l.files.map((f) => row(l, f, true))}</ul>
            </div>
          ))}
        </FromAbove>
      )}

      <div {...drop} className={cx('overflow-hidden rounded-box border transition-colors', over ? 'border-primary shadow-[0_0_0_3px_var(--primary-soft)]' : 'border-line')}>
        <div className="flex h-[46px] items-center gap-2 border-b border-line bg-surface-2 pl-3.5 pr-2">
          <b className="truncate text-[13.5px] font-semibold">On {label}</b>
          <span className="font-mono text-[11.5px] text-fg-3">{mine.length} file{mine.length === 1 ? '' : 's'}{mine.length ? ` · ${size(total)}` : ''}</span>
          <span className="flex-1" />
          {own?.editable && <Button size="sm" icon={<Upload className="size-3.5" />} loading={busy} loadingText="Uploading…" onClick={() => input.current?.click()}>Upload files</Button>}
          <input ref={input} type="file" multiple hidden onChange={(e) => { if (e.target.files) void send(e.target.files); e.target.value = ''; }} />
        </div>
        {mine.length > 0 ? (
          <>
            <ul>{mine.map((f) => row(own!, f))}</ul>
            {own?.editable && (
              <p className={cx('border-t border-line px-3.5 py-2 text-center text-[12px]', over ? 'bg-primary-soft text-primary-hi' : 'text-fg-3')}>
                {over ? 'Drop to upload' : 'Drop files anywhere on this card · up to 50 MB each'}
              </p>
            )}
          </>
        ) : own?.editable ? (
          <button type="button" onClick={() => input.current?.click()}
            className={cx('m-3.5 flex w-[calc(100%-1.75rem)] flex-col items-center gap-1 rounded-box border-[1.5px] border-dashed px-4 py-7 text-center text-[12.5px] text-fg-3 transition-colors', over ? 'border-primary bg-primary-soft' : 'border-line-3 hover:border-fg-3')}>
            <Upload className="mb-1 size-5" />
            <b className="text-[14px] font-medium text-fg">{over ? 'Drop to upload' : <>Drop files here, or <span className="text-primary-hi">choose files</span></>}</b>
            Up to 50 MB each. Keys (.pem, .key, id_rsa) are made readable only by the run.
          </button>
        ) : (
          <p className="px-4 py-6 text-center text-[13px] text-fg-3">No files at this level.</p>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-box border border-line bg-bg-2 px-3.5 py-2.5">
        <span className="font-mono text-[10.5px] uppercase tracking-[0.08em] text-fg-3">Use it in a step</span>
        <code className="min-w-0 flex-1 truncate font-mono text-[12.5px] text-primary-hi">{mine[0] ? (isKey(mine[0].path) ? `ssh -i "$RESOURCES/${mine[0].path}" deploy@host` : `cp "$RESOURCES/${mine[0].path}" ./`) : 'ssh -i "$RESOURCES/deploy.pem" deploy@host'}</code>
        <span className="text-[12px] text-fg-3">Rebuilt for every run.</span>
      </div>
    </div>
  );
}
