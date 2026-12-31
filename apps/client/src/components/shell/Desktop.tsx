/**
 * What the page draws only inside the desktop app (apps/desktop; design sheet f151, f153).
 *
 *   DesktopTitleBar       on a Mac the app hides its title bar; this is it: the instance
 *                         name, and the connections tag (Connections.tsx; before 2.1.0 a
 *                         pill saying where the app is connected)
 *   DesktopUpdateCard     at the foot of the sidebar (f182): an update is out, with its
 *                         notes and What's new; downloading; ready to restart; failed;
 *                         and once, after the restart, that it worked
 *   DesktopStateReporter  connected to a server elsewhere, the page tells the tray what
 *                         is running (on this computer the app asks the server itself)
 *   VersionPill           the version by the logo, in the app and in a browser, with a dot
 *                         when a newer one is out (f199)
 */
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import appVersion from 'virtual:app-version';
import { api } from '../../lib/api';
import { useAuth } from '../../contexts/AuthContext';
import { Check, Download, ExternalLink, RotateCw, ShieldCheck, Sparkles, X } from 'lucide-react';
import { desktop, desktopMac, type DesktopInfo, type TrayRun, type UpdateState } from '../../lib/desktop';
import { useInstance } from '../../lib/instance';
import { useLive } from '../../contexts/LiveContext';
import type { BuildHistoryEntry } from '../../types/build';
import { Button, IconButton } from '../ui/Button';
import { Modal } from '../ui/Modal';
import { cx } from '../ui/cx';
import { StepIcon } from '../run/status';
import { headlines, parseNotes, shownSections } from '../../lib/releaseNotes';
import { ConnectionsTag } from './Connections';
import { hasConnections } from '../../lib/connections';

function useDesktopInfo() {
  const [info, setInfo] = useState<DesktopInfo | null>(null);
  useEffect(() => {
    let live = true;
    desktop?.info().then((i) => { if (live) setInfo(i); }).catch(() => {});
    return () => { live = false; };
  }, []);
  return info;
}

export function DesktopTitleBar() {
  const inst = useInstance();
  const info = useDesktopInfo();
  if (!desktopMac) return null;
  return (
    <div className="fixed inset-x-0 top-0 z-[45] flex h-[38px] select-none items-center border-b border-line bg-bg-2 text-[12.5px] [-webkit-app-region:drag]">
      <span className="pointer-events-none absolute inset-x-0 truncate px-40 text-center font-medium text-fg-2">EZPipeline{inst?.name && inst.name !== 'EZPipeline' ? ` — ${inst.name}` : ''}</span>
      {hasConnections ? (
        <span className="relative ml-auto mr-3"><ConnectionsTag bar fallback={info?.where} /></span>
      ) : info?.where && (
        <span className="relative ml-auto mr-3 inline-flex h-[22px] items-center gap-1.5 rounded-[6px] border border-line-2 px-2 font-mono text-[11.5px] text-fg-2" title={info.server ?? undefined}>
          <span className="size-1.5 rounded-full bg-primary" />{info.where}{info.runtime === 'container' ? ' · container' : ''}
        </span>
      )}
    </div>
  );
}

const mb = (n = 0) => `${n >= 100 * 1024 * 1024 ? Math.round(n / 1024 / 1024) : Math.max(0.1, n / 1024 / 1024).toFixed(1).replace(/\.0$/, '')} MB`;
const about = (secs: number) => (secs < 60 ? `about ${Math.max(1, Math.round(secs))} s` : `about ${Math.round(secs / 60)} min`);

/** The updater's state, with about how long the download has left (worked out as it arrives). */
function useUpdateState() {
  const [s, setS] = useState<(UpdateState & { eta?: number | null }) | null>(null);
  useEffect(() => {
    if (!desktop) return;
    let live = true;
    const take = (v: UpdateState) => {
      if (!live) return;
      const spent = v.startedAt ? (Date.now() - v.startedAt) / 1000 : 0;
      const eta = v.phase === 'downloading' && v.got && v.total && spent > 1 ? ((v.total - v.got) * spent) / v.got : null;
      setS({ ...v, eta });
    };
    desktop.update.state().then(take).catch(() => {});
    const off = desktop.update.onChange(take);
    return () => { live = false; off(); };
  }, []);
  return s;
}

/** The run a restart would stop: its name and where it is. */
function useGoingRun() {
  const { history } = useLive();
  const r = history.find((x) => x.status === 'running');
  if (!r) return null;
  const steps = r.steps ?? [];
  const at = steps.findIndex((x) => x.status === 'running');
  const done = steps.filter((x) => x.status === 'success').length;
  return { name: r.pipelineName, step: steps.length ? `${(at < 0 ? done : at) + 1} of ${steps.length}` : null };
}

/** Text from the notes: **bold** and `code`, nothing else. */
function NoteText({ text }: { text: string }) {
  return (
    <>{text.split(/(\*\*[^*]+\*\*|`[^`]+`)/).map((part, i) =>
      part.startsWith('**') && part.endsWith('**') ? <b key={i} className="font-semibold text-fg">{part.slice(2, -2)}</b>
        : part.startsWith('`') && part.endsWith('`') && part.length > 1 ? <code key={i} className="rounded-[4px] bg-surface-3 px-1 font-mono text-[0.92em]">{part.slice(1, -1)}</code>
          : part)}</>
  );
}

function Ring({ pct, size = 40 }: { pct: number | null; size?: number }) {
  const r = 18, c = 2 * Math.PI * r;
  return (
    <svg viewBox="0 0 44 44" width={size} height={size} className={cx('shrink-0 -rotate-90', pct === null && 'animate-spin')} aria-hidden="true">
      <circle cx="22" cy="22" r={r} fill="none" strokeWidth="4" className="stroke-surface-3" />
      <circle cx="22" cy="22" r={r} fill="none" strokeWidth="4" strokeLinecap="round" className="stroke-primary-hi transition-[stroke-dashoffset] duration-300"
        strokeDasharray={c} strokeDashoffset={c * (1 - (pct ?? 25) / 100)} />
    </svg>
  );
}

const NEW_BADGE = 'inline-flex h-[22px] items-center gap-1.5 rounded-full border border-primary-line bg-primary-soft px-2.5 text-[11.5px] font-semibold text-primary-hi';
const GLOW = '[background:radial-gradient(120%_80%_at_100%_0%,rgba(167,139,250,.16),transparent_60%),radial-gradient(120%_90%_at_0%_0%,rgba(16,185,129,.18),transparent_55%),var(--surface)] shadow-[0_0_0_1px_rgba(52,211,153,.35),0_14px_34px_rgba(16,185,129,.12)]';
const OK_TILE = 'grid shrink-0 place-items-center rounded-[11px] bg-primary-soft text-primary-hi shadow-[0_0_0_1px_var(--primary-line),0_0_20px_rgba(16,185,129,.25)]';

/** Update: one press downloads, checks and restarts once no run is going. An app before 2.1.0 only downloads. */
const install = () => void (desktop?.update.install ? desktop.update.install() : desktop?.update.download());

/**
 * At the foot of the sidebar (design f182): what the new version has, with Update and
 * What's new; then a ring while it downloads; ready, naming a run a restart would stop;
 * and once, after the restart, that it worked.
 */
export function DesktopUpdateCard({ rail, running }: { rail: boolean; running: number }) {
  const s = useUpdateState();
  const going = useGoingRun();
  const [reading, setReading] = useState(false);
  if (!desktop || !s || !['available', 'downloading', 'ready', 'failed', 'manual', 'updated'].includes(s.phase)) return null;
  const u = desktop.update;
  const notes = parseNotes(s.notes);
  const lines = headlines(notes);
  const pct = s.total ? Math.min(100, Math.round(((s.got ?? 0) * 100) / s.total)) : null;
  const whatsNew = <WhatsNewModal open={reading} onClose={() => setReading(false)} s={s} running={running} />;

  if (rail) {
    const label = s.phase === 'ready' ? `Restart to update to ${s.version}` : s.phase === 'downloading' ? `Downloading ${s.version}${pct !== null ? `, ${pct}%` : ''}`
      : s.phase === 'updated' ? `Updated to ${s.version}` : s.phase === 'failed' ? 'The update did not finish' : `Update to ${s.version}`;
    return (
      <>
        <IconButton label={label} className="relative mx-auto mb-1 !size-10 rounded-[10px] border border-line-2 bg-surface text-primary-hi"
          onClick={() => (s.phase === 'ready' ? void u.restart(running > 0) : setReading(true))}>
          {s.phase === 'downloading' ? <Ring pct={pct} size={26} /> : s.phase === 'updated' ? <Check className="size-4" /> : s.phase === 'ready' ? <RotateCw className="size-4" /> : <Download className="size-4" />}
          {s.phase !== 'downloading' && <span className={cx('absolute right-[7px] top-[7px] size-2 rounded-full shadow-[0_0_0_2px_var(--surface)]', s.phase === 'failed' ? 'bg-fail' : 'bg-primary-hi')} />}
        </IconButton>
        {whatsNew}
      </>
    );
  }

  const shell = 'mx-3 mb-2 rounded-[14px] text-[13px]';
  const close = (
    <IconButton size="sm" label={s.phase === 'available' || s.phase === 'manual' ? 'Hide until the next version' : 'Dismiss'} className="-mr-1.5 -mt-1 !size-6 text-fg-3" onClick={() => void u.dismiss()}>
      <X className="size-3.5" />
    </IconButton>
  );

  if (s.phase === 'available' || s.phase === 'manual') {
    return (
      <div className={cx(shell, GLOW, 'flex flex-col gap-1.5 p-3.5')} role="status" aria-live="polite">
        <div className="flex items-center"><span className={NEW_BADGE}><Sparkles className="size-3" />New version</span><span className="flex-1" />{close}</div>
        <b className="mt-1 text-[15.5px] font-semibold">EZPipeline <span className="font-mono">{s.version}</span></b>
        <span className="-mt-1 font-mono text-[11.5px] text-fg-3">you have {s.current}</span>
        {lines.length > 0 && (
          <ul className="my-1 flex flex-col gap-1.5">
            {lines.map((l) => (
              <li key={l} className="relative line-clamp-2 pl-4 text-[12.5px] leading-[1.4] text-fg-2 before:absolute before:left-0.5 before:top-[6px] before:size-1.5 before:rounded-full before:bg-primary-hi before:shadow-[0_0_8px_var(--primary)]">{l}</li>
            ))}
          </ul>
        )}
        {s.phase === 'manual' && <p className="text-[12px] leading-snug text-fg-3">{s.message}</p>}
        <div className="mt-1 flex flex-wrap gap-1.5">
          {s.phase === 'available'
            ? <Button size="sm" variant="primary" className="flex-1" icon={<Download className="size-3.5" />} onClick={install}>Update</Button>
            : s.page && <Button size="sm" variant="primary" className="flex-1" icon={<ExternalLink className="size-3.5" />} onClick={() => void desktop!.openExternal(s.page!)}>Downloads page</Button>}
          {notes && <Button size="sm" variant="ghost" onClick={() => setReading(true)}>What&rsquo;s new</Button>}
        </div>
        {whatsNew}
      </div>
    );
  }

  if (s.phase === 'downloading') {
    return (
      <div className={cx(shell, 'flex flex-col gap-2 border border-line bg-surface p-3 shadow-e1')} role="status" aria-live="polite">
        <div className="flex items-center gap-3">
          <Ring pct={pct} size={36} />
          <div className="min-w-0 flex-1">
            <b className="block truncate font-semibold">Downloading {s.version}</b>
            <span className="block truncate font-mono text-[11.5px] text-fg-3">{s.total ? `${mb(s.got).replace(' MB', '')} of ${mb(s.total)}` : 'Starting…'}</span>
            {s.eta != null && s.eta > 0.5 && <span className="block truncate font-mono text-[11.5px] text-fg-3">{about(s.eta)} left</span>}
          </div>
        </div>
        <div className="flex items-end gap-2">
          <span className="min-w-0 flex-1 text-[11.5px] leading-snug text-fg-3">Checked against the release&rsquo;s SHA-256 before it is used.</span>
          <Button size="sm" variant="ghost" className="-mb-1 -mr-1.5" onClick={() => void u.cancel()}>Cancel</Button>
        </div>
      </div>
    );
  }

  if (s.phase === 'ready') {
    return (
      <div className={cx(shell, 'flex flex-col gap-2 border border-primary-line bg-surface p-3 shadow-e1')} role="status" aria-live="polite">
        <div className="flex gap-2.5">
          <span className={cx(OK_TILE, 'size-8')}><ShieldCheck className="size-4" /></span>
          <div className="min-w-0">
            <b className="font-semibold">{s.version} is ready</b>
            <div className="text-[12px] leading-snug text-fg-3">The checksum matches. Restarting takes a few seconds; your data stays.</div>
          </div>
        </div>
        {running > 0 && (
          <div className="flex items-start gap-2 text-[12px] leading-snug text-warn">
            <StepIcon state="running" size={14} className="mt-px" />
            <span className="min-w-0">{going ? <>{going.name}{going.step ? ` is at step ${going.step}` : ' is running'}</> : running === 1 ? '1 run is going' : `${running} runs are going`}{running > 1 && going ? ` (and ${running - 1} more)` : ''}.</span>
          </div>
        )}
        {running > 0 ? (
          <div className="flex flex-wrap items-center gap-1.5">
            {s.waiting ? <span className="flex-1 text-[12px] text-fg-2">Restarts when {running === 1 ? 'it finishes' : 'they finish'}.</span>
              : <Button size="sm" variant="primary" icon={<RotateCw className="size-3.5" />} onClick={() => void u.restart(true)}>Restart when {running === 1 ? 'it finishes' : 'they finish'}</Button>}
            <Button size="sm" variant="ghost" onClick={() => void u.restart(false)}>Restart now</Button>
          </div>
        ) : <Button size="sm" variant="primary" icon={<RotateCw className="size-3.5" />} className="self-start" onClick={() => void u.restart(false)}>Restart to update</Button>}
      </div>
    );
  }

  if (s.phase === 'updated') {
    return (
      <div className={cx(shell, 'flex items-center gap-2.5 border border-line-2 bg-surface-2 py-2.5 pl-3 pr-2 shadow-e2')} role="status" aria-live="polite">
        <span className={cx(OK_TILE, 'size-[30px] rounded-[9px]')}><Check className="size-3.5" /></span>
        <div className="min-w-0 flex-1">
          <b className="block truncate font-semibold">Updated to {s.version}</b>
          <span className="block text-[12px] leading-snug text-fg-3">Everything is as you left it.</span>
          {notes && <button type="button" className="mt-0.5 text-[12px] font-medium text-primary-hi hover:underline" onClick={() => setReading(true)}>What&rsquo;s new</button>}
        </div>
        <span className="self-start">{close}</span>
        {whatsNew}
      </div>
    );
  }

  // failed
  return (
    <div className={cx(shell, 'flex flex-col gap-2 border border-fail-line bg-surface p-3')} role="status" aria-live="polite">
      <div className="flex gap-2.5">
        <span className="grid size-8 shrink-0 place-items-center rounded-[11px] bg-fail-soft text-fail"><X className="size-4" /></span>
        <div className="min-w-0 flex-1">
          <b className="font-semibold">{s.mismatch ? 'The download did not match' : 'The update did not finish'}</b>
          <div className="text-[12px] leading-snug text-fg-3">{s.message}</div>
        </div>
        {close}
      </div>
      <div className="flex flex-wrap gap-1.5">
        {s.version && <Button size="sm" onClick={install}>Try again</Button>}
        {s.page && <Button size="sm" variant="ghost" onClick={() => void desktop!.openExternal(s.page!)}>Downloads page</Button>}
      </div>
    </div>
  );
}

/** While there is a version to take: out, downloading, ready to restart, or failed on the way. */
const NEWER = ['available', 'manual', 'downloading', 'ready', 'failed'];

/**
 * A newer version than this server's (f199). In the app, when it runs this server, its own
 * updater; anywhere else (a browser, or the app connected to a server elsewhere), what the
 * desktop app running that server told it (admins only, GET /phone/update). A server no app
 * runs has no updater to ask: null. So is an offer the card was told to hide.
 *   here: the app's own updater, so What's new and Update are in this window.
 */
export function useNewVersion(): { s: UpdateState; version: string; failed: boolean; here: boolean } | null {
  const { isAdmin } = useAuth();
  const info = useDesktopInfo();
  const here = !!desktop && info?.mode === 'local';
  const known = !desktop || !!info;
  // The state is kept with the situation it was read in, so a change of situation shows nothing until the new read.
  const key = `${here}|${known}|${isAdmin}`;
  const [read, setRead] = useState<{ key: string; s: UpdateState | null }>({ key, s: null });
  const s = read.key === key ? read.s : null;
  useEffect(() => {
    let live = true;
    const setS = (v: UpdateState | null) => setRead({ key, s: v });
    if (!known) return;
    if (here) {
      desktop!.update.state().then((v) => { if (live) setS(v); }).catch(() => {});
      const off = desktop!.update.onChange((v) => { if (live) setS(v); });
      return () => { live = false; off(); };
    }
    if (!isAdmin) return;
    const get = () => {
      if (document.visibilityState !== 'visible') return;
      api<{ desktop: boolean; update: UpdateState | null }>('/phone/update').then((r) => { if (live) setS(r.desktop ? r.update : null); }, () => {});
    };
    get();
    const t = window.setInterval(get, 10 * 60_000);
    document.addEventListener('visibilitychange', get);
    return () => { live = false; window.clearInterval(t); document.removeEventListener('visibilitychange', get); };
  }, [here, known, isAdmin, key]);
  return s?.version && NEWER.includes(s.phase) ? { s, version: s.version, failed: s.phase === 'failed', here } : null;
}

/**
 * The version by the logo (f199). When a newer one is out it gets a dot (red if the update
 * failed on the way) and says which in its title; a click opens What's new when this window's
 * app runs the server, and System health otherwise.
 */
export function VersionPill({ running }: { running: number }) {
  const n = useNewVersion();
  const nav = useNavigate();
  const [reading, setReading] = useState(false);
  const pill = 'relative ml-auto rounded-full border px-2 py-0.5 font-mono text-[10.5px]';
  if (!n) return <span className={cx(pill, 'border-chrome-line text-fg-3')} title={`${appVersion.version} · ${appVersion.branch}@${appVersion.commit}`}>{appVersion.version}</span>;
  const said = n.failed ? `${n.version} did not finish updating · you have ${n.s.current}` : `${n.version} is out · you have ${n.s.current}`;
  return (
    <>
      <button type="button" className={cx(pill, 'border-primary-line text-fg-2 hover:text-fg')} title={said} aria-label={`${said}. ${n.here ? 'What’s new' : 'System health'}`}
        onClick={() => (n.here ? setReading(true) : nav('/settings/health'))}>
        {appVersion.version}
        <span className={cx('absolute -right-[3px] -top-[3px] size-2 rounded-full', n.failed ? 'bg-fail shadow-[0_0_0_2px_var(--chrome)]' : 'bg-primary-hi shadow-[0_0_0_2px_var(--chrome),0_0_8px_var(--primary)]')} />
      </button>
      {n.here && <WhatsNewModal open={reading} onClose={() => setReading(false)} s={n.s} running={running} />}
    </>
  );
}

/** What's new (design f182): New, Better and Fixed, from the release's NOTES.md. */
function WhatsNewModal({ open, onClose, s, running }: { open: boolean; onClose: () => void; s: UpdateState; running: number }) {
  const notes = parseNotes(s.notes);
  const sections = shownSections(notes);
  const version = s.version ?? notes?.version ?? s.current;
  const date = notes?.date ? new Date(`${notes.date}T12:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' }) : null;
  const had = s.phase === 'updated' ? (s.from ? `you had ${s.from}` : null) : `you have ${s.current}`;
  const u = desktop?.update;
  const act = s.phase === 'available' || s.phase === 'failed'
    ? <Button variant="primary" icon={<Download className="size-4" />} onClick={() => { install(); onClose(); }}>Update and restart</Button>
    : s.phase === 'ready' ? <Button variant="primary" icon={<RotateCw className="size-4" />} onClick={() => { void u?.restart(running > 0); onClose(); }}>{running > 0 ? 'Restart when runs finish' : 'Restart to update'}</Button>
      : s.phase === 'manual' && s.page ? <Button variant="primary" icon={<ExternalLink className="size-4" />} onClick={() => void desktop?.openExternal(s.page!)}>Downloads page</Button>
        : null;
  return (
    <Modal open={open} onClose={onClose} size="md"
      headerClassName="relative border-b border-line pb-5 pt-6 [background:radial-gradient(90%_120%_at_0%_0%,rgba(16,185,129,.28),transparent_60%),radial-gradient(80%_120%_at_100%_0%,rgba(167,139,250,.22),transparent_60%),var(--surface-2)]"
      title={(
        <span className="flex flex-col items-start gap-2">
          <span className={NEW_BADGE}><Sparkles className="size-3" />What&rsquo;s new</span>
          <span className="font-mono text-[44px] font-semibold leading-[1.1] tracking-[-0.02em]">{version}</span>
        </span>
      )}
      description={[date, had].filter(Boolean).join(' · ') || undefined}
      footerStart={<span>From the release&rsquo;s notes</span>}
      footer={(
        <>
          <Button variant="ghost" data-cancel onClick={onClose}>{act ? 'Later' : 'Close'}</Button>
          {act}
        </>
      )}
    >
      {notes?.summary && !sections.some((x) => x.title) && <p className="mb-3 text-[14px] text-fg">{notes.summary}</p>}
      {sections.length ? (
        <div className="flex flex-col gap-4">
          {sections.map((sec, i) => (
            <section key={`${sec.title}-${i}`}>
              {sec.title && <h3 className="font-mono text-[10.5px] font-medium uppercase tracking-[.08em] text-fg-3">{sec.title}</h3>}
              <ul className="mt-2 flex flex-col gap-2">
                {sec.items.map((it, j) => (
                  <li key={j} className="relative pl-3.5 text-[13.5px] leading-[1.5] text-fg-2 before:absolute before:left-0 before:top-2 before:size-[5px] before:rounded-full before:bg-line-3">
                    {it.lead && <b className="font-semibold text-fg">{it.lead} </b>}<NoteText text={it.text} />
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      ) : <p className="text-[13.5px] text-fg-3">This release has no notes.</p>}
    </Modal>
  );
}

const DAY = 24 * 60 * 60 * 1000;
function tray(r: BuildHistoryEntry): TrayRun {
  const steps = r.steps ?? [];
  const done = steps.filter((s) => s.status === 'success').length;
  const at = steps.find((s) => s.status === 'running' || s.status === 'failed' || s.status === 'error') ?? steps.find((s) => s.status === 'pending');
  return { id: r.id, pipeline: r.pipelineName, number: r.buildNumber, step: at?.name ?? null, percent: steps.length ? Math.round((done * 100) / steps.length) : 0, endedAt: r.endTime ?? null };
}

/** Connected elsewhere: tell the tray what runs, waits and failed, whenever it changes. */
export function DesktopStateReporter() {
  const info = useDesktopInfo();
  const inst = useInstance();
  const { history } = useLive();
  useEffect(() => {
    if (info?.mode !== 'remote') return;
    const now = Date.now();
    desktop?.reportState({
      instance: inst?.name,
      running: history.filter((r) => r.status === 'running').map(tray),
      waiting: history.filter((r) => r.status === 'paused').map(tray),
      failed: history.filter((r) => (r.status === 'failed' || r.status === 'error') && r.endTime && now - Date.parse(r.endTime) < DAY).slice(0, 5).map(tray),
    });
  }, [info?.mode, history, inst?.name]);
  return null;
}
