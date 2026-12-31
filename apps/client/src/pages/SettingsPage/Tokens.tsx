/**
 * Settings › Tokens & agents (f147, f177; one section since f198). Tokens act as you, or
 * less. Two ways to make one: Connect an agent (the four steps, with each client's setup and a
 * test, Agents.tsx) and New API token (a dialog: name and expiry, what it may do, copy it). One
 * list of them, whichever way they were made. Admins also see other people's tokens, to revoke
 * one that leaked, and the legacy agent tokens from before 2.0.5 while any is left: those reach
 * only the old /api/agent endpoints, and no new one can be made.
 */
import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Bot, Check, Copy, KeyRound, Plus, SlidersHorizontal, Trash2 } from 'lucide-react';
import { api } from '../../lib/api';
import { useAuth } from '../../contexts/AuthContext';
import { Badge } from '../../components/ui/Badge';
import { ConnectAgent } from './Agents';
import { ago, toDate } from '../../lib/format';
import { useToast } from '../../contexts/ToastContext';
import { useConfirm } from '../../contexts/ConfirmationContext';
import { PageHead } from '../../components/settings/kit';
import { EditGrantModal, PermissionPicker } from '../../components/settings/permissions';
import { EXPIRY, expiryLabel, grantSummary, type Grant, type GrantData, type Tok } from '../../components/settings/grant';
import { Button } from '../../components/ui/Button';
import { Field, Input, Select } from '../../components/ui/Field';
import { Modal } from '../../components/ui/Modal';
import { Banner, EmptyState, Skeleton } from '../../components/ui/Feedback';
import { cx } from '../../components/ui/cx';
import { formatDistanceToNowStrict } from 'date-fns';

function expires(at: string | null) {
  if (!at) return 'Never';
  const d = toDate(at);
  return d.getTime() < Date.now() ? 'Expired' : `in ${formatDistanceToNowStrict(d)}`;
}


export default function Tokens() {
  const toast = useToast();
  const { confirm } = useConfirm();
  const { isAdmin } = useAuth();
  const [tokens, setTokens] = useState<Tok[] | null>(null);
  const [data, setData] = useState<GrantData | null>(null);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Tok | null>(null);
  // Connect an agent, open: from its button, or a link to /settings/tokens?connect=1 (the old /settings/agents).
  const [params, setParams] = useSearchParams();
  const connecting = params.get('connect') === '1';
  const setConnecting = (on: boolean) => setParams((p) => { const n = new URLSearchParams(p); if (on) n.set('connect', '1'); else n.delete('connect'); return n; }, { replace: true });

  useEffect(() => {
    let live = true;
    api<{ tokens: Tok[] } & GrantData>('/me/tokens')
      .then((r) => { if (live) { setTokens(r.tokens); setData({ areas: r.areas, presets: r.presets }); } })
      .catch(() => { if (live) setTokens([]); });
    return () => { live = false; };
  }, []);

  const revoke = async (t: Tok) => {
    if (!(await confirm({ title: `Revoke “${t.name}”?`, message: 'Anything using it stops working at once. This can’t be undone.', confirmText: 'Revoke', isDangerous: true }))) return;
    try {
      await api(`/me/tokens/${t.id}`, { method: 'DELETE' });
      setTokens((ts) => ts?.filter((x) => x.id !== t.id) ?? null);
    } catch (e) { toast.error((e as Error).message); }
  };
  const can = (t: Tok) => (data ? grantSummary(t.grant, data) : '');

  return (
    <>
      <PageHead title="Tokens & agents" lede="Tokens act as you, or with less; never more. Give each script or agent its own, so you can revoke one without breaking the rest."
        action={<div className="flex flex-wrap gap-2">
          <Button icon={<Plus className="size-4" />} onClick={() => setOpen(true)} disabled={!data}>New API token</Button>
          <Button variant="primary" icon={<Bot className="size-4" />} onClick={() => setConnecting(true)} disabled={!data || connecting}>Connect an agent</Button>
        </div>} />

      {connecting && data && (
        <ConnectAgent data={data} onClose={() => setConnecting(false)}
          onMade={(rec) => setTokens((ts) => [rec, ...(ts ?? [])])}
          onSaved={(rec) => setTokens((ts) => ts?.map((x) => (x.id === rec.id ? rec : x)) ?? null)} />
      )}

      <h2 className="mb-2 font-mono text-[11px] uppercase tracking-[0.12em] text-fg-3">Yours</h2>
      {tokens == null ? <Skeleton className="h-32 w-full" /> : tokens.length === 0 ? (
        <EmptyState icon={<KeyRound />} title="No tokens yet" className="rounded-card border border-line !py-10">Connect an agent, or make an API token for a script.</EmptyState>
      ) : (
        <ul className="flex flex-col gap-1.5">
          {tokens.map((t) => (
            <li key={t.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-box border border-line bg-surface px-4 py-2.5">
              <span className="w-[92px] shrink-0 font-mono text-[12px] text-fg-3 max-sm:hidden">ezp_…{t.last4}</span>
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-[13.5px] font-medium">{t.name}</span>
                <span className="truncate text-[12px] text-fg-3">{can(t)} · used {ago(t.lastUsedAt, 'never').toLowerCase()} · expires {expires(t.expiresAt).toLowerCase()}</span>
              </span>
              <Button size="sm" variant="ghost" icon={<SlidersHorizontal className="size-3.5" />} onClick={() => setEditing(t)} disabled={!data}>Edit what it may do</Button>
              <Button size="sm" variant="ghost" className="text-fail" icon={<Trash2 className="size-3.5" />} onClick={() => void revoke(t)}>Revoke</Button>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-3 text-[13px] text-fg-3">Send it as <code className="font-mono text-fg-2">Authorization: Bearer ezp_…</code>. Each use is in the audit log under your name.</p>

      {isAdmin && <Others />}

      {data && <NewToken open={open} data={data} onClose={() => setOpen(false)} onMade={(rec) => setTokens((ts) => [rec, ...(ts ?? [])])} />}
      <EditGrantModal token={editing} data={data} onClose={() => setEditing(null)}
        onSaved={(rec) => { setTokens((ts) => ts?.map((x) => (x.id === rec.id ? rec : x)) ?? null); setEditing(null); }} />
    </>
  );
}

/** The three steps, in one dialog: what it is called, what it may do, the token itself (once). */
function NewToken({ open, data, onClose, onMade }: { open: boolean; data: GrantData; onClose: () => void; onMade: (rec: Tok) => void }) {
  const toast = useToast();
  const readOnly = data.presets.find((p) => p.id === 'read')!.grant;
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [name, setName] = useState('');
  const [days, setDays] = useState('90');
  const [grant, setGrant] = useState<Grant>(readOnly);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [made, setMade] = useState<string | null>(null);

  const close = () => { onClose(); setStep(1); setName(''); setDays('90'); setGrant(readOnly); setErr(null); setMade(null); };
  const make = async () => {
    setBusy(true); setErr(null);
    try {
      const r = await api<{ token: string; record: Tok }>('/me/tokens', { method: 'POST', body: { name, grant, days: days === 'never' ? null : Number(days) } });
      setMade(r.token); setStep(3); onMade(r.record);
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };

  const footer = step === 1 ? (
    <><Button variant="ghost" onClick={close}>Cancel</Button><Button variant="primary" disabled={!name.trim()} onClick={() => setStep(2)}>Next: what it may do</Button></>
  ) : step === 2 ? (
    <><Button variant="ghost" onClick={() => setStep(1)}>Back</Button><span className="flex-1" /><Button variant="primary" icon={<KeyRound className="size-4" />} loading={busy} onClick={() => void make()}>Make the token</Button></>
  ) : (
    <Button variant="primary" onClick={close}>Done</Button>
  );

  return (
    <Modal open={open} onClose={close} title="New API token" size={step === 2 ? 'lg' : 'md'} busy={busy} dirty={step < 3 && !!name} footer={footer}>
      <Stepper step={step} labels={['Name and expiry', 'What it may do', 'Copy the token']} />
      {step === 1 && (
        <form className="mt-5 flex flex-col gap-5" onSubmit={(e) => { e.preventDefault(); if (name.trim()) setStep(2); }}>
          <Field label="Name" hint="What uses it, so you know what breaks if you revoke it."><Input autoFocus value={name} maxLength={60} placeholder="Release script" onChange={(e) => setName(e.target.value)} /></Field>
          <Field label="Expires">
            <Select value={days} onChange={(e) => setDays(e.target.value)}>{EXPIRY.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select>
          </Field>
        </form>
      )}
      {step === 2 && (
        <div className="mt-4">
          <p className="mb-3 text-[13px] text-fg-2"><b className="font-semibold text-fg">{name}</b> · {expiryLabel(days)} <button type="button" className="ml-1 text-primary-hi hover:underline" onClick={() => setStep(1)}>Change</button></p>
          <PermissionPicker data={data} value={grant} onChange={setGrant} />
          {err && <Banner tone="fail" className="mt-3">{err}</Banner>}
        </div>
      )}
      {step === 3 && made && (
        <div className="mt-5">
          <Banner tone="ok" title={`${name} is ready`}>
            <p>Copy it now. It is shown once; only a hash is kept.</p>
            <div className="mt-2 flex items-center gap-2">
              <code className="min-w-0 flex-1 truncate rounded-ctl border border-line-2 bg-bg-2 px-2.5 py-1.5 font-mono text-[12.5px] text-fg">{made}</code>
              <Button size="sm" icon={<Copy className="size-3.5" />} onClick={() => { void navigator.clipboard.writeText(made); toast.success('Copied'); }}>Copy</Button>
            </div>
          </Banner>
          <p className="mt-3 text-[12.5px] text-fg-3">It may: {grantSummary(grant, data).toLowerCase()}. Change that any time with Edit what it may do.</p>
        </div>
      )}
    </Modal>
  );
}

export function Stepper({ step, labels }: { step: number; labels: string[] }) {
  return (
    <ol className="flex items-center gap-2.5 text-[13px] text-fg-3">
      {labels.map((l, i) => (
        <li key={l} className={cx('flex min-w-0 items-center gap-2.5', i < labels.length - 1 && 'flex-1')}>
          <span className={cx('flex items-center gap-2 whitespace-nowrap', i + 1 === step && 'font-medium text-fg', i + 1 < step && 'text-fg-2')}>
            <span className={cx('grid size-5 shrink-0 place-items-center rounded-full border text-[11px] font-semibold',
              i + 1 < step ? 'border-primary bg-primary text-primary-ink' : i + 1 === step ? 'border-primary text-primary-hi' : 'border-line-3')}>
              {i + 1 < step ? <Check className="size-3" strokeWidth={3} /> : i + 1}
            </span>
            <span className={cx(i + 1 !== step && 'max-sm:hidden')}>{l}</span>
          </span>
          {i < labels.length - 1 && <span className="h-px min-w-3 flex-1 bg-line-2" />}
        </li>
      ))}
    </ol>
  );
}

interface Theirs { id: number; name: string; last4: string; grant: Record<string, number>; preset: 'read' | 'run' | 'full' | null; lastUsedAt: string | null; expiresAt: string | null; owner: string; ownerUsername?: string }
interface Legacy { id: number; name: string; scopes: string[]; created_at: string; last_used_at?: string | null }
const PRESET = { read: 'Read only', run: 'Run pipelines', full: 'Everything they can do' } as const;
const th = 'px-4 py-2.5 font-normal';

/** Admins: other people's tokens, and the legacy agent tokens while any is left. Revoke only. */
function Others() {
  const toast = useToast();
  const { confirm } = useConfirm();
  const { user } = useAuth();
  const [theirs, setTheirs] = useState<Theirs[] | null>(null);
  const [areas, setAreas] = useState(12);
  const [legacy, setLegacy] = useState<Legacy[]>([]);

  const load = useCallback(async () => {
    const [t, l] = await Promise.all([
      api<{ tokens: Theirs[]; areas: unknown[] }>('/admin/api-tokens'),
      api<{ tokens: Legacy[] }>('/agent-tokens').catch(() => ({ tokens: [] as Legacy[] })),
    ]);
    // Yours are listed above, once.
    setTheirs(t.tokens.filter((x) => (x.ownerUsername ?? x.owner) !== user)); setAreas(t.areas.length); setLegacy(l.tokens);
  }, [user]);
  useEffect(() => { void (async () => { try { await load(); } catch (e) { toast.error('Could not load the tokens', { description: (e as Error).message }); } })(); }, [load, toast]);

  const revoke = async (what: string, path: string) => {
    if (!(await confirm({ title: `Revoke “${what}”?`, message: 'Anything using it stops working at once. This can’t be undone.', confirmText: 'Revoke', isDangerous: true }))) return;
    try { await api(path, { method: 'DELETE' }); toast.success('Revoked'); await load(); }
    catch (e) { toast.error((e as Error).message); }
  };
  const can = (t: Theirs) => (t.preset ? PRESET[t.preset] : `Custom · ${Object.values(t.grant).filter((v) => v > 0).length} of ${areas} areas`);

  return (
    <>
      <h2 className="mb-2 mt-8 flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.12em] text-fg-3">Other people’s <Badge tone="warn">Admins</Badge></h2>
      {theirs == null ? <Skeleton className="h-20 w-full" /> : theirs.length === 0 ? <p className="rounded-card border border-line px-4 py-5 text-center text-[13px] text-fg-3">Nobody else has made one.</p> : (
        <div className="overflow-x-auto rounded-card border border-line">
          <table className="w-full min-w-[620px] text-left text-[13.5px]">
            <thead className="bg-surface-2 font-mono text-[11px] uppercase tracking-[0.08em] text-fg-3"><tr><th className={th}>Person</th><th className={th}>Token</th><th className={th}>What it may do</th><th className={th}>Last used</th><th /></tr></thead>
            <tbody>
              {theirs.map((t) => (
                <tr key={t.id} className="border-t border-line">
                  <td className="px-4 py-3 font-medium">{t.owner}</td>
                  <td className="px-4 py-3"><div>{t.name}</div><div className="font-mono text-[12px] text-fg-3">ezp_…{t.last4}</div></td>
                  <td className="px-4 py-3 text-fg-2">{can(t)}</td>
                  <td className="px-4 py-3 text-fg-2">{ago(t.lastUsedAt, 'Never')}</td>
                  <td className="px-4 py-3 text-right"><Button size="sm" variant="ghost" className="text-fail" icon={<Trash2 className="size-3.5" />} onClick={() => void revoke(t.name, `/admin/api-tokens/${t.id}`)}>Revoke</Button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {legacy.length > 0 && (
        <section className="mt-6 rounded-card border border-dashed border-line-3 px-4 py-3.5">
          <h3 className="text-[13.5px] font-semibold">Legacy agent tokens</h3>
          <p className="text-[12.5px] text-fg-3">From before 2.0.5. They reach only the old /api/agent endpoints, not MCP, and no new ones can be made: connect an agent above instead.</p>
          <ul className="mt-2">
            {legacy.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center gap-2 border-t border-line py-2 first:border-t-0">
                <span className="font-mono text-[12.5px]">{a.name}</span>
                {a.scopes.map((x) => <Badge key={x} tone={x.endsWith('write') ? 'warn' : 'neutral'}>{x}</Badge>)}
                <span className="flex-1" />
                <span className="text-[12.5px] text-fg-3">{a.last_used_at ? `used ${ago(a.last_used_at).toLowerCase()}` : 'never used'}</span>
                <Button size="sm" variant="ghost" className="text-fail" icon={<Trash2 className="size-3.5" />} onClick={() => void revoke(a.name, `/agent-tokens/${a.id}`)}>Revoke</Button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
