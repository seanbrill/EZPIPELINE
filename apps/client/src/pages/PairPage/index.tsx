/**
 * /pair?c=CODE (2.1.0, design f187 ②–④): the page a phone opens from the QR in Settings ›
 * Your phone. ① (trusting this computer's certificate) is the desktop app's page before it,
 * over plain HTTP (apps/desktop/electron/lan.mjs); a hosted instance starts here.
 *
 *   iPhone, in Safari     Add to Home Screen. An iPhone keeps a Home Screen app's sign-in apart
 *                         from Safari's, so the code is not used here: the app opens on this
 *                         same address (its manifest says so) and signs in there.
 *   the Home Screen app,  the code signs this phone in as the person who made it; then
 *   Android, elsewhere    Allow notifications (a phone asks only from a tap); then done.
 *
 * A phone already signed in goes straight to the app: the iPhone app opens here every time.
 */
import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Bell, Check, PlusSquare, Share, TriangleAlert } from 'lucide-react';
import { api, ApiError } from '../../lib/api';
import { useAuth } from '../../contexts/AuthContext';
import { LogoMark } from '../../components/brand/Logo';
import { Button } from '../../components/ui/Button';
import { cx } from '../../components/ui/cx';
import { deviceName, enableAlerts, osName, platform, pushBlocked, rememberPhone, standalone, thisPhoneId, type PairedPhone, type PhoneSettings } from '../../lib/phone';

type Stage = 'checking' | 'home' | 'signing' | 'alerts' | 'done' | 'bad';
interface InstallPrompt extends Event { prompt(): Promise<void> }

const granted = () => typeof Notification !== 'undefined' && Notification.permission === 'granted';
const onLan = () => /^\d+\.\d+\.\d+\.\d+$|\.local$/.test(window.location.hostname);

export default function PairPage() {
  const [params] = useSearchParams();
  const code = params.get('c') ?? '';
  const nav = useNavigate();
  const { login, token } = useAuth();
  const ios = platform() === 'ios';
  const app = standalone();
  const [stage, setStage] = useState<Stage>('checking');
  const [why, setWhy] = useState<string | null>(null);
  const [phone, setPhone] = useState<PairedPhone | null>(null);
  const [expires, setExpires] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [install, setInstall] = useState<InstallPrompt | null>(null);

  useEffect(() => {
    let live = true;
    // Signed in on this phone already (the iPhone app opens here each time): straight in.
    if (thisPhoneId() && token) { nav('/', { replace: true }); return; }
    void (async () => {
      const peek = await api<{ ok: boolean; expiresAt?: string }>(`/phone/code/${encodeURIComponent(code)}`).catch(() => ({ ok: false }) as { ok: boolean; expiresAt?: string });
      if (!live) return;
      if (!peek.ok) { setStage('bad'); return; }
      setExpires(peek.expiresAt ? Date.parse(peek.expiresAt) : null);
      if (ios && !app) { setStage('home'); return; }
      setStage('signing');
      try {
        const r = await api<{ token: string; username: string; isAdmin: boolean; phone: PairedPhone }>('/phone/redeem', { body: { code, name: deviceName(), platform: platform(), os: osName(), app } });
        if (!live) return;
        rememberPhone(r.phone.id);
        login(r.token, r.username, r.isAdmin);
        setPhone(r.phone);
        setStage('alerts');
      } catch (e) {
        if (!live) return;
        setWhy(e instanceof ApiError ? e.message : 'The computer did not answer. Check this phone is on the same Wi-Fi.');
        setStage('bad');
      }
    })();
    return () => { live = false; };
    // Once, for this code: signing in changes the token, and must not start it again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code]);

  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 15_000);
    const onPrompt = (e: Event) => { e.preventDefault(); setInstall(e as InstallPrompt); };
    window.addEventListener('beforeinstallprompt', onPrompt);
    return () => { window.clearInterval(t); window.removeEventListener('beforeinstallprompt', onPrompt); };
  }, []);

  const steps = [onLan() ? 'trust' : null, ios ? 'home' : null, 'alerts'].filter(Boolean) as string[];
  const at = stage === 'home' ? steps.indexOf('home') : steps.indexOf('alerts');
  const left = expires ? Math.max(0, Math.ceil((expires - now) / 60_000)) : null;
  const blocked = stage === 'alerts' ? pushBlocked() : null;

  const allow = async () => {
    if (!phone) return;
    setBusy(true); setNote(null);
    const s = await api<PhoneSettings>('/phone').catch(() => null);
    const r = s ? await enableAlerts(phone.id, s.vapidKey) : 'The computer did not answer.';
    setBusy(false);
    if (r === 'on') setStage('done');
    else setNote(r === 'denied' ? 'Notifications are off for EZPipeline on this phone. Turn them on in its Settings, then try again, or carry on without alerts.' : r);
  };
  const test = async () => {
    if (!phone) return;
    setBusy(true); setNote(null);
    try { await api(`/phone/${encodeURIComponent(phone.id)}/test`, { method: 'POST' }); setNote('Sent. It should be on this phone in a moment.'); } catch (e) { setNote(e instanceof Error ? e.message : String(e)); }
    setBusy(false);
  };

  return (
    <div className="flex min-h-dvh flex-col bg-bg px-5 pb-[max(20px,env(safe-area-inset-bottom))] pt-[max(20px,env(safe-area-inset-top))] text-fg">
      <div className="mx-auto flex w-full max-w-[440px] flex-1 flex-col gap-3">
        <header className="flex items-center gap-2.5 py-1">
          <LogoMark size={26} />
          <b className="text-[16px] font-semibold">{stage === 'done' || (stage === 'alerts' && app) ? 'EZPipeline' : `Sign in this ${deviceName()}`}</b>
          <span className="flex-1" />
          {at >= 0 && steps.length > 1 && stage !== 'done' && stage !== 'bad' && stage !== 'checking' && <span className="font-mono text-[11.5px] text-fg-3">{at + 1} of {steps.length}</span>}
        </header>

        {stage === 'checking' || stage === 'signing' ? (
          <p className="mt-16 text-center text-[14px] text-fg-3">{stage === 'checking' ? 'Checking the code…' : 'Signing in…'}</p>
        ) : stage === 'bad' ? (
          <Card icon={<TriangleAlert />} tone="warn" title="This code cannot sign in a phone now">
            <p className="text-[13.5px] leading-[1.5] text-fg-2">{why ?? 'It was used, or its 10 minutes ran out.'} On the computer, open Settings › Your phone and scan the new code there.</p>
          </Card>
        ) : stage === 'home' ? (
          <>
            {onLan() && <Pill><Check className="size-3.5" />Certificate trusted</Pill>}
            <Card icon={<PlusSquare />} title="Add EZPipeline to your Home Screen">
              <p className="text-[13.5px] leading-[1.5] text-fg-2">It opens like an app, and only an app on the Home Screen can get alerts on an iPhone.</p>
              <ol className="mt-2 flex list-decimal flex-col gap-2.5 pl-5 text-[13.5px] text-fg-2 marker:text-fg-3">
                <li>Tap <Key><Share className="size-3.5" /></Key> Share, below</li>
                <li><b className="font-semibold text-fg">Add to Home Screen</b>, then <b className="font-semibold text-fg">Add</b></li>
                <li>Open <b className="font-semibold text-fg">EZPipeline</b> from your Home Screen: it finishes signing in there</li>
              </ol>
            </Card>
            <span className="flex-1" />
            {left !== null && <p className="text-center text-[12px] text-fg-3">{left > 0 ? `This code works for ${left} more minute${left === 1 ? '' : 's'}.` : 'This code ran out: scan a new one.'}</p>}
          </>
        ) : stage === 'alerts' ? (
          <>
            <Pill><Check className="size-3.5" />Signed in as you · {phone?.name}</Pill>
            <Card icon={<Bell />} title="Allow notifications">
              <p className="text-[13.5px] leading-[1.5] text-fg-2">So what waits for you reaches you here. Approve works right from the alert.</p>
              {blocked ? <p className="mt-1 text-[13px] text-warn">{blocked}</p> : (
                <>
                  <span className="mt-2 font-mono text-[10.5px] uppercase tracking-[0.08em] text-fg-3">You will hear when</span>
                  <span className="flex flex-wrap gap-1.5">
                    {['A run waits for me', 'A run fails', 'EZPipeline has an update'].map((t) => (
                      <span key={t} className="inline-flex h-7 items-center gap-1.5 rounded-full border border-primary-line px-2.5 text-[12.5px]"><Check className="size-3 text-primary-hi" />{t}</span>
                    ))}
                  </span>
                  <span className="text-[12px] text-fg-3">Change them any time in Settings › Your phone.</span>
                </>
              )}
            </Card>
            {note && <p role="status" className="text-[13px] text-warn">{note}</p>}
            <span className="flex-1" />
            {install && <Button size="lg" onClick={() => { void install.prompt(); setInstall(null); }}>Install the app</Button>}
            {!blocked && <Button size="lg" variant="primary" icon={<Bell className="size-4" />} loading={busy} onClick={() => void allow()}>Allow notifications</Button>}
            <Button size="lg" variant="ghost" onClick={() => setStage('done')}>{blocked ? 'Continue' : 'Not now'}</Button>
          </>
        ) : (
          <>
            <div className="mt-14 flex flex-col items-center gap-3 px-2 text-center">
              <span className="grid size-16 place-items-center rounded-full border border-primary-line bg-primary-soft text-primary-hi shadow-[0_0_34px_rgba(16,185,129,.3)]"><Check className="size-8" strokeWidth={2.4} /></span>
              <b className="text-[22px] font-semibold">All set</b>
              <p className="text-[13.5px] leading-[1.5] text-fg-2">This {phone?.name ?? deviceName()} is signed in{phone?.push || granted() ? ' and gets alerts' : ''}. Remove it any time from Settings › Your phone, on the computer or here.</p>
            </div>
            {note && <p role="status" className="text-center text-[13px] text-fg-2">{note}</p>}
            <span className="flex-1" />
            {install && <Button size="lg" onClick={() => { void install.prompt(); setInstall(null); }}>Install the app</Button>}
            {granted() && <Button size="lg" loading={busy} onClick={() => void test()}>Send a test alert</Button>}
            <Button size="lg" variant="primary" onClick={() => nav('/', { replace: true })}>Open EZPipeline</Button>
          </>
        )}
      </div>
    </div>
  );
}

function Card({ icon, title, tone = 'ok', children }: { icon: React.ReactNode; title: string; tone?: 'ok' | 'warn'; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-1.5 rounded-[16px] border border-line bg-surface p-4">
      <span className={cx('mb-1 grid size-9 place-items-center rounded-[10px] border [&>svg]:size-[18px]', tone === 'ok' ? 'border-primary-line bg-primary-soft text-primary-hi' : 'border-warn-line bg-warn-soft text-warn')}>{icon}</span>
      <h1 className="text-[16px] font-semibold leading-[1.3]">{title}</h1>
      {children}
    </section>
  );
}
const Pill = ({ children }: { children: React.ReactNode }) => (
  <span className="inline-flex h-7 items-center gap-1.5 self-start rounded-full border border-primary-line bg-primary-soft px-3 text-[12.5px] text-primary-hi">{children}</span>
);
const Key = ({ children }: { children: React.ReactNode }) => (
  <span className="mx-0.5 inline-grid size-[22px] place-items-center rounded-[5px] border border-line-2 bg-surface-3 align-[-5px] text-fg">{children}</span>
);
