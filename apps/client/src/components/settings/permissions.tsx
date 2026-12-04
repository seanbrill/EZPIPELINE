/**
 * What a token may do, area by area (2.0.5, design sheet f177): the picker the
 * API tokens and Connect an agent wizards share, its one-line summary, and the
 * dialog that changes an existing token's permissions.
 *
 * The areas and presets come from the server (GET /me/tokens), the same list
 * it checks every request against, so the picker cannot offer something the
 * server does not know or leave out something it does.
 */
import { useId, useState } from 'react';
import { api } from '../../lib/api';
import { useToast } from '../../contexts/ToastContext';
import { Button } from '../ui/Button';
import { Modal } from '../ui/Modal';
import { Banner } from '../ui/Feedback';
import { cx } from '../ui/cx';
import { granted, grantSummary, presetOf, type Access, type Area, type Grant, type GrantData, type Tok } from './grant';


const word = (a: Area, v: Access) => (a.kind === 'allow' ? 'allow' : v === 2 ? 'change' : 'see');

/** Each granted area as a chip, then one dashed chip naming what it may not touch (f177, step 2 done). */
export function GrantChips({ grant, data }: { grant: Grant; data: GrantData }) {
  const off = data.areas.filter((a) => !(grant[a.id] ?? 0));
  return (
    <span className="flex flex-wrap gap-1.5">
      {granted(grant, data).map((a) => (
        <span key={a.id} className="rounded-full border border-line-2 bg-surface-2 px-2 text-[11.5px] leading-[20px] text-fg-2">{a.short}: {word(a, grant[a.id])}</span>
      ))}
      {off.length > 0 && <span className="rounded-full border border-dashed border-line-2 px-2 text-[11.5px] leading-[20px] text-fg-3">Not {off.map((a) => a.short.toLowerCase()).join(', ')}</span>}
    </span>
  );
}

/** Presets, then the grid: None / See / Change per area (None / Allow for single actions). */
export function PermissionPicker({ data, value, onChange }: { data: GrantData; value: Grant; onChange: (g: Grant) => void }) {
  const uid = useId();
  const current = presetOf(value, data);
  const sections = (['Pipelines', 'You', 'Admin'] as const).map((s) => ({ s, areas: data.areas.filter((a) => a.section === s) })).filter((x) => x.areas.length);
  const set = (id: string, v: Access) => onChange({ ...value, [id]: v });

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4" role="radiogroup" aria-label="Start from">
        {data.presets.map((p) => (
          <button key={p.id} type="button" role="radio" aria-checked={current?.id === p.id} onClick={() => onChange({ ...p.grant })}
            className={cx('flex flex-col gap-0.5 rounded-box border px-3 py-2.5 text-left transition-colors',
              current?.id === p.id ? 'border-primary bg-primary-soft shadow-[inset_0_0_0_1px_var(--color-primary)]' : 'border-line-2 bg-surface-2 hover:border-line-3')}>
            <span className="text-[13px] font-semibold">{p.label}</span>
            <span className="text-[12px] leading-snug text-fg-3">{p.desc}</span>
          </button>
        ))}
        <span aria-checked={!current} role="radio" aria-disabled
          className={cx('flex flex-col gap-0.5 rounded-box border px-3 py-2.5', !current ? 'border-primary bg-primary-soft shadow-[inset_0_0_0_1px_var(--color-primary)]' : 'border-dashed border-line-2 text-fg-3')}>
          <span className="text-[13px] font-semibold">Custom</span>
          <span className="text-[12px] leading-snug text-fg-3">{!current ? `${granted(value, data).length} of ${data.areas.length} areas` : 'Change any row below'}</span>
        </span>
      </div>

      <div className="overflow-hidden rounded-box border border-line">
        <div className="grid grid-cols-[minmax(0,1fr)_52px_52px_80px] items-center bg-bg-2 px-3.5 py-2 font-mono text-[10.5px] uppercase tracking-[0.06em] text-fg-3 sm:grid-cols-[minmax(0,1fr)_72px_72px_96px]">
          <span>Area</span><span className="text-center">None</span><span className="text-center">See</span><span className="text-center">Change</span>
        </div>
        {sections.map(({ s, areas }) => (
          <div key={s}>
            <div className="border-t border-line px-3.5 pb-1 pt-2.5 font-mono text-[10.5px] uppercase tracking-[0.08em] text-fg-3">{s}</div>
            {areas.map((a, i) => {
              const v = (value[a.id] ?? 0) as Access;
              const cell = (to: Access, text?: string) => (
                <label className={cx('flex cursor-pointer items-center justify-center gap-1.5 text-[12.5px] text-fg-2', text && 'justify-self-center')}>
                  <input type="radio" className="peer sr-only" name={`${uid}-${a.id}`} checked={v === to} onChange={() => set(a.id, to)}
                    aria-label={`${a.label}: ${to === 0 ? 'none' : a.kind === 'allow' ? 'allow' : to === 2 ? 'change' : 'see'}`} />
                  <span aria-hidden className={cx('block size-4 rounded-full border-[1.5px] border-line-3 transition-[border] peer-focus-visible:ring-2 peer-focus-visible:ring-primary/60',
                    v === to && 'border-[5px] border-primary')} />
                  {text}
                </label>
              );
              return (
                <div key={a.id} role="radiogroup" aria-label={a.label}
                  className={cx('grid grid-cols-[minmax(0,1fr)_52px_52px_80px] items-center px-3.5 py-2 sm:grid-cols-[minmax(0,1fr)_72px_72px_96px]', i > 0 && 'border-t border-line', v > 0 && 'bg-primary-soft/40')}>
                  <span className="flex min-w-0 flex-col pr-2">
                    <span className="text-[13.5px] font-medium">{a.label}</span>
                    <span className="text-[12px] text-fg-3">{a.desc}</span>
                  </span>
                  {cell(0)}
                  {a.kind === 'allow' ? <span aria-hidden className="mx-auto block h-px w-4 bg-line-2" /> : cell(1)}
                  {a.kind === 'allow' ? cell(2, 'Allow') : cell(2)}
                </div>
              );
            })}
          </div>
        ))}
      </div>

      <p className="rounded-box border border-warn-line bg-warn-soft px-3 py-2 text-[12.5px] text-fg-2">
        <b className="font-semibold text-warn">Never, for any token:</b> passwords, sign-in codes and tokens, the terminal and the assistant. On each pipeline it can do no more than you can.
      </p>
    </div>
  );
}

/** Change what an existing token may do. The token itself stays the same. */
export function EditGrantModal({ token, data, onClose, onSaved }: { token: Tok | null; data: GrantData | null; onClose: () => void; onSaved: (t: Tok) => void }) {
  const toast = useToast();
  const [g, setG] = useState<Grant>(token?.grant ?? {});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  // The dialog starts from the token it opens on (state derived during render, not in an effect).
  const [forId, setForId] = useState<number | null>(token?.id ?? null);
  if (token && token.id !== forId) { setForId(token.id); setG({ ...token.grant }); setErr(null); }

  const save = async () => {
    if (!token) return;
    setBusy(true); setErr(null);
    try {
      const r = await api<{ record: Tok }>(`/me/tokens/${token.id}`, { method: 'PATCH', body: { grant: g } });
      toast.success('Saved', { description: `${token.name} may now do ${grantSummary(r.record.grant, data!).toLowerCase()}. It works at once; the token is the same.` });
      onSaved(r.record);
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };

  return (
    <Modal open={!!token} onClose={onClose} title={token ? `What ${token.name} may do` : ''} description="Takes effect on its next call. The token stays the same." size="lg" busy={busy}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} onClick={() => void save()}>Save</Button></>}>
      {data && token && <PermissionPicker data={data} value={g} onChange={setG} />}
      {err && <Banner tone="fail" className="mt-3">{err}</Banner>}
    </Modal>
  );
}
