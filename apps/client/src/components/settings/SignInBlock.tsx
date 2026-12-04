/**
 * Account › Sign-in (2.2.0, f191): passkeys, Touch ID in the desktop app, an authenticator app,
 * and email codes. The same code and passkey answer a gate on a run and a pipeline's Safety.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { Copy, Fingerprint, KeyRound, Laptop, Lock, Mail, Plus, Smartphone } from 'lucide-react';
import { api } from '../../lib/api';
import { desktop } from '../../lib/desktop';
import { ago } from '../../lib/format';
import { encodeQr, qrPath } from '../../lib/qr';
import { createPasskey, passkeysWork, signInInfo } from '../../lib/verify';
import type { SignInInfo } from '../../lib/verify';
import { useToast } from '../../contexts/ToastContext';
import { useConfirm } from '../../contexts/ConfirmationContext';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { Skeleton } from '../ui/Feedback';
import { Input } from '../ui/Field';
import { Modal } from '../ui/Modal';
import { Switch } from '../ui/Toggle';
import { cx } from '../ui/cx';
import { CodeBoxes } from '../verify/Verify';

interface Me { id: number; email: string | null; isAdmin: boolean; mfaEnabled: boolean; mfaEnforced: boolean }

/** A name for a new passkey, from what this device says it is. The person can rename it. */
function deviceName(): string {
  const ua = navigator.userAgent;
  if (/iPhone/.test(ua)) return 'iPhone · Face ID';
  if (/iPad/.test(ua)) return 'iPad';
  if (/Android/.test(ua)) return 'Android phone';
  if (/Mac OS X/.test(ua)) return desktop ? 'This Mac · the app' : 'Mac · Touch ID';
  if (/Windows/.test(ua)) return 'Windows Hello';
  return 'Passkey';
}

export function SignInBlock({ me, onEmailCodes }: { me: Me; onEmailCodes: (on: boolean) => void }) {
  const toast = useToast();
  const { confirm } = useConfirm();
  const [info, setInfo] = useState<SignInInfo | null>(null);
  const [adding, setAdding] = useState(false);
  const [app, setApp] = useState<'add' | 'renew' | 'off' | null>(null);
  const load = useCallback(() => { signInInfo().then(setInfo).catch(() => setInfo(null)); }, []);
  useEffect(load, [load]);
  // A Mac with no Touch ID (no sensor, or none set up): the app says so.
  const [sensor, setSensor] = useState<boolean | null>(null);
  useEffect(() => { desktop?.canTouchId?.().then(setSensor).catch(() => setSensor(false)); }, []);
  // Linked to from a gate or the Run dialog ("Account › Sign-in"): open at it.
  const ready = !!info;
  useEffect(() => { if (ready && window.location.hash === '#sign-in') document.getElementById('sign-in')?.scrollIntoView({ block: 'start' }); }, [ready]);

  const addPasskey = async () => {
    setAdding(true);
    try {
      const { challengeId, options } = await api<{ challengeId: string; options: Parameters<typeof createPasskey>[0] }>('/me/passkeys/options', { method: 'POST' });
      const response = await createPasskey(options);
      const r = await api<{ name: string }>('/me/passkeys', { body: { challengeId, name: deviceName(), response } });
      toast.success(`Passkey added · ${r.name}`, { description: 'It signs you in here, and answers passkey gates.' });
      load();
    } catch (e) { toast.error('No passkey was added', { description: (e as Error).message }); }
    setAdding(false);
  };
  const removeKey = async (id: string, name: string) => {
    if (!(await confirm({ title: `Remove ${name}?`, message: 'It stops signing you in at once. The passkey stays on the device until you delete it there.', confirmText: 'Remove', isDangerous: true }))) return;
    try { await api(`/me/passkeys/${encodeURIComponent(id)}`, { method: 'DELETE' }); load(); } catch (e) { toast.error((e as Error).message); }
  };
  const rename = async (id: string, name: string) => {
    try { await api(`/me/passkeys/${encodeURIComponent(id)}`, { method: 'PATCH', body: { name } }); load(); } catch (e) { toast.error((e as Error).message); }
  };
  const touchId = async (on: boolean) => {
    try {
      if (on) {
        // Turning it on asks for Touch ID once, so it is the person at this Mac who says so.
        const { challengeId } = await api<{ challengeId: string }>('/verify/touch-id/challenge', { method: 'POST' });
        const r = await desktop!.touchId!('turn on Touch ID for EZPipeline', challengeId);
        if (!r.ok) throw new Error(r.message ?? 'Touch ID did not pass.');
        await api('/me/touch-id', { method: 'PUT', body: { on: true, challengeId } });
      } else await api('/me/touch-id', { method: 'PUT', body: { on: false } });
      load();
    } catch (e) { toast.error('Touch ID is unchanged', { description: (e as Error).message }); }
  };

  if (!info) return <Skeleton className="h-64 w-full" />;
  // Shown while it is on, whatever the sensor says, so it can be turned off.
  const canTouch = info.touchId.available && !!desktop?.touchId && desktop.platform === 'darwin' && (sensor !== false || info.touchId.on);
  const here = info.passkeysHere;

  return (
    <div id="sign-in" className="flex max-w-[640px] scroll-mt-6 flex-col gap-4">
      <Card icon={<Fingerprint className="size-[18px]" />} tone="key" title="Passkeys" sub="Sign in with your face or fingerprint, and no password."
        action={here && passkeysWork() ? <Button size="sm" icon={<Plus className="size-4" />} loading={adding} onClick={() => void addPasskey()}>Add a passkey</Button> : undefined}>
        {info.passkeys.map((k) => (
          <Row key={k.id} icon={/iPhone|Android|phone/i.test(k.name) ? <Smartphone className="size-4" /> : <Laptop className="size-4" />}
            title={<Renamable value={k.name} onSave={(n) => void rename(k.id, n)} />}
            sub={<>Added {ago(k.createdAt)}{k.lastUsedAt ? ` · used ${ago(k.lastUsedAt)}` : ' · not used yet'}{!k.here && <span className="text-warn"> · for {k.rpId}, not this address</span>}</>}
            end={<Button size="sm" variant="ghost" onClick={() => void removeKey(k.id, k.name)}>Remove</Button>} />
        ))}
        {canTouch && (
          <Row icon={<Laptop className="size-4" />} title="Touch ID in this app" sub={`The desktop app on this Mac checks your fingerprint${info.touchId.on ? ' · on' : ''}`}
            end={<Switch checked={info.touchId.on} onChange={(on) => void touchId(on)} label={<span className="sr-only">Touch ID in this app</span>} />} />
        )}
        {!info.passkeys.length && !canTouch && <p className="px-1 text-[13px] text-fg-3">None yet.</p>}
        <p className="px-1 text-[12px] leading-relaxed text-fg-3">
          {here && passkeysWork()
            ? `Passkeys work where EZPipeline opens over https, or at localhost. A passkey added here is for ${here}. Each is a public key here: nothing stored on the server can sign anyone in.`
            : 'This page is on an IP address or plain http, where browsers refuse passkeys. Open EZPipeline at its https address, or at localhost on this computer, to add one.'}
        </p>
      </Card>

      <Card icon={<Lock className="size-[18px]" />} tone="neutral" title="Two-step sign-in" sub="After the password, a code. Gates and Safety ask for the same.">
        <Row icon={<KeyRound className="size-4" />}
          title={<span className="flex items-center gap-2">Authenticator app {info.totp.on ? <Badge tone="ok">On</Badge> : <Badge>Off</Badge>}</span>}
          sub={info.totp.on ? `${info.totp.recoveryLeft} recovery code${info.totp.recoveryLeft === 1 ? '' : 's'} left` : '1Password, Google Authenticator, Authy or your phone’s Passwords app'}
          end={info.totp.on ? <>
            <Button size="sm" variant="ghost" onClick={() => setApp('renew')}>New recovery codes</Button>
            <Button size="sm" variant="ghost" onClick={() => setApp('off')}>Turn off</Button>
          </> : <Button size="sm" onClick={() => setApp('add')}>Add</Button>} />
        <Row icon={<Mail className="size-4" />} title="Email codes"
          sub={!info.email.mail ? <span className="text-warn">Mail is not set up on this instance (Settings › General)</span>
            : !me.email ? 'Add an email above first.'
              : me.mfaEnforced ? `This instance asks everyone for a code${me.isAdmin ? '' : '. An admin can turn yours off'}.` : 'A code by email after your password.'}
          end={<Switch checked={me.mfaEnabled} disabled={!me.email || !info.email.mail || (me.mfaEnabled && me.mfaEnforced && !me.isAdmin)} onChange={onEmailCodes}
            label={<span className="sr-only">Email codes</span>} />} />
      </Card>

      {app === 'add' && <AddAppModal onClose={() => { setApp(null); load(); }} />}
      {(app === 'renew' || app === 'off') && <AppCodeModal mode={app} onClose={() => { setApp(null); load(); }} />}
    </div>
  );
}

function Card({ icon, tone, title, sub, action, children }: { icon: ReactNode; tone: 'key' | 'neutral'; title: string; sub: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2.5 rounded-card border border-line bg-surface p-4">
      <header className="flex items-start gap-3">
        <span className={cx('grid size-9 shrink-0 place-items-center rounded-box border', tone === 'key'
          ? 'border-[color-mix(in_srgb,#a78bfa_42%,transparent)] bg-[color-mix(in_srgb,#a78bfa_13%,transparent)] text-[#c4b5fd]' : 'border-line-2 bg-surface-3 text-fg-2')}>{icon}</span>
        <div className="min-w-0 flex-1">
          <h3 className="text-[15px] font-semibold">{title}</h3>
          <p className="text-[12.5px] text-fg-3">{sub}</p>
        </div>
        {action}
      </header>
      {children}
    </section>
  );
}

function Row({ icon, title, sub, end }: { icon: ReactNode; title: ReactNode; sub: ReactNode; end?: ReactNode }) {
  return (
    <div className="flex items-center gap-3 rounded-box border border-line bg-surface-2/60 px-3.5 py-2.5">
      <span className="shrink-0 text-fg-3">{icon}</span>
      <div className="min-w-0 flex-1">
        <div className="truncate text-[13.5px] font-medium">{title}</div>
        <div className="truncate text-[12.5px] text-fg-3">{sub}</div>
      </div>
      {end && <div className="flex shrink-0 items-center gap-1">{end}</div>}
    </div>
  );
}

/** A passkey's name, renamed in place. */
function Renamable({ value, onSave }: { value: string; onSave: (v: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [v, setV] = useState(value);
  if (!editing) return <button type="button" title="Rename" className="max-w-full truncate text-left hover:underline" onClick={() => { setV(value); setEditing(true); }}>{value}</button>;
  const done = () => { setEditing(false); if (v.trim() && v.trim() !== value) onSave(v.trim()); };
  return <input autoFocus value={v} aria-label="Passkey name" onChange={(e) => setV(e.target.value)} onBlur={done}
    onKeyDown={(e) => { if (e.key === 'Enter') done(); if (e.key === 'Escape') setEditing(false); }}
    className="h-6 w-full max-w-[280px] rounded-[5px] border border-primary bg-bg-2 px-1.5 text-[13.5px] outline-none" />;
}

function RecoveryCodes({ codes }: { codes: string[] }) {
  const toast = useToast();
  return (
    <div className="rounded-box border border-dashed border-line-2 p-3.5">
      <div className="mb-2.5 flex items-baseline gap-3">
        <b className="text-[13px]">Recovery codes</b>
        <span className="text-[12px] text-fg-3">Shown once. Each signs you in one time if the app is lost.</span>
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {codes.map((c) => <code key={c} className="rounded-[6px] border border-line-2 bg-bg-2 px-2 py-1.5 text-center font-mono text-[12.5px]">{c}</code>)}
      </div>
      <Button size="sm" className="mt-2.5" icon={<Copy className="size-3.5" />}
        onClick={() => { void navigator.clipboard?.writeText(codes.join('\n')); toast.success('Copied'); }}>Copy all</Button>
    </div>
  );
}

/** Add an authenticator app (f191 ②): the QR, the key, the first code, then the recovery codes. */
function AddAppModal({ onClose }: { onClose: () => void }) {
  const [start, setStart] = useState<{ secret: string; otpauth: string } | null>(null);
  const [code, setCode] = useState('');
  const [codes, setCodes] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  useEffect(() => { api<{ secret: string; otpauth: string }>('/me/totp/start', { method: 'POST' }).then(setStart).catch((e) => setError((e as Error).message)); }, []);
  const qr = useMemo(() => { try { return start ? qrPath(encodeQr(start.otpauth)) : null; } catch { return null; } }, [start]);
  const turnOn = async (c = code) => {
    if (c.length !== 6 || busy) return;
    setBusy(true); setError(null);
    try { setCodes((await api<{ recoveryCodes: string[] }>('/me/totp/confirm', { body: { code: c } })).recoveryCodes); }
    catch (e) { setError((e as Error).message); setCode(''); }
    setBusy(false);
  };
  const key = start?.secret.replace(/(.{4})/g, '$1 ').trim();
  return (
    <Modal open onClose={onClose} size="md" title="Add an authenticator app" busy={busy}
      footer={codes ? <Button variant="primary" onClick={onClose}>Done</Button> : <>
        <Button variant="ghost" onClick={onClose}>Cancel</Button>
        <Button variant="primary" loading={busy} disabled={code.length !== 6} onClick={() => void turnOn()}>Turn on</Button>
      </>}>
      {!codes ? (
        <div className="flex flex-col gap-4">
          <div className="flex gap-4 max-sm:flex-col">
            <div className={cx('grid size-[164px] shrink-0 place-items-center rounded-[12px]', qr ? 'bg-white' : 'border border-dashed border-line-2 bg-surface-2')}>
              {qr ? (
                <svg viewBox={`0 0 ${qr.size} ${qr.size}`} className="size-[164px]" shapeRendering="crispEdges" role="img" aria-label="A code for your authenticator app to scan"><path d={qr.d} fill="#000" /></svg>
              ) : <span className="px-4 text-center text-[12px] text-fg-3">{start ? 'Enter the key instead' : 'Making a key…'}</span>}
            </div>
            <ol className="flex list-decimal flex-col gap-2 pl-4 text-[13px] text-fg-2">
              <li>Scan this with 1Password, Google Authenticator, Authy or your phone’s Passwords app.</li>
              <li>Can’t scan? Enter this key: {key && <code className="ml-1 break-all rounded-[5px] border border-line-2 bg-bg-2 px-1.5 font-mono text-[12px] text-fg">{key}</code>}
                {start && <button type="button" aria-label="Copy the key" className="ml-1.5 align-middle text-fg-3 hover:text-fg" onClick={() => { void navigator.clipboard?.writeText(start.secret); toast.success('Key copied'); }}><Copy className="inline size-3.5" /></button>}
              </li>
              <li>Type the code it shows:</li>
            </ol>
          </div>
          <CodeBoxes value={code} onChange={(v) => { setCode(v); setError(null); }} onComplete={(v) => void turnOn(v)} disabled={!start || busy} invalid={!!error} autoFocus />
          {error && <p role="alert" className="text-[12.5px] text-fail">{error}</p>}
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <p className="text-[13.5px] text-fg-2">Your authenticator app is on. Signing in asks for its code after your password, and so do code gates and pipelines that ask for one.</p>
          <RecoveryCodes codes={codes} />
        </div>
      )}
    </Modal>
  );
}

/** New recovery codes, or turning the app off: both ask for a code from it first (or a recovery code). */
function AppCodeModal({ mode, onClose }: { mode: 'renew' | 'off'; onClose: () => void }) {
  const toast = useToast();
  const [code, setCode] = useState('');
  const [recovery, setRecovery] = useState(false);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const go = async (c = code) => {
    if (!c.trim() || busy) return;
    setBusy(true); setError(null);
    try {
      if (mode === 'renew') setCodes((await api<{ recoveryCodes: string[] }>('/me/totp/recovery', { body: { code: c.trim() } })).recoveryCodes);
      else { await api('/me/totp', { method: 'DELETE', body: { code: c.trim() } }); toast.info('Authenticator app removed'); onClose(); }
    } catch (e) { setError((e as Error).message); setCode(''); }
    setBusy(false);
  };
  return (
    <Modal open onClose={onClose} size="sm" busy={busy}
      title={mode === 'renew' ? 'New recovery codes' : 'Turn off the authenticator app?'}
      description={codes ? undefined : mode === 'renew' ? 'The codes you have now stop working.' : 'Signing in, code gates and pipelines that ask for a code will not take its codes any more.'}
      footer={codes ? <Button variant="primary" onClick={onClose}>Done</Button> : <>
        <Button variant="ghost" onClick={onClose}>Cancel</Button>
        <Button variant={mode === 'off' ? 'danger-solid' : 'primary'} loading={busy} disabled={recovery ? !code.trim() : code.length !== 6} onClick={() => void go()}>{mode === 'renew' ? 'Make new codes' : 'Turn off'}</Button>
      </>}>
      {codes ? <RecoveryCodes codes={codes} /> : (
        <div className="flex flex-col gap-3">
          <p className="text-[13px] text-fg-2">{recovery ? 'A recovery code:' : 'A code from the app, to say it is you:'}</p>
          {recovery
            ? <Input mono autoFocus value={code} placeholder="xxxxx-xxxxx" aria-label="Recovery code" onChange={(e) => setCode(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void go(); }} />
            : <CodeBoxes value={code} onChange={(v) => { setCode(v); setError(null); }} onComplete={(v) => void go(v)} disabled={busy} invalid={!!error} autoFocus />}
          {error && <p role="alert" className="text-[12.5px] text-fail">{error}</p>}
          <button type="button" className="self-start text-[12.5px] text-fg-3 hover:text-fg" onClick={() => { setRecovery((r) => !r); setCode(''); setError(null); }}>
            {recovery ? 'Use the app’s code' : 'Use a recovery code'}
          </button>
        </div>
      )}
    </Modal>
  );
}
