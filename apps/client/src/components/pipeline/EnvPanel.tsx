/**
 * Environment variables, by layer (design R4, f159). The SAME editor on a
 * pipeline's Environment tab, in a group's settings drawer and in
 * Settings › Environment.
 *
 * v1's editor, made calmer (P3, f170): what this level inherits sits at the
 * TOP, folded ("From above", read-only, struck through where this level
 * overrides it); then one card for this level: its header (count, Filter,
 * Paste .env), the add row as its first row (KEY = value, Secret, Add, an
 * optional description; paste a whole .env into KEY and it becomes rows; it
 * scrolls with the list: 2.0.3's sticky add row covered the rows), then one
 * row per variable, edited in place (Enter saves, Esc cancels). Every variable
 * may carry a one-line description, kept in the .env file as a comment
 * (services/EnvLayers.ts). Saved per row.
 *
 * Secrets are masked until someone who may change them reveals one (a POST,
 * so the reveal is audited).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ClipboardEvent, KeyboardEvent, ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { AlignLeft, Check, ChevronDown, ClipboardPaste, Copy, Eye, EyeOff, Info, KeyRound, Lock, Pencil, Pin, Plus, Search, Trash2, X } from 'lucide-react';
import { api } from '../../lib/api';
import { groupUrl } from '../../lib/urls';
import { useToast } from '../../contexts/ToastContext';
import { useConfirm } from '../../contexts/ConfirmationContext';
import { Button, IconButton } from '../ui/Button';
import { Switch } from '../ui/Toggle';
import { Popover } from '../ui/Popover';
import { ErrorState, Skeleton } from '../ui/Feedback';
import { cx } from '../ui/cx';

export type EnvScope = { pipeline: string } | { group: string } | { global: true };

interface Var { key: string; secret: boolean; value: string | null; description?: string | null }
interface Layer { id: string; label: string; kind: 'global' | 'group' | 'pipeline'; editable: boolean; vars: Var[] }
interface Resp { layers: Layer[]; pipelines?: { id: string; appName: string; overrides: Record<string, string> }[]; subgroups?: { name: string; keys: string[] }[] }

/** What every run is given without anyone setting it. */
export const BUILT_INS: [string, string][] = [['PIPELINE_ID', 'its id'], ['BUILD_ID', 'the run’s id'], ['WORKSPACE', 'the run’s folder'], ['RESOURCES', 'its files'], ['EZP_COMMIT_SHA', 'when a watch knows it'], ['ENV_FILE', 'this file’s path']];

const query = (s: EnvScope) => ('pipeline' in s ? `pipeline=${encodeURIComponent(s.pipeline)}` : 'group' in s ? `group=${encodeURIComponent(s.group)}` : 'global=1');
const KEY_OK = /^[A-Za-z_][A-Za-z0-9_]*$/;
/** The server's rule (EnvLayers.SECRET_KEY): such names are always secret. */
const SECRET_NAME = /(SECRET|PASSWORD|PASSWD|TOKEN|_KEY|APIKEY|API_KEY|CREDENTIAL|PRIVATE|SESSION|SALT|CERT|_PAT$|^PAT_|DSN|WEBHOOK|DATABASE_URL)/i;
const SHOWN = 12;
/** One grid for every row (add, edit, plain, inherited), so the = signs line up. */
const ROW = 'grid grid-cols-[minmax(0,2fr)_14px_minmax(0,3fr)_minmax(150px,168px)] items-center gap-x-2 gap-y-[3px] max-sm:grid-cols-[minmax(0,1fr)_auto]';

interface Parsed { key: string; value: string; secret: boolean; description: string }

function unquote(v: string) {
  const t = v.trim();
  if (t.length >= 2 && t.startsWith('"') && t.endsWith('"')) { try { return JSON.parse(t) as string; } catch { return t.slice(1, -1); } }
  if (t.length >= 2 && t.startsWith("'") && t.endsWith("'")) return t.slice(1, -1);
  const hash = t.search(/\s#/);
  return hash >= 0 ? t.slice(0, hash).trim() : t;
}

/** A pasted .env, as rows. A comment directly above a key becomes its description; `# @secret` marks it secret. */
export function parseDotenv(text: string): Parsed[] {
  const out: Parsed[] = [];
  let secret = false;
  let description = '';
  for (const raw of text.split(/\r?\n/)) {
    const t = raw.trim();
    if (t === '# @secret') { secret = true; continue; }
    if (t.startsWith('# @description')) { description = t.slice(14).trim(); continue; }
    if (t.startsWith('#')) { description = t.replace(/^#+\s*/, ''); continue; }
    if (!t) { secret = false; description = ''; continue; }
    const body = t.replace(/^export\s+/, '');
    const eq = body.indexOf('=');
    const key = eq > 0 ? body.slice(0, eq).trim() : '';
    if (KEY_OK.test(key)) out.push({ key, value: unquote(body.slice(eq + 1)), secret: secret || SECRET_NAME.test(key), description });
    secret = false; description = '';
  }
  return out;
}

export function EnvPanel({ scope, note = true, onChange }: { scope: EnvScope; /** The footer line; the group drawer has its own. */ note?: boolean; /** After a variable is added, changed or deleted. */ onChange?: () => void }) {
  const toast = useToast();
  const { confirm } = useConfirm();
  const [data, setData] = useState<Resp | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [revealed, setRevealed] = useState<Record<string, string>>({});
  const [q, setQ] = useState('');
  const [filtering, setFiltering] = useState(false);
  const [all, setAll] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [pasted, setPasted] = useState<Parsed[] | null>(null);
  const isPipeline = 'pipeline' in scope;
  const qs = query(scope);

  const fetchEnv = useCallback(() => {
    api<Resp>(`/env?${qs}`).then((r) => { setData(r); setErr(null); }).catch((e) => setErr((e as Error).message));
  }, [qs]);
  useEffect(fetchEnv, [fetchEnv]);
  // After a change: read it back, and tell whoever counts variables (the drawer's tab, a group's chips).
  const load = useCallback(() => { fetchEnv(); onChange?.(); }, [fetchEnv, onChange]);

  const own = data?.layers[data.layers.length - 1];
  const above = useMemo(() => (data ? data.layers.slice(0, -1).reverse() : []), [data]);
  const f = q.trim().toLowerCase();
  const match = (v: Var) => !f || v.key.toLowerCase().includes(f) || (v.description ?? '').toLowerCase().includes(f);
  const mine = useMemo(() => (own?.vars ?? []).filter(match).sort((a, b) => a.key.localeCompare(b.key)), [own, f]); // eslint-disable-line react-hooks/exhaustive-deps

  const reveal = async (layer: Layer, key: string) => {
    const k = `${layer.id}|${key}`;
    if (revealed[k] !== undefined) return revealed[k];
    try {
      const r = await api<{ value: string }>('/env/reveal', { body: { layer: layer.id, key } });
      setRevealed((m) => ({ ...m, [k]: r.value }));
      return r.value;
    } catch (e) { toast.error('Could not reveal it', { description: (e as Error).message }); return null; }
  };
  const hide = (layer: Layer, key: string) => setRevealed((m) => { const n = { ...m }; delete n[`${layer.id}|${key}`]; return n; });

  const put = async (layer: Layer, v: Parsed, quiet = false) => {
    await api('/env', { method: 'PUT', body: { layer: layer.id, key: v.key, value: v.value, secret: v.secret, description: v.description } });
    hide(layer, v.key);
    if (!quiet) toast.success(`${v.key} saved`, { description: 'The next run has it.' });
  };

  const remove = async (layer: Layer, v: Var) => {
    const where = layer.kind === 'pipeline' ? 'this pipeline' : layer.kind === 'global' ? 'every pipeline (app-wide)' : layer.label;
    if (!(await confirm({ title: `Delete ${v.key}?`, message: `It is removed from ${where}. The next run will not have it${layer.kind !== 'global' ? ' unless a level above sets it' : ''}.`, confirmText: 'Delete', isDangerous: true }))) return;
    try { await api('/env', { method: 'DELETE', body: { layer: layer.id, key: v.key } }); toast.success(`${v.key} deleted`); load(); }
    catch (e) { toast.error('Could not delete it', { description: (e as Error).message }); }
  };

  const copy = async (layer: Layer, v: Var) => {
    const value = v.secret ? await reveal(layer, v.key) : v.value;
    if (value == null) return;
    await navigator.clipboard?.writeText(value);
    toast.info(`${v.key} copied`);
  };

  if (err) return <ErrorState title="Could not load the environment" detail={err} action={<Button onClick={load}>Try again</Button>} />;
  if (!data || !own) return <Skeleton className="h-64 w-full" rounded="rounded-card" />;

  const overriders = (key: string) => (data.pipelines ?? []).filter((p) => p.overrides[key]);
  const shown = all || f ? mine : mine.slice(0, SHOWN);
  const where = 'group' in scope ? scope.group : null;

  const label = own.kind === 'pipeline' ? 'this pipeline' : own.kind === 'global' ? 'app-wide' : own.label.split('/').pop();
  const inherited = above.map((l) => ({ l, vars: l.vars.filter(match).sort((a, b) => a.key.localeCompare(b.key)) })).filter((x) => x.vars.length > 0);
  // Struck through where something nearer (this level, or a layer between) sets the same name.
  const nearerFor = (l: Layer) => (key: string) => {
    if (own.vars.some((v) => v.key === key)) return 'here';
    const i = data.layers.indexOf(l);
    const by = data.layers.slice(i + 1, -1).find((x) => x.vars.some((v) => v.key === key));
    return by ? `by ${by.label}` : null;
  };
  const pasteFromClipboard = async () => {
    try {
      const rows = parseDotenv(await navigator.clipboard.readText());
      if (rows.length) setPasted(rows); else toast.info('Nothing to paste', { description: 'Copy lines like KEY=value first.' });
    } catch { toast.info('Paste it into the name box', { description: 'This browser does not let the page read the clipboard: press ⌘V in the NEW_KEY box instead.' }); }
  };

  return (
    <div className="flex flex-col gap-3">
      <p className="text-[13px] text-fg-2">
        {isPipeline ? <>What this pipeline&rsquo;s runs get, on top of its group&rsquo;s and the app-wide values. Its own value wins, and a step&rsquo;s <code className="font-mono text-[12px]">env:</code> wins over all of them.</>
          : where ? <>Every {where} pipeline gets these, and so does every subgroup. A pipeline&rsquo;s own value wins over the group&rsquo;s, and the group&rsquo;s over app-wide.</>
            : <>Every pipeline on this instance gets these. A group&rsquo;s or pipeline&rsquo;s own value wins.</>}
      </p>

      {inherited.length > 0 && (
        <FromAbove summary={inherited.map(({ l }) => `${l.kind === 'global' ? 'App-wide' : `${l.label} group`} · ${l.vars.length}`).join(' · ')} open={!!f}>
          {inherited.map(({ l, vars }) => <Inherited key={l.id} layer={l} vars={vars} nearer={nearerFor(l)} revealed={revealed} onReveal={(k) => void reveal(l, k)} onHide={(k) => hide(l, k)} />)}
        </FromAbove>
      )}

      <div className="overflow-hidden rounded-box border border-line">
        <div className="flex h-[46px] items-center gap-2 border-b border-line bg-surface-2 pl-3.5 pr-2">
          <b className="truncate text-[13.5px] font-semibold">Set on {label}</b>
          <span className="font-mono text-[11.5px] text-fg-3">{own.vars.length}</span>
          <span className="flex-1" />
          {filtering ? (
            <div className="flex w-[220px] items-center gap-1.5 rounded-ctl border border-line-2 bg-bg-2 px-2.5">
              <Search className="size-3.5 shrink-0 text-fg-3" />
              <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && (setQ(''), setFiltering(false))}
                placeholder="Name or description" aria-label="Filter variables" className="h-7 min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-fg-3" />
              <button type="button" aria-label="Stop filtering" onClick={() => { setQ(''); setFiltering(false); }} className="text-fg-3 hover:text-fg"><X className="size-3.5" /></button>
            </div>
          ) : (own.vars.length + above.reduce((n, l) => n + l.vars.length, 0)) > 6 && (
            <Button size="sm" variant="ghost" icon={<Search className="size-3.5" />} onClick={() => setFiltering(true)}>Filter</Button>
          )}
          {own.editable && <Button size="sm" variant="ghost" icon={<ClipboardPaste className="size-3.5" />} onClick={() => void pasteFromClipboard()} title="Add every line of a .env you copied">Paste .env</Button>}
        </div>

        {own.editable ? (
          <AddRow taken={new Set(own.vars.map((v) => v.key))}
            onAdd={async (v) => { try { await put(own, v); load(); return true; } catch (e) { toast.error('Could not save it', { description: (e as Error).message }); return false; } }}
            onPaste={setPasted} />
        ) : (
          <p className="flex items-center gap-2 border-b border-line bg-bg-2 px-3.5 py-2.5 text-[12.5px] text-fg-3"><Lock className="size-3.5" />You can read these. Changing them needs edit rights on {own.kind === 'global' ? 'the app-wide environment' : own.label}.</p>
        )}

        {pasted && <div className="border-b border-line p-3"><PasteReview rows={pasted} taken={new Set(own.vars.map((v) => v.key))} onCancel={() => setPasted(null)}
          onAdd={async (rows) => {
            let ok = 0;
            for (const r of rows) { try { await put(own, r, true); ok++; } catch (e) { toast.error(`Could not save ${r.key}`, { description: (e as Error).message }); } }
            if (ok) toast.success(`${ok} variable${ok === 1 ? '' : 's'} saved`, { description: 'The next run has them.' });
            setPasted(null); load();
          }} /></div>}

        {mine.length > 0 ? (
          <div>
            {shown.map((v) => editing === v.key ? (
              <EditRow key={v.key} v={v} initial={v.secret ? revealed[`${own.id}|${v.key}`] ?? '' : v.value ?? ''} needsReveal={v.secret && revealed[`${own.id}|${v.key}`] === undefined}
                onReveal={() => reveal(own, v.key)}
                onCancel={() => setEditing(null)}
                onSave={async (next) => { try { await put(own, next); setEditing(null); load(); } catch (e) { toast.error('Could not save it', { description: (e as Error).message }); } }} />
            ) : (
              <VarRow key={v.key} v={v} value={revealed[`${own.id}|${v.key}`]} editable={own.editable}
                note={where ? overrideNote(overriders(v.key)) : null}
                onReveal={() => void reveal(own, v.key)} onHide={() => hide(own, v.key)} onCopy={() => void copy(own, v)}
                onEdit={async () => { if (v.secret && (await reveal(own, v.key)) == null) return; setEditing(v.key); }}
                onDelete={() => void remove(own, v)} />
            ))}
            {!all && !f && mine.length > SHOWN && (
              <button type="button" onClick={() => setAll(true)} className="flex h-[38px] w-full items-center border-t border-line px-3.5 text-[12.5px] text-primary-hi hover:bg-surface-2">Show {mine.length - SHOWN} more</button>
            )}
          </div>
        ) : (
          <p className="px-4 py-5 text-center text-[13px] text-fg-3">
            {f ? 'Nothing set here matches.' : own.editable ? 'Nothing set here yet. Add one above, or paste a whole .env into the name box.' : 'Nothing set here.'}
          </p>
        )}
      </div>

      {isPipeline && (
        <p className="text-[12.5px] leading-relaxed text-fg-3">
          <span className="font-mono text-[11px] uppercase tracking-[0.08em]">Also in every run</span>{' '}
          {BUILT_INS.map(([k, d], i) => (
            <span key={k}>{i > 0 && ' · '}<span className="font-mono text-fg-2">{k}</span> {d}</span>
          ))}
        </p>
      )}

      {(data.subgroups?.length ?? 0) > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-[12.5px] text-fg-3">
          <span>Subgroups add their own:</span>
          {data.subgroups!.map((s) => (
            <Link key={s.name} to={groupUrl(s.name, 'environment')} className="rounded-full border border-line-2 px-2.5 py-0.5 text-fg-2 hover:border-line-3 hover:text-fg">
              {s.name.split('/').pop()} <span className="font-mono text-fg-3">{s.keys.length}</span>
            </Link>
          ))}
        </div>
      )}

      {note && (
        <p className="text-[12px] leading-relaxed text-fg-3">
          Saved as you go · a description is kept in the .env file as a comment · a secret stays hidden until someone who may change it reveals it, and each reveal is in the audit log · secrets print as [REDACTED] in run logs
          {!isPipeline && ' · runs already going keep what they started with'}
        </p>
      )}
    </div>
  );
}

function overrideNote(over: { appName: string }[]): string | null {
  if (over.length === 0) return null;
  return over.length === 1 ? `${over[0].appName} sets its own` : `${over.length} pipelines set their own`;
}

/* ── Rows ─────────────────────────────────────────────────────────────────── */

/** The small "Secret" switch of the add and edit rows (R4): the switch, then its word. */
function SecretSwitch({ checked, locked, onChange }: { checked: boolean; locked: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className="mr-auto flex cursor-pointer items-center gap-2 whitespace-nowrap text-[12.5px] text-fg-2" title={locked ? 'A name like this is always secret.' : undefined}>
      <Switch checked={checked} disabled={locked} onChange={onChange} />Secret
    </label>
  );
}

const FIELD = 'flex h-[34px] min-w-0 items-center gap-2 rounded-ctl border border-line-2 bg-surface px-2.5 focus-within:border-primary focus-within:shadow-[0_0_0_3px_var(--primary-soft)]';
const INPUT = 'h-full min-w-0 flex-1 bg-transparent outline-none placeholder:text-fg-3';

function AddRow({ taken, onAdd, onPaste }: { taken: Set<string>; onAdd: (v: Parsed) => Promise<boolean>; onPaste: (rows: Parsed[]) => void }) {
  const [key, setKey] = useState('');
  const [value, setValue] = useState('');
  const [secret, setSecret] = useState(false);
  const [description, setDescription] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const keyRef = useRef<HTMLInputElement>(null);
  const k = key.trim();
  const bad = k && !KEY_OK.test(k) ? 'Letters, digits and _, not starting with a digit.' : null;
  const autoSecret = SECRET_NAME.test(k);
  const add = async () => {
    if (!k || bad || busy) return;
    setBusy(true);
    if (await onAdd({ key: k, value, secret: secret || autoSecret, description: description.trim() })) {
      setKey(''); setValue(''); setSecret(false); setDescription(''); setShow(false);
      keyRef.current?.focus();
    }
    setBusy(false);
  };
  const onKey = (e: KeyboardEvent) => { if (e.key === 'Enter') { e.preventDefault(); void add(); } };
  const paste = (e: ClipboardEvent<HTMLInputElement>) => {
    const text = e.clipboardData.getData('text');
    if (!/\n/.test(text.trim()) && !/^\s*(export\s+)?[A-Za-z_][A-Za-z0-9_]*=/.test(text)) return;
    const rows = parseDotenv(text);
    if (rows.length === 0) return;
    e.preventDefault();
    if (rows.length === 1) { setKey(rows[0].key); setValue(rows[0].value); setSecret(rows[0].secret); setDescription(rows[0].description); return; }
    onPaste(rows);
  };
  return (
    <div className="flex flex-col gap-1.5 border-b border-line bg-bg-2 px-3 py-2.5">
      <div className={cx(ROW, 'gap-y-2')}>
        <label className={cx(FIELD, 'font-mono text-[13px] text-primary-hi', bad && '!border-fail-line')}>
          <KeyRound className="size-3.5 shrink-0 text-fg-3" />
          <input ref={keyRef} value={key} onChange={(e) => setKey(e.target.value.toUpperCase().replace(/\s/g, '_'))} onKeyDown={onKey} onPaste={paste}
            placeholder="NEW_KEY" aria-label="Name" aria-invalid={!!bad} spellCheck={false} className={INPUT} />
        </label>
        <span className="text-center font-mono text-[13px] font-semibold text-line-3 max-sm:hidden">=</span>
        <label className={cx(FIELD, 'font-mono text-[13px] max-sm:col-span-2 max-sm:order-3')}>
          <input value={value} onChange={(e) => setValue(e.target.value)} onKeyDown={onKey} type={(secret || autoSecret) && !show ? 'password' : 'text'}
            placeholder="value" aria-label="Value" spellCheck={false} autoComplete="off" className={INPUT} />
          {(secret || autoSecret) && <button type="button" onClick={() => setShow((s) => !s)} aria-label={show ? 'Hide the value' : 'Show the value'} className="text-fg-3 hover:text-fg">{show ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}</button>}
        </label>
        <span className="flex items-center justify-end gap-2 max-sm:order-2">
          <SecretSwitch checked={secret || autoSecret} locked={autoSecret} onChange={setSecret} />
          <Button size="sm" variant="primary" icon={<Plus className="size-3.5" />} loading={busy} disabled={!k || !!bad} onClick={() => void add()}>Add</Button>
        </span>
        <label className={cx(FIELD, 'col-span-3 h-8 text-[13px] max-sm:col-span-2 max-sm:order-4')}>
          <AlignLeft className="size-3.5 shrink-0 text-fg-3" />
          <input value={description} onChange={(e) => setDescription(e.target.value)} onKeyDown={onKey} maxLength={300}
            placeholder="What it is for (optional)" aria-label="Description" className={INPUT} />
        </label>
        {bad && <span className="col-span-4 text-[12px] text-fail max-sm:order-5 max-sm:col-span-2">{bad}</span>}
      </div>
      <p className="flex items-center gap-1.5 px-0.5 text-[12px] text-fg-3">
        <ClipboardPaste className="size-3.5 shrink-0" />Paste a whole .env into the name box and each line becomes a row; a comment above a key becomes its description.{taken.has(k) && <span className="text-warn"> {k} is set here already: Add replaces it.</span>}
      </p>
    </div>
  );
}

function VarRow({ v, value, editable, note, onReveal, onHide, onCopy, onEdit, onDelete }: {
  v: Var; value?: string; editable: boolean; note: string | null;
  onReveal: () => void; onHide: () => void; onCopy: () => void; onEdit: () => void; onDelete: () => void;
}) {
  const masked = v.secret && value === undefined;
  const [pinned, setPinned] = useState(false);
  return (
    <div className={cx(ROW, 'group/row min-h-[42px] border-t border-line px-3.5 py-[9px] first:border-t-0 hover:bg-surface-2')} onDoubleClick={editable ? onEdit : undefined}>
      <span className="flex min-w-0 items-center gap-1">
        <span className="truncate font-mono text-[13px] font-medium text-primary-hi" title={v.key}>{v.key}</span>
        {v.description && <Note name={v.key} text={v.description} pinned={pinned} onPin={() => setPinned(!pinned)} />}
      </span>
      <span className="text-center font-mono text-[13px] font-semibold text-line-3 max-sm:hidden">=</span>
      <span className={cx('flex min-w-0 items-center gap-1.5 font-mono text-[13px] max-sm:order-3 max-sm:col-span-2', masked ? 'tracking-[.06em] text-fg-3' : 'text-fg')}>
        {masked ? <><Lock className="size-3.5 shrink-0" />••••••••••••••••</> : <span className="truncate" title={value ?? v.value ?? ''}>{value ?? v.value}</span>}
      </span>
      <span className="relative -my-1 flex items-center justify-end max-sm:order-2">
        {note && <span className="truncate text-[11.5px] text-warn transition-opacity group-hover/row:opacity-0 group-focus-within/row:opacity-0 [@media(hover:none)]:hidden">{note}</span>}
        <span className={cx('flex items-center gap-0.5 opacity-0 transition-opacity group-hover/row:opacity-100 group-focus-within/row:opacity-100 [@media(hover:none)]:opacity-100', note && 'absolute inset-y-0 right-0')}>
          {v.secret && (editable ? (masked
            ? <IconButton size="sm" label="Show the value" onClick={onReveal}><Eye className="size-3.5" /></IconButton>
            : <IconButton size="sm" label="Hide the value" onClick={onHide}><EyeOff className="size-3.5" /></IconButton>) : null)}
          {(!v.secret || editable) && <IconButton size="sm" label="Copy the value" onClick={onCopy}><Copy className="size-3.5" /></IconButton>}
          {editable && <IconButton size="sm" label="Edit" onClick={onEdit}><Pencil className="size-3.5" /></IconButton>}
          {editable && <IconButton size="sm" label="Delete" onClick={onDelete} className="text-fail hover:!text-fail"><Trash2 className="size-3.5" /></IconButton>}
        </span>
      </span>
      {pinned && v.description && <Pinned text={v.description} onClose={() => setPinned(false)} />}
    </div>
  );
}

/**
 * What a variable is for (2.2.0, f192): a mark after its name. Hovering shows the note; a click
 * keeps it under the row until closed, so rows stay one line and a long list reads as a list.
 */
function Note({ name, text, pinned = false, onPin }: { name: string; text: string; pinned?: boolean; onPin?: () => void }) {
  return (
    <Popover width={300} triggerLabel={`What ${name} is for`} trigger={<Info className="size-3.5" />} onClick={onPin}
      triggerClassName={cx('grid size-5 shrink-0 place-items-center rounded-[5px] hover:bg-surface-3 focus-visible:outline-2 focus-visible:outline-primary', pinned ? 'text-primary-hi' : 'text-fg-3 hover:text-fg-2')}>
      <p className="whitespace-pre-wrap break-words px-3 pt-2.5 text-[13px] leading-[1.45] text-fg">{text}</p>
      <p className="flex items-center gap-1.5 px-3 pb-2.5 pt-1.5 text-[11.5px] text-fg-3"><Pin className="size-3" />{pinned ? 'Click to close it' : 'Click to keep it open'}</p>
    </Popover>
  );
}

function Pinned({ text, onClose }: { text: string; onClose: () => void }) {
  return (
    <span className="col-span-full -mx-3.5 -mb-[9px] mt-1.5 flex items-start gap-2 border-t border-line bg-bg/40 px-3.5 py-2 text-[12.5px] leading-[1.45] text-fg-2 max-sm:order-5">
      <Pin className="mt-[3px] size-3 shrink-0 text-fg-3" />
      <span className="min-w-0 flex-1 whitespace-pre-wrap break-words">{text}</span>
      <IconButton size="sm" label="Close the note" className="-my-1" onClick={onClose}><X className="size-3.5" /></IconButton>
    </span>
  );
}

function EditRow({ v, initial, needsReveal, onReveal, onCancel, onSave }: {
  v: Var; initial: string; needsReveal: boolean; onReveal: () => Promise<string | null>;
  onCancel: () => void; onSave: (next: Parsed) => Promise<void>;
}) {
  const [value, setValue] = useState(initial);
  const [secret, setSecret] = useState(v.secret);
  const [description, setDescription] = useState(v.description ?? '');
  const [busy, setBusy] = useState(false);
  const autoSecret = SECRET_NAME.test(v.key);
  useEffect(() => { if (needsReveal) void onReveal().then((x) => x != null && setValue(x)); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const save = async () => { setBusy(true); await onSave({ key: v.key, value, secret: secret || autoSecret, description: description.trim() }); setBusy(false); };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Enter') { e.preventDefault(); void save(); }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onCancel(); }
  };
  return (
    <div className={cx(ROW, 'gap-y-2 border-t border-line bg-surface-2 p-2.5 first:border-t-0')} onKeyDown={onKey}>
      <span className={cx(FIELD, 'bg-bg-2 font-mono text-[13px] text-primary-hi')}><span className="truncate">{v.key}</span></span>
      <span className="text-center font-mono text-[13px] font-semibold text-line-3 max-sm:hidden">=</span>
      <label className={cx(FIELD, 'bg-bg-2 font-mono text-[13px] max-sm:order-3 max-sm:col-span-2')}>
        <input autoFocus value={value} onChange={(e) => setValue(e.target.value)} aria-label={`${v.key} value`} spellCheck={false} autoComplete="off" className={INPUT} />
      </label>
      <span className="flex items-center justify-end gap-1 max-sm:order-2">
        <SecretSwitch checked={secret || autoSecret} locked={autoSecret} onChange={setSecret} />
        <IconButton size="sm" variant="primary" label="Save (Enter)" loading={busy} onClick={() => void save()}><Check className="size-3.5" /></IconButton>
        <IconButton size="sm" label="Cancel (Esc)" onClick={onCancel}><X className="size-3.5" /></IconButton>
      </span>
      <label className={cx(FIELD, 'col-span-3 h-8 bg-bg-2 text-[13px] max-sm:order-4 max-sm:col-span-2')}>
        <AlignLeft className="size-3.5 shrink-0 text-fg-3" />
        <input value={description} onChange={(e) => setDescription(e.target.value)} maxLength={300} placeholder="What it is for (optional)" aria-label={`${v.key} description`} className={INPUT} />
      </label>
    </div>
  );
}

/** Values from a level above, read-only here (R4): struck through where something nearer sets the same name. */
/** What this level inherits, folded by default, at the top of the tab (P3). */
export function FromAbove({ summary, open: forced, children }: { summary: ReactNode; open?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const shown = open || !!forced;
  return (
    <div className="overflow-hidden rounded-box border border-dashed border-line-2 bg-bg-2">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={shown}
        className="flex h-[38px] w-full items-center gap-2 px-3 text-left text-[12.5px] text-fg-3 hover:text-fg-2">
        <ChevronDown className={cx('size-3.5 shrink-0 transition-transform', !shown && '-rotate-90')} />
        <b className="shrink-0 font-semibold text-fg-2">From above</b>
        <span className="min-w-0 flex-1 truncate">{summary} · read-only here</span>
        <span className="shrink-0">{shown ? 'Hide' : 'Show'}</span>
      </button>
      {shown && <div className="flex flex-col gap-2 border-t border-dashed border-line-2 p-2">{children}</div>}
    </div>
  );
}

function Inherited({ layer, vars, nearer, revealed, onReveal, onHide }: {
  layer: Layer; vars: Var[]; nearer: (key: string) => string | null; revealed: Record<string, string>;
  onReveal: (key: string) => void; onHide: (key: string) => void;
}) {
  const [open, setOpen] = useState(true);
  const [pins, setPins] = useState<ReadonlySet<string>>(() => new Set());
  const pin = (key: string) => setPins((p) => { const n = new Set(p); if (n.has(key)) n.delete(key); else n.add(key); return n; });
  const label = layer.kind === 'global' ? 'App-wide' : layer.label;
  const from: ReactNode = layer.kind === 'global' ? <Link to="/settings/environment" className="hover:text-fg">from Settings › Environment</Link>
    : <Link to={groupUrl(layer.label, 'environment')} className="hover:text-fg">from the {layer.label} group</Link>;
  return (
    <div className="overflow-hidden rounded-box border border-line bg-surface">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open}
        className="flex h-[36px] w-full items-center gap-2 bg-surface-2 px-3.5 text-left text-[12.5px] text-fg-3">
        <ChevronDown className={cx('size-3.5 transition-transform', !open && '-rotate-90')} />
        <b className="font-semibold text-fg-2">{label}</b>
        <span onClick={(e) => e.stopPropagation()}>{from}</span>
        <span>· read-only here</span>
        <span className="ml-auto font-mono text-[11px]">{layer.vars.length}</span>
      </button>
      {open && (vars.length === 0 ? (
        <p className="border-t border-line px-3.5 py-3 text-[12.5px] text-fg-3">Nothing set there.</p>
      ) : vars.map((v) => {
        const over = nearer(v.key);
        const value = revealed[`${layer.id}|${v.key}`];
        const masked = v.secret && value === undefined;
        return (
          <div key={v.key} className={cx(ROW, 'group/row min-h-[42px] border-t border-line px-3.5 py-[9px]')}>
            <span className="flex min-w-0 items-center gap-1">
              <span className={cx('truncate font-mono text-[13px] text-fg-2', over && 'line-through decoration-line-3')}>{v.key}</span>
              {v.description && <Note name={v.key} text={v.description} pinned={pins.has(v.key)} onPin={() => pin(v.key)} />}
            </span>
            <span className="text-center font-mono text-[13px] font-semibold text-line-3 max-sm:hidden">=</span>
            <span className={cx('flex min-w-0 items-center gap-1.5 font-mono text-[13px] text-fg-3 max-sm:order-3 max-sm:col-span-2', over && 'line-through decoration-line-3', masked && 'tracking-[.06em]')}>
              {masked ? <><Lock className="size-3.5 shrink-0" />••••••••••••••••</> : <span className="truncate">{value ?? v.value}</span>}
            </span>
            <span className="flex items-center justify-end gap-1 max-sm:order-2">
              {over && <span className="whitespace-nowrap rounded-full border border-line-2 px-2 py-0.5 text-[11px] text-fg-3">overridden {over}</span>}
              {v.secret && layer.editable && !over && (masked
                ? <IconButton size="sm" label="Show the value" className="opacity-0 group-hover/row:opacity-100 focus:opacity-100" onClick={() => onReveal(v.key)}><Eye className="size-3.5" /></IconButton>
                : <IconButton size="sm" label="Hide the value" onClick={() => onHide(v.key)}><EyeOff className="size-3.5" /></IconButton>)}
            </span>
            {pins.has(v.key) && v.description && <Pinned text={v.description} onClose={() => pin(v.key)} />}
          </div>
        );
      }))}
    </div>
  );
}

/** A pasted .env, before it is saved: what it adds, what it replaces, what is secret. */
function PasteReview({ rows, taken, onAdd, onCancel }: { rows: Parsed[]; taken: Set<string>; onAdd: (rows: Parsed[]) => Promise<void>; onCancel: () => void }) {
  const [busy, setBusy] = useState(false);
  const [keep, setKeep] = useState<Set<string>>(() => new Set(rows.map((r) => r.key)));
  const replacing = rows.filter((r) => taken.has(r.key) && keep.has(r.key)).length;
  const chosen = rows.filter((r) => keep.has(r.key));
  return (
    <div className="flex flex-col gap-2 rounded-box border border-primary-line bg-[color-mix(in_srgb,var(--primary)_6%,var(--surface))] p-3">
      <p className="text-[13px]"><b className="font-semibold">{rows.length} variables pasted.</b> <span className="text-fg-2">{replacing > 0 ? `${replacing} replace values set here. ` : ''}Untick any you do not want.</span></p>
      <ul className="max-h-56 overflow-y-auto rounded-ctl border border-line bg-surface">
        {rows.map((r) => (
          <li key={r.key} className="flex items-center gap-2.5 border-b border-line px-3 py-1.5 text-[12.5px] last:border-0">
            <input type="checkbox" checked={keep.has(r.key)} onChange={(e) => setKeep((s) => { const n = new Set(s); if (e.target.checked) n.add(r.key); else n.delete(r.key); return n; })} aria-label={`Add ${r.key}`} className="accent-[var(--primary)]" />
            <span className="flex w-[38%] min-w-0 items-center gap-1"><span className="truncate font-mono text-primary-hi">{r.key}</span>{r.description && <Note name={r.key} text={r.description} />}</span>
            <span className="min-w-0 flex-1 truncate font-mono text-fg-3">{r.secret ? '•••••• secret' : r.value}</span>
            {taken.has(r.key) && <span className="text-[11px] text-warn">replaces</span>}
          </li>
        ))}
      </ul>
      <div className="flex justify-end gap-2">
        <Button size="sm" variant="ghost" onClick={onCancel}>Cancel</Button>
        <Button size="sm" variant="primary" loading={busy} disabled={chosen.length === 0} onClick={async () => { setBusy(true); await onAdd(chosen); setBusy(false); }}>Add {chosen.length}</Button>
      </div>
    </div>
  );
}
