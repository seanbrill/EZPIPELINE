/**
 * Checking it is you, now (2.2.0, f189 ③, f190): the six code boxes, and the passkey / Touch ID
 * button. The same parts answer a gate on a run, collect a check before a run starts, and finish
 * signing in; each caller says where the answer goes (`onSubmit`), and shows its own error.
 */
import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Fingerprint, KeyRound, Mail } from 'lucide-react';
import { api } from '../../lib/api';
import { touchIdHere, verifyWithKey, passkeysWork } from '../../lib/verify';
import type { CodeAnswer, KeyAnswer, SignInInfo } from '../../lib/verify';
import { Button } from '../ui/Button';
import { Input } from '../ui/Field';
import { cx } from '../ui/cx';

/** Six boxes for a 6-digit code: typing moves on, backspace moves back, a paste fills them all. */
export function CodeBoxes({ value, onChange, onComplete, disabled, invalid, autoFocus }: {
  value: string; onChange: (v: string) => void; onComplete?: (v: string) => void; disabled?: boolean; invalid?: boolean; autoFocus?: boolean;
}) {
  const refs = useRef<Array<HTMLInputElement | null>>([]);
  const set = (v: string, focus: number) => {
    const clean = v.replace(/\D/g, '').slice(0, 6);
    onChange(clean);
    refs.current[Math.min(focus, 5)]?.focus();
    if (clean.length === 6) onComplete?.(clean);
  };
  return (
    <div className="flex gap-2" role="group" aria-label="6-digit code">
      {Array.from({ length: 6 }, (_, i) => (
        <input key={i} ref={(el) => { refs.current[i] = el; }}
          inputMode="numeric" autoComplete={i === 0 ? 'one-time-code' : 'off'} maxLength={6} disabled={disabled}
          autoFocus={autoFocus && i === 0} aria-label={`Digit ${i + 1}`} aria-invalid={invalid || undefined}
          value={value[i] ?? ''}
          onChange={(e) => {
            const typed = e.target.value.replace(/\D/g, '');
            if (!typed) return;
            // A paste or an autofill of the whole code lands in one box: spread it.
            if (typed.length > 1) { set(value.slice(0, i) + typed, i + typed.length); return; }
            set(value.slice(0, i) + typed + value.slice(i + 1), i + 1);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Backspace') {
              e.preventDefault();
              if (value[i]) set(value.slice(0, i) + value.slice(i + 1), i);
              else if (i > 0) set(value.slice(0, i - 1) + value.slice(i), i - 1);
            } else if (e.key === 'ArrowLeft' && i > 0) refs.current[i - 1]?.focus();
            else if (e.key === 'ArrowRight' && i < 5) refs.current[i + 1]?.focus();
          }}
          onFocus={(e) => e.target.select()}
          className={cx('h-12 w-11 rounded-box border bg-bg-2 text-center font-mono text-[20px] font-semibold text-fg',
            'focus:border-primary focus:shadow-[0_0_0_3px_var(--primary-soft)] focus:outline-none disabled:opacity-55',
            invalid ? 'border-fail' : 'border-line-2')} />
      ))}
    </div>
  );
}

/**
 * An authenticator code, with the ways round it: email a code instead, or a recovery code.
 * `onSubmit` throws to say it was not right; the boxes clear for another go.
 */
export function CodeEntry({ info, onSubmit, busy, autoFocus = true }: {
  info: SignInInfo | null; onSubmit: (a: CodeAnswer) => Promise<void>; busy?: boolean; autoFocus?: boolean;
}) {
  const [code, setCode] = useState('');
  const [mode, setMode] = useState<'app' | 'email' | 'recovery'>('app');
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [working, setWorking] = useState(false);
  const noApp = info !== null && !info.totp.on;
  const canEmail = info === null || (info.email.address && info.email.mail);

  const go = async (c: string) => {
    if (working) return;
    setWorking(true); setError(null);
    try { await onSubmit({ method: mode === 'email' ? 'email' : 'totp', code: c }); } catch (e) { setError((e as Error).message); setCode(''); }
    setWorking(false);
  };
  const email = async () => {
    setSending(true); setError(null);
    try {
      const r = await api<{ sent: string }>('/verify/email', { method: 'POST' });
      setSentTo(r.sent); setMode('email'); setCode('');
    } catch (e) { setError((e as Error).message); }
    setSending(false);
  };

  return (
    <div className="flex flex-col gap-3">
      {mode === 'recovery' ? (
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void go(code.trim()); }}>
          <Input mono autoFocus value={code} onChange={(e) => setCode(e.target.value)} placeholder="xxxxx-xxxxx" aria-label="Recovery code" className="max-w-[220px]" />
          <Button type="submit" variant="primary" loading={working || busy} disabled={!code.trim()}>Continue</Button>
        </form>
      ) : noApp && mode === 'app' ? (
        <p className="text-[13px] text-fg-2">You have no authenticator app yet. <Link to="/settings/account#sign-in" className="text-primary hover:underline">Add one in Account › Sign-in</Link>{canEmail ? ', or email yourself a code.' : '.'}</p>
      ) : (
        <CodeBoxes value={code} onChange={(v) => { setCode(v); setError(null); }} onComplete={(v) => void go(v)} disabled={working || busy} invalid={!!error} autoFocus={autoFocus} />
      )}
      {mode === 'email' && sentTo && <p className="text-[12.5px] text-fg-2">A code is on its way to {sentTo}. It works for 10 minutes.</p>}
      {error && <p role="alert" className="text-[12.5px] text-fail">{error}</p>}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[13px]">
        {mode !== 'app' && !noApp && <button type="button" className="inline-flex items-center gap-1.5 text-fg-2 hover:text-fg" onClick={() => { setMode('app'); setCode(''); setError(null); }}><KeyRound className="size-3.5" />Use the app’s code</button>}
        {canEmail && mode !== 'email' && <button type="button" disabled={sending} className="inline-flex items-center gap-1.5 text-fg-2 hover:text-fg disabled:opacity-55" onClick={() => void email()}><Mail className="size-3.5" />{sending ? 'Sending…' : 'Email me a code instead'}</button>}
        {mode === 'email' && <button type="button" disabled={sending} className="text-fg-2 hover:text-fg disabled:opacity-55" onClick={() => void email()}>Send another</button>}
        {!noApp && mode === 'app' && <button type="button" className="text-fg-3 hover:text-fg" onClick={() => { setMode('recovery'); setCode(''); setError(null); }}>Use a recovery code</button>}
      </div>
    </div>
  );
}

/**
 * A passkey, or Touch ID when the desktop app runs this instance and the person turned it on.
 * What this page cannot do (an IP address, plain http, no passkey yet) is said, with where to fix it.
 */
export function KeyEntry({ info, reason, onSubmit, busy }: {
  info: SignInInfo | null; reason: string; onSubmit: (a: KeyAnswer) => Promise<void>; busy?: boolean;
}) {
  const [error, setError] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const touch = touchIdHere(info);
  const here = info?.passkeysHere ?? null;
  const mine = info ? info.passkeys.filter((p) => p.here).length : 0;
  const go = async (prefer?: 'touch-id' | 'passkey') => {
    setWorking(true); setError(null);
    try { await onSubmit(await verifyWithKey(info, reason, prefer)); } catch (e) { setError((e as Error).message); }
    setWorking(false);
  };
  const cannot = !touch && info !== null && (!passkeysWork() || !here
    ? 'Passkeys need a secure address: this page is on an IP address or plain http. Open EZPipeline at its https address, or at localhost on this computer.'
    : mine === 0 ? `You have no passkey for ${here} yet.` : null);
  return (
    <div className="flex flex-col gap-2.5">
      {cannot ? (
        <p className="text-[13px] text-fg-2">{cannot} <Link to="/settings/account#sign-in" className="text-primary hover:underline">Account › Sign-in</Link> adds one.</p>
      ) : (
        <button type="button" disabled={working || busy || info === null} onClick={() => void go()}
          className="flex w-full items-center gap-3.5 rounded-box border border-[color-mix(in_srgb,#a78bfa_45%,transparent)] bg-[color-mix(in_srgb,#a78bfa_10%,var(--surface-2))] px-4 py-3 text-left transition-colors hover:bg-[color-mix(in_srgb,#a78bfa_16%,var(--surface-2))] disabled:cursor-progress disabled:opacity-70">
          <span className="grid size-11 shrink-0 place-items-center rounded-full bg-[#a78bfa] text-[#1a1033]"><Fingerprint className="size-6" /></span>
          <span className="min-w-0">
            <span className="block text-[14px] font-semibold text-fg">{working ? 'Waiting for you…' : touch ? 'Verify with Touch ID' : 'Use a passkey'}</span>
            <span className="block text-[12.5px] text-fg-2">{touch ? 'The Mac asks for your fingerprint.' : 'Touch ID, Face ID, Windows Hello or a security key.'}</span>
          </span>
        </button>
      )}
      {touch && here && mine > 0 && <button type="button" className="self-start text-[13px] text-fg-2 hover:text-fg" onClick={() => void go('passkey')}>Use a passkey instead</button>}
      {error && <p role="alert" className="text-[12.5px] text-fail">{error}</p>}
    </div>
  );
}
