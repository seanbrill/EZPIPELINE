/**
 * Sign in (design sheet f8, f9; phone f18; passkeys and the second step f191 ③ ④).
 *
 * Password first, or a passkey (a face or a finger on this device), or Touch ID in
 * the desktop app for whoever turned it on. Then, for an account with an
 * authenticator app, its code (or an emailed one, a recovery code, or a passkey);
 * for an account with email codes on, the code. If the instance requires codes
 * and the account has no email yet, it is asked for one and proves it with a
 * code, using a token good only for that.
 */
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { ArrowLeft, Eye, EyeOff, Fingerprint, KeyRound, Mail, Smartphone } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { api, ApiError } from '../../lib/api';
import { AuthShell, CodeInput } from '../../components/auth/AuthShell';
import { useInstance } from '../../lib/instance';
import { Button } from '../../components/ui/Button';
import { Field, Input } from '../../components/ui/Field';
import { Checkbox } from '../../components/ui/Toggle';
import { Banner } from '../../components/ui/Feedback';
import { getPasskey, passkeysWork } from '../../lib/verify';
import { desktop, desktopMac } from '../../lib/desktop';

type Stage = 'password' | 'code' | 'email' | 'email-code' | 'two-step';
interface LoginAnswer {
  token?: string; username?: string; isAdmin?: boolean; mfaRequired?: boolean; emailMasked?: string; emailSetupRequired?: boolean; mfaSetupRequired?: boolean; deviceToken?: string;
  /** An authenticator app is on: its code next, with this ticket (5 minutes). `email`: masked, when a code can be emailed instead. */
  twoStep?: boolean; ticket?: string; email?: string | null;
}
/** The second step's three ways: the app's code, an emailed one, a recovery code. */
type SecondWay = 'app' | 'email' | 'recovery';
type GetOptions = Parameters<typeof getPasskey>[0];

const RESEND_AFTER = 45;

export default function LoginPage() {
  const nav = useNavigate();
  const loc = useLocation();
  const { login } = useAuth();
  const inst = useInstance();
  const [stage, setStage] = useState<Stage>('password');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [remember, setRemember] = useState(true);
  const [trust, setTrust] = useState(false);
  const [code, setCode] = useState('');
  const [masked, setMasked] = useState('');
  const [email, setEmail] = useState('');
  const [setupToken, setSetupToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [ticket, setTicket] = useState('');
  const [ticketEmail, setTicketEmail] = useState<string | null>(null);
  const [way, setWay] = useState<SecondWay>('app');
  const [recovery, setRecovery] = useState('');
  const [touchPeople, setTouchPeople] = useState<Array<{ username: string; name: string }>>([]);
  const canPasskey = passkeysWork();
  const [wait, setWait] = useState(0);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => {
    api<{ initialized: boolean }>('/setup/state', { token: '' }).then((s) => { if (!s.initialized) nav('/setup', { replace: true }); }).catch(() => {});
  }, [nav]);
  useEffect(() => () => window.clearInterval(timer.current), []);
  // In the desktop app on a Mac: who turned Touch ID on (the server answers only the app's own window).
  useEffect(() => {
    if (!desktopMac || !desktop?.touchId) return;
    api<{ people: Array<{ username: string; name: string }> }>('/login/touch-id', { token: '' }).then((r) => setTouchPeople(r.people)).catch(() => {});
  }, []);

  const startWait = () => {
    setWait(RESEND_AFTER);
    window.clearInterval(timer.current);
    timer.current = window.setInterval(() => setWait((w) => { if (w <= 1) window.clearInterval(timer.current); return Math.max(0, w - 1); }), 1000);
  };
  const finish = (a: LoginAnswer) => {
    if (a.deviceToken) { try { localStorage.setItem('device_token', a.deviceToken); } catch { /* storage blocked */ } }
    login(a.token!, a.username!, !!a.isAdmin);
    const from = (loc.state as { from?: string } | null)?.from;
    nav(a.mfaSetupRequired ? '/settings/account' : from && from !== '/login' ? from : '/', { replace: true });
  };
  const run = async (fn: () => Promise<void>) => {
    setBusy(true); setError('');
    try { await fn(); } catch (e) { setError(e instanceof ApiError ? e.message : 'Could not reach the server.'); }
    setBusy(false);
  };

  const signIn = (e: FormEvent) => { e.preventDefault(); void run(async () => {
    let deviceToken: string | null = null;
    try { deviceToken = localStorage.getItem('device_token'); } catch { /* storage blocked */ }
    const a = await api<LoginAnswer>('/login', { body: { username, password, deviceToken, remember }, token: '' });
    if (a.twoStep) { secondStep(a); return; }
    if (a.mfaRequired) { setMasked(a.emailMasked ?? 'your email'); setCode(''); setStage('code'); startWait(); return; }
    if (a.emailSetupRequired) { setSetupToken(a.token!); setStage('email'); return; }
    finish(a);
  }); };
  const verify = (c = code) => { if (c.length === 6) void run(async () => {
    finish(await api<LoginAnswer>('/auth/mfa/verify', { body: { username, code: c, rememberMe: trust, remember }, token: '' }));
  }); };
  const resend = () => void run(async () => { await api('/auth/mfa/resend', { body: { username }, token: '' }); startWait(); });
  const sendEmailCode = (e: FormEvent) => { e.preventDefault(); void run(async () => {
    await api('/auth/setup/email-challenge', { body: { email }, token: setupToken });
    setMasked(email); setCode(''); setStage('email-code'); startWait();
  }); };
  const verifyEmail = (c = code) => { if (c.length === 6) void run(async () => {
    finish(await api<LoginAnswer>('/auth/setup/email-verify', { body: { code: c }, token: setupToken }));
  }); };
  const back = () => { setStage('password'); setCode(''); setRecovery(''); setError(''); setPassword(''); setTicket(''); };

  // ── The second step, for an account with an authenticator app ──
  const secondStep = (a: LoginAnswer) => {
    setTicket(a.ticket!); setTicketEmail(a.email ?? null); setUsername(a.username ?? username);
    setWay('app'); setCode(''); setRecovery(''); setStage('two-step');
  };
  const verifySecond = (c = way === 'recovery' ? recovery : code) => {
    if (way === 'recovery' ? c.replace(/[^0-9a-f]/gi, '').length !== 10 : c.length !== 6) return;
    void run(async () => {
      try {
        finish(await api<LoginAnswer>('/login/second', { body: { ticket, code: c, rememberMe: trust, ...(way === 'email' ? { method: 'email' } : {}) }, token: '' }));
      } catch (e) { setCode(''); throw e; }
    });
  };
  const emailInstead = () => void run(async () => {
    const r = await api<{ sent: string }>('/login/second/email', { body: { ticket }, token: '' });
    setMasked(r.sent); setWay('email'); setCode(''); startWait();
  });

  // ── A passkey: no username, no password; the passkey says whose it is ──
  const withPasskey = () => void run(async () => {
    const { challengeId, options } = await api<{ challengeId: string; options: GetOptions }>('/login/passkey/options', { method: 'POST', token: '' });
    const response = await getPasskey(options);
    const a = await api<LoginAnswer>('/login/passkey', { body: { challengeId, response, remember }, token: '' });
    if (a.twoStep) {
      // The passkey did not check who was there (no face, finger or PIN): it counts as one step.
      secondStep(a);
      setError('That passkey did not check it was you, so it counts as one step. Enter your authenticator code too.');
      return;
    }
    finish(a);
  });

  // ── Touch ID, in the desktop app ──
  const withTouchId = (who: { username: string; name: string }) => void run(async () => {
    const { challengeId } = await api<{ challengeId: string }>('/login/touch-id/challenge', { method: 'POST', token: '' });
    const r = await desktop!.touchId!(`sign in as ${who.name}`, challengeId);
    if (!r.ok) throw new Error(r.message ?? 'Touch ID did not pass.');
    finish(await api<LoginAnswer>('/login/touch-id', { body: { username: who.username, challengeId, remember }, token: '' }));
  });

  return (
    <AuthShell>
      {stage === 'password' && (
        <form onSubmit={signIn} className="flex flex-col gap-5">
          <div>
            <span className="inline-flex items-center gap-1.5 rounded-[6px] border border-line-2 bg-surface px-2 py-0.5 font-mono text-[11.5px] text-fg-2"><span className="size-1.5 rounded-full bg-primary" />{window.location.host}</span>
            <h1 className="mt-3 text-[30px] font-semibold leading-tight tracking-[-0.02em]">Sign in to {inst?.name ?? 'EZPipeline'}</h1>
            <p className="mt-1.5 text-[14px] text-fg-2">Use the account an admin made for you.</p>
          </div>
          {error && <Banner tone="fail">{error}</Banner>}
          <Field label="Username or email">
            <Input autoFocus autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} required className="h-11" />
          </Field>
          <Field label="Password">
            <Input type={show ? 'text' : 'password'} autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required
              trailing={<button type="button" className="grid size-7 place-items-center text-fg-3 hover:text-fg" aria-label={show ? 'Hide password' : 'Show password'} onClick={() => setShow(!show)}>{show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}</button>} />
          </Field>
          <Checkbox checked={remember} onChange={setRemember} label="Keep me signed in on this device for 30 days" />
          <Button type="submit" variant="primary" size="lg" loading={busy} disabled={!username || !password}>Sign in</Button>
          {(canPasskey || touchPeople.length > 0) && (
            <div className="flex flex-col gap-2.5">
              <div className="flex items-center gap-3 text-[12px] text-fg-3" aria-hidden><span className="h-px flex-1 bg-line" />or<span className="h-px flex-1 bg-line" /></div>
              {touchPeople.map((p) => (
                <Button key={p.username} type="button" variant="secondary" size="lg" icon={<Fingerprint className="size-4" />} disabled={busy} onClick={() => withTouchId(p)}>Use Touch ID · {p.name}</Button>
              ))}
              {canPasskey && <Button type="button" variant="secondary" size="lg" icon={<KeyRound className="size-4" />} disabled={busy} onClick={withPasskey}>Sign in with a passkey</Button>}
            </div>
          )}
          <p className="text-[12.5px] leading-relaxed text-fg-3">Forgot your password? An admin can set a new one for you in Settings › Users &amp; roles.</p>
        </form>
      )}

      {(stage === 'code' || stage === 'email-code') && (
        <div className="flex flex-col gap-5">
          <button type="button" onClick={back} className="inline-flex w-fit items-center gap-1.5 text-[13px] text-fg-2 hover:text-fg"><ArrowLeft className="size-3.5" />Use a different account</button>
          <span className="grid size-11 place-items-center rounded-box border border-primary/40 bg-primary/10 text-primary-hi"><Mail className="size-5" /></span>
          <div>
            <h1 className="text-[30px] font-semibold tracking-[-0.02em]">Check your email</h1>
            <p className="mt-1.5 text-[14px] leading-relaxed text-fg-2">We sent a 6-digit code to <b className="font-medium text-fg">{masked}</b>. It works once and expires in 10 minutes.</p>
          </div>
          {error && <Banner tone="fail">{error}</Banner>}
          <CodeInput value={code} onChange={setCode} disabled={busy} onComplete={(c) => (stage === 'code' ? verify(c) : verifyEmail(c))} />
          {stage === 'code' && <Checkbox checked={trust} onChange={setTrust} label="Trust this browser for 30 days" />}
          <Button variant="primary" size="lg" loading={busy} disabled={code.length < 6} onClick={() => (stage === 'code' ? verify() : verifyEmail())}>{stage === 'code' ? 'Verify and sign in' : 'Verify email'}</Button>
          <div className="flex justify-between text-[12.5px] text-fg-3">
            {wait > 0 ? <span>Didn&rsquo;t get it? Resend in <span className="font-mono text-fg-2">0:{String(wait).padStart(2, '0')}</span></span>
              : <button type="button" className="text-primary-hi hover:underline" onClick={stage === 'code' ? resend : () => setStage('email')}>{stage === 'code' ? 'Send a new code' : 'Use a different email'}</button>}
            <span>Check spam first</span>
          </div>
          {stage === 'code' && <p className="text-[12.5px] leading-relaxed text-fg-3">Lost access to this inbox? An admin can turn email codes off for your account in Settings › Users &amp; roles.</p>}
        </div>
      )}

      {stage === 'two-step' && (
        <div className="flex flex-col gap-5">
          <button type="button" onClick={back} className="inline-flex w-fit items-center gap-1.5 text-[13px] text-fg-2 hover:text-fg"><ArrowLeft className="size-3.5" />Use a different account</button>
          <span className="grid size-11 place-items-center rounded-box border border-primary/40 bg-primary/10 text-primary-hi">
            {way === 'email' ? <Mail className="size-5" /> : way === 'recovery' ? <KeyRound className="size-5" /> : <Smartphone className="size-5" />}
          </span>
          <div>
            <h1 className="text-[30px] font-semibold tracking-[-0.02em]">{way === 'email' ? 'Check your email' : way === 'recovery' ? 'A recovery code' : 'Your authenticator code'}</h1>
            <p className="mt-1.5 text-[14px] leading-relaxed text-fg-2">
              {way === 'email' ? <>We sent a 6-digit code to <b className="font-medium text-fg">{masked}</b>. It works once and expires in 10 minutes.</>
                : way === 'recovery' ? <>One of the codes you saved when you added the app, like <span className="font-mono text-fg">a1b2c-3d4e5</span>. Each works once.</>
                : <>Open your authenticator app and enter the code for EZPipeline · <b className="font-medium text-fg">{username}</b>.</>}
            </p>
          </div>
          {error && <Banner tone="fail">{error}</Banner>}
          {way === 'recovery'
            ? <form onSubmit={(e) => { e.preventDefault(); verifySecond(); }}><Input mono autoFocus value={recovery} onChange={(e) => setRecovery(e.target.value)} placeholder="xxxxx-xxxxx" aria-label="Recovery code" autoComplete="off" spellCheck={false} className="h-11" /></form>
            : <CodeInput key={way} value={code} onChange={setCode} disabled={busy} onComplete={(c) => verifySecond(c)} />}
          <Checkbox checked={trust} onChange={setTrust} label="Trust this browser for 30 days" />
          <Button variant="primary" size="lg" loading={busy} disabled={way === 'recovery' ? recovery.replace(/[^0-9a-f]/gi, '').length !== 10 : code.length < 6} onClick={() => verifySecond()}>Verify and sign in</Button>
          <div className="flex flex-col items-start gap-2 border-t border-line pt-4 text-[13px]">
            {way !== 'app' && <button type="button" className="text-primary-hi hover:underline" onClick={() => { setWay('app'); setCode(''); setError(''); }}>Use the authenticator app</button>}
            {way === 'email' && (wait > 0
              ? <span className="text-fg-3">Didn&rsquo;t get it? Send another in <span className="font-mono text-fg-2">0:{String(wait).padStart(2, '0')}</span></span>
              : <button type="button" className="text-primary-hi hover:underline" onClick={emailInstead}>Send a new code</button>)}
            {way !== 'email' && ticketEmail && <button type="button" className="text-primary-hi hover:underline" onClick={emailInstead}>Email me a code instead</button>}
            {way !== 'recovery' && <button type="button" className="text-primary-hi hover:underline" onClick={() => { setWay('recovery'); setError(''); }}>Use a recovery code</button>}
            {canPasskey && <button type="button" className="text-primary-hi hover:underline" onClick={withPasskey}>Use a passkey instead</button>}
          </div>
          <p className="text-[12.5px] leading-relaxed text-fg-3">Lost your phone and your recovery codes? An admin can turn the app off for your account in Settings › Users &amp; roles.</p>
        </div>
      )}

      {stage === 'email' && (
        <form onSubmit={sendEmailCode} className="flex flex-col gap-5">
          <button type="button" onClick={back} className="inline-flex w-fit items-center gap-1.5 text-[13px] text-fg-2 hover:text-fg"><ArrowLeft className="size-3.5" />Use a different account</button>
          <div>
            <h1 className="text-[30px] font-semibold tracking-[-0.02em]">Add your email</h1>
            <p className="mt-1.5 text-[14px] leading-relaxed text-fg-2">This instance asks for a code from your email at every sign-in. Add the address the codes should go to; we send one now to check it.</p>
          </div>
          {error && <Banner tone="fail">{error}</Banner>}
          <Field label="Email"><Input type="email" autoFocus autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required /></Field>
          <Button type="submit" variant="primary" size="lg" loading={busy} disabled={!email.includes('@')}>Send the code</Button>
        </form>
      )}
    </AuthShell>
  );
}
