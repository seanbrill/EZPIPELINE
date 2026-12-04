/**
 * Settings › Your phone (2.1.0, design f186): sign a phone in by scanning a code, and choose
 * what each phone is alerted about.
 *
 *   1  On the desktop app only: let phones on this Wi-Fi reach it, over HTTPS with the
 *      instance's own certificate (apps/desktop/electron/lan.mjs). A hosted instance has its
 *      own address and needs no step 1.
 *   2  The code: a link that works once, for 10 minutes. A new one is made when it runs out,
 *      when a phone uses it, and when the address it points at changes.
 *   3  The phones signed in as you, each with its alerts, a test, and Remove.
 *
 * Opened on a paired phone itself, the code is left out: that phone is in the list, marked.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Bell, Cloud, RefreshCw, Smartphone, Wifi } from 'lucide-react';
import { api } from '../../lib/api';
import { ago } from '../../lib/format';
import { encodeQr, qrPath } from '../../lib/qr';
import { enableAlerts, type PairCode, type PairedPhone, type PhoneAlerts, type PhoneSettings } from '../../lib/phone';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import { useConfirm } from '../../contexts/ConfirmationContext';
import { PageHead } from '../../components/settings/kit';
import { Button } from '../../components/ui/Button';
import { Banner, Skeleton } from '../../components/ui/Feedback';
import { Switch } from '../../components/ui/Toggle';
import { cx } from '../../components/ui/cx';

const ALERTS: Array<[keyof PhoneAlerts, string]> = [
  ['waiting', 'A run waits for me'], ['failed', 'A run fails'], ['started', 'A run starts'], ['succeeded', 'A run succeeds'], ['update', 'EZPipeline has an update'],
];

export default function Phone() {
  const { isAdmin } = useAuth();
  const toast = useToast();
  const { confirm } = useConfirm();
  const [s, setS] = useState<PhoneSettings | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [code, setCode] = useState<PairCode | null>(null);
  const [codeErr, setCodeErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const known = useRef<Set<string> | null>(null);

  const apply = useCallback((r: PhoneSettings) => {
    setS(r);
    setErr(null);
    // A phone just used the code: say so, and make the next one.
    if (known.current) {
      const added = r.phones.find((p) => !known.current?.has(p.id));
      if (added) { toast.success(`${added.name} is signed in`); setCode(null); }
    }
    known.current = new Set(r.phones.map((p) => p.id));
  }, [toast]);
  const load = useCallback(() => api<PhoneSettings>('/phone').then(apply, (e: Error) => setErr(e.message)), [apply]);

  useEffect(() => {
    const get = () => { if (document.visibilityState === 'visible') void api<PhoneSettings>('/phone').then(apply, (e: Error) => setErr(e.message)); };
    get();
    const t = window.setInterval(get, 4000);
    return () => window.clearInterval(t);
  }, [apply]);

  const onPhone = !!s?.thisPhone;
  const lan = s?.lan ?? null;
  // The link changes with where phones reach this: a new code then.
  const target = s && !onPhone ? `${lan ? `${lan.wanted}:${lan.on}:${lan.port}:${lan.addresses[0] ?? ''}` : 'hosted'}` : null;
  useEffect(() => {
    if (!target || code) return;
    let live = true;
    api<PairCode>('/phone/pair', { method: 'POST' })
      .then((c) => { if (live) { setCode(c); setCodeErr(null); } })
      .catch((e) => { if (live) setCodeErr((e as Error).message); });
    return () => { live = false; };
  }, [target, code]);
  // Run out on time, even with the page left open.
  useEffect(() => {
    if (!code) return;
    const t = window.setTimeout(() => setCode(null), Math.max(1000, Date.parse(code.expiresAt) - Date.now()));
    return () => window.clearTimeout(t);
  }, [code]);
  const [lastTarget, setLastTarget] = useState(target);
  if (target !== lastTarget) { setLastTarget(target); setCode(null); }

  const url = code?.url ?? null;
  const qr = useMemo(() => (url ? qrPath(encodeQr(url)) : null), [url]);

  const setLan = async (on: boolean) => {
    setBusy('lan');
    try { await api('/phone/lan', { method: 'PUT', body: { on } }); await load(); } catch (e) { toast.error((e as Error).message); }
    setBusy(null);
  };
  const setAlerts = async (p: PairedPhone, alerts: PhoneAlerts) => {
    setS((cur) => cur && { ...cur, phones: cur.phones.map((x) => (x.id === p.id ? { ...x, alerts } : x)) });
    try { await api(`/phone/${encodeURIComponent(p.id)}`, { method: 'PUT', body: { alerts } }); } catch (e) { toast.error((e as Error).message); void load(); }
  };
  const test = async (p: PairedPhone) => {
    setBusy(`test:${p.id}`);
    try { await api(`/phone/${encodeURIComponent(p.id)}/test`, { method: 'POST' }); toast.success(`Sent to ${p.name}. It should be there in a moment.`); } catch (e) { toast.error((e as Error).message); }
    setBusy(null);
  };
  const remove = async (p: PairedPhone) => {
    const self = p.id === s?.thisPhone;
    if (!(await confirm({ title: `Remove ${p.name}?`, message: self ? 'This phone is signed out at once and gets no more alerts. Scan a new code to sign it in again.' : 'It is signed out at once and gets no more alerts.', confirmText: 'Remove', isDangerous: true }))) return;
    try {
      await api(`/phone/${encodeURIComponent(p.id)}`, { method: 'DELETE' });
      if (self) return;   // the next call signs this phone out
      toast.success(`${p.name} is removed`);
      void load();
    } catch (e) { toast.error((e as Error).message); }
  };
  const allowHere = async (p: PairedPhone) => {
    if (!s) return;
    setBusy('allow');
    const r = await enableAlerts(p.id, s.vapidKey);
    setBusy(null);
    if (r === 'on') { toast.success('Alerts are on for this phone'); void load(); }
    else toast.error(r === 'denied' ? 'Notifications are off for EZPipeline on this phone. Turn them on in its Settings.' : r);
  };

  const head = <PageHead title="Your phone" lede="See runs, approve, and get alerts on your phone. It signs in as you." />;
  if (err && !s) return <>{head}<Banner tone="fail">{err}</Banner></>;
  if (!s) return <>{head}<Skeleton className="h-28 w-full" /><Skeleton className="mt-3 h-56 w-full" /></>;

  let n = 0;
  const listening = lan?.on && lan.port ? [...lan.names, ...lan.addresses].slice(0, 2).map((h) => `https://${h}:${lan.port}`) : [];

  return (
    <>
      {head}
      <div className="flex max-w-[760px] flex-col gap-3">
        {lan && !onPhone && (
          <Step n={++n} title="Let phones on your Wi-Fi reach EZPipeline" action={
            <Switch checked={lan.wanted} disabled={!isAdmin || busy === 'lan' || (!lan.authRequired && !lan.wanted)} onChange={(on) => void setLan(on)} />
          }>
            {!lan.authRequired ? (
              <p className="text-[13px] text-fg-3">Sign-in is turned off on this instance, so it answers nothing but this computer. Turn sign-in on to let phones in.</p>
            ) : lan.wanted && lan.on ? (
              <>
                <p className="text-[13.5px] leading-[1.6] text-fg-2">
                  Listening at {listening.map((u, i) => <span key={u}>{i > 0 && ' and '}<code className="rounded-[5px] border border-line bg-surface-2 px-1.5 py-px font-mono text-[12px] text-fg">{u}</code></span>)}, with EZPipeline&rsquo;s own certificate.
                </p>
                <p className="text-[12.5px] text-fg-3">Anyone on this network reaches the sign-in page and nothing more. Off: it answers this computer only.</p>
                {lan.fingerprint && <p className="text-[12.5px] text-fg-3">A phone shows this certificate as <code className="font-mono text-fg-2">{short(lan.fingerprint)}</code>.</p>}
              </>
            ) : lan.wanted ? (
              <p className={cx('text-[13.5px]', lan.error ? 'text-warn' : 'text-fg-3')}>{lan.error ?? 'Starting to answer phones on this Wi-Fi…'}</p>
            ) : (
              <p className="text-[13.5px] leading-[1.6] text-fg-3">{isAdmin ? 'Off: EZPipeline answers this computer only. On, it also answers phones on this network, over HTTPS with a certificate of its own.' : 'Off. An admin of this computer turns it on.'}</p>
            )}
          </Step>
        )}

        {!onPhone && (
          <Step n={++n} title="Scan with your phone’s camera">
            <div className="flex flex-col gap-5 sm:flex-row sm:items-center">
              <div className={cx('grid size-[176px] shrink-0 place-items-center rounded-[14px]', qr ? 'bg-white' : 'border border-dashed border-line-2 bg-surface-2')}>
                {qr ? (
                  <svg viewBox={`0 0 ${qr.size} ${qr.size}`} className="size-[176px]" shapeRendering="crispEdges" role="img" aria-label="A code to scan with your phone's camera">
                    <path d={qr.d} fill="#000" />
                  </svg>
                ) : <span className="px-4 text-center text-[12.5px] text-fg-3">{code || codeErr ? 'No code yet' : 'Making a code…'}</span>}
              </div>
              {code?.url ? (
                <ol className="flex list-decimal flex-col gap-2.5 pl-5 text-[13.5px] leading-[1.5] text-fg-2 marker:text-fg-3">
                  {code.via === 'wifi' && <li><b className="font-semibold text-fg">Trust EZPipeline&rsquo;s certificate.</b> The first phone only, about four taps; the page shows how.</li>}
                  <li><b className="font-semibold text-fg">Add it to your Home Screen.</b> It opens like an app. On an iPhone, alerts need it.</li>
                  <li><b className="font-semibold text-fg">Allow notifications.</b> Then pick what to hear about, below.</li>
                </ol>
              ) : (
                <p className="text-[13.5px] leading-[1.6] text-fg-3">{code?.why ?? codeErr ?? ''}</p>
              )}
            </div>
            {code?.url && (
              <p className="mt-1 text-[12.5px] text-fg-3">
                Works once, for {code.minutes} minutes.{' '}
                <button type="button" className="inline-flex items-center gap-1 text-primary-hi hover:underline" onClick={() => setCode(null)}><RefreshCw className="size-3" />New code</button>
                {code.via === 'address' && !code.secure && <span className="block text-warn">This address is not HTTPS: the phone can sign in, but it cannot get alerts.</span>}
              </p>
            )}
          </Step>
        )}

        <Step n={++n} title={onPhone ? 'Phones signed in as you' : 'Paired phones'}>
          {!s.phones.length ? (
            <p className="text-[13.5px] text-fg-3">None yet. Scan the code above with a phone to sign it in.</p>
          ) : <div className="flex flex-col gap-4">{s.phones.map((p) => {
            const self = p.id === s.thisPhone;
            return (
              <div key={p.id} className="flex flex-col gap-3 border-t border-line pt-4 first:border-t-0 first:pt-0">
                <div className="flex flex-wrap items-center gap-3 rounded-[12px] border border-line bg-surface-2 px-3 py-2.5">
                  <span className="grid size-9 shrink-0 place-items-center rounded-[9px] border border-line-2 text-fg-2"><Smartphone className="size-[18px]" /></span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 text-[14px] font-medium">{p.name}{self && <span className="rounded-full border border-primary-line bg-primary-soft px-2 py-px text-[11px] font-normal text-primary-hi">This phone</span>}</div>
                    <div className="truncate text-[12.5px] text-fg-3">
                      {p.app ? 'Home Screen app' : 'In the browser'}{p.os ? `, ${p.os}` : ''} · paired {ago(p.createdAt)}{p.lastSeen ? ` · seen ${ago(p.lastSeen)}` : ''} · <span className={p.push ? 'text-primary-hi' : undefined}>alerts {p.push ? 'on' : 'off'}</span>
                    </div>
                  </div>
                  {self && !p.push && <Button size="sm" variant="primary" icon={<Bell className="size-3.5" />} loading={busy === 'allow'} onClick={() => void allowHere(p)}>Allow alerts</Button>}
                  {p.push && <Button size="sm" variant="ghost" loading={busy === `test:${p.id}`} onClick={() => void test(p)}>Send a test</Button>}
                  <Button size="sm" variant="ghost" onClick={() => void remove(p)}>Remove</Button>
                </div>
                <div className="flex flex-col gap-2">
                  <span className="font-mono text-[10.5px] uppercase tracking-[0.08em] text-fg-3">Alert this phone when</span>
                  <div className="flex flex-wrap gap-1.5">
                    {ALERTS.filter(([k]) => k !== 'update' || isAdmin).map(([k, label]) => (
                      <Chip key={k} on={p.alerts[k]} onChange={(on) => void setAlerts(p, { ...p.alerts, [k]: on })}>{label}</Chip>
                    ))}
                  </div>
                  {!p.push && !self && <span className="text-[12px] text-fg-3">It gets these once notifications are allowed on it: open EZPipeline there, Settings › Your phone.</span>}
                </div>
              </div>
            );
          })}</div>}
        </Step>

        {lan && !onPhone && (
          <p className="flex items-center gap-2.5 rounded-[12px] border border-dashed border-line-2 px-4 py-3 text-[12.5px] text-fg-3">
            <Cloud className="size-4 shrink-0" />On a hosted EZPipeline with its own HTTPS address there is no step 1 and no certificate: scan, and you are in.
          </p>
        )}
        {!lan && !onPhone && !code?.url && s.address === null && (
          <p className="flex items-center gap-2.5 text-[12.5px] text-fg-3"><Wifi className="size-4 shrink-0" />On the desktop app, phones on your Wi-Fi reach it directly.</p>
        )}
      </div>
    </>
  );
}

/** A SHA-256 fingerprint as a phone's trust page shows it: the first and last three bytes. */
const short = (fp: string) => { const b = fp.split(':'); return b.length > 6 ? `${b.slice(0, 3).join(':')} … ${b.slice(-3).join(':')}` : fp; };

function Step({ n, title, action, children }: { n: number; title: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="flex gap-3.5 rounded-[14px] border border-line bg-surface p-4 sm:p-5">
      <span className="mt-px grid size-6 shrink-0 place-items-center rounded-full border border-primary-line font-mono text-[11.5px] text-primary-hi">{n}</span>
      <div className="flex min-w-0 flex-1 flex-col gap-2.5">
        <div className="flex items-center gap-3"><h2 className="flex-1 text-[15px] font-semibold">{title}</h2>{action}</div>
        {children}
      </div>
    </section>
  );
}

function Chip({ on, onChange, children }: { on: boolean; onChange: (on: boolean) => void; children: React.ReactNode }) {
  return (
    <button type="button" role="checkbox" aria-checked={on} onClick={() => onChange(!on)}
      className={cx('inline-flex h-8 items-center gap-2 rounded-full border px-3 text-[13px] transition-colors', on ? 'border-primary-line text-fg' : 'border-line-2 text-fg-2 hover:border-line-3')}>
      <span className={cx('grid size-4 place-items-center rounded-[4px] border', on ? 'border-primary bg-primary text-white' : 'border-line-3')}>
        {on && <svg viewBox="0 0 12 12" className="size-3" fill="none" stroke="currentColor" strokeWidth="2"><path d="M2.5 6.2 5 8.5l4.5-5" /></svg>}
      </span>
      {children}
    </button>
  );
}

