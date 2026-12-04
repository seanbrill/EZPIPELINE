/**
 * Settings › API tokens (f147; 2.0.5 f177): tokens that act as you, or less.
 *
 * New token is a wizard: 1 Name and expiry, 2 What it may do (area by area,
 * components/settings/permissions.tsx, the same picker Connect an agent uses),
 * 3 Copy the token, shown once. A token's permissions can be changed later
 * without making a new one.
 */
import { useEffect, useState } from 'react';
import { Check, Copy, KeyRound, Plus, SlidersHorizontal, Trash2 } from 'lucide-react';
import { api } from '../../lib/api';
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
  const [tokens, setTokens] = useState<Tok[] | null>(null);
  const [data, setData] = useState<GrantData | null>(null);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Tok | null>(null);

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
      <PageHead title="API tokens" lede="For scripts and CI calling this server as you. A token can do what you can, or less; never more."
        action={<Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setOpen(true)} disabled={!data}>New token</Button>} />

      {tokens == null ? <Skeleton className="h-32 w-full" /> : tokens.length === 0 ? (
        <EmptyState icon={<KeyRound />} title="No tokens yet" action={<Button onClick={() => setOpen(true)} disabled={!data}>New token</Button>}>Make one for each script, so you can revoke one without breaking the rest.</EmptyState>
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
      <p className="mt-4 text-[13px] text-fg-3">Send it as <code className="font-mono text-fg-2">Authorization: Bearer ezp_…</code>. Each use is in the audit log under your name.</p>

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
