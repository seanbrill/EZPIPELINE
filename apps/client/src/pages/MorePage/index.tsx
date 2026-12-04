/**
 * "More" on a phone (design sheet f130): everything the tab bar has no room
 * for. On a wider screen the sidebar holds all of it, so this redirects.
 */
import { useEffect, useState } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { Book, ChevronRight, Download, LogOut, Settings, Shield, Sparkles } from 'lucide-react';
import type { ReactNode } from 'react';
import appVersion from 'virtual:app-version';
import { useAuth } from '../../contexts/AuthContext';
import { useTheme } from '../../contexts/ThemeContext';
import { useConfirm } from '../../contexts/ConfirmationContext';
import { useIsPhone } from '../../hooks/useMediaQuery';
import { usePageChrome } from '../../components/shell/chrome';
import { useRunsSummary } from '../../components/shell/useRuns';
import { Segmented } from '../../components/ui/Tabs';
import { Avatar } from '../../components/ui/Avatar';
import { cx } from '../../components/ui/cx';
import { groupUrl } from '../../lib/urls';
import { api } from '../../lib/api';
import { headlines, parseNotes } from '../../lib/releaseNotes';
import { Button } from '../../components/ui/Button';
import type { UpdateState } from '../../lib/desktop';

function Row({ to, icon, label, right }: { to: string; icon: ReactNode; label: string; right?: ReactNode }) {
  return (
    <Link to={to} className="flex min-h-12 items-center gap-3 px-4 text-[16px] active:bg-surface-3 [&>svg]:size-5 [&>svg]:text-fg-3">
      {icon}<span className="flex-1">{label}</span>{right}<ChevronRight className="!size-4" />
    </Link>
  );
}

export default function MorePage() {
  usePageChrome([{ label: 'More' }]);
  const phone = useIsPhone();
  const { user, isAdmin, logout } = useAuth();
  const { theme, setTheme } = useTheme();
  const { confirm } = useConfirm();
  const { groups } = useRunsSummary();
  if (!phone) return <Navigate to="/" replace />;
  return (
    <div className="flex flex-col gap-5 px-4 py-5">
      {isAdmin && <UpdateCard />}
      <div className="flex items-center gap-3 rounded-card border border-line bg-surface p-4">
        <Avatar name={user ?? '?'} size={40} />
        <div><div className="text-[16px] font-semibold">{user}</div><div className="text-[13px] text-fg-3">{isAdmin ? 'Admin' : 'Member'}</div></div>
      </div>
      <div className="overflow-hidden rounded-card border border-line bg-surface">
        <Row to="/docs" icon={<Book />} label="Docs" />
        <Row to="/settings" icon={<Settings />} label="Settings" />
        {isAdmin && <Row to="/admin" icon={<Shield />} label="Admin" />}
      </div>
      {groups.length > 0 && (
        <div>
          <div className="mb-2 px-1 font-mono text-[11px] uppercase tracking-[0.08em] text-fg-3">Groups</div>
          <div className="overflow-hidden rounded-card border border-line bg-surface">
            {groups.map((g) => (
              <Row key={g.name} to={g.name === 'Ungrouped' ? '/pipelines' : groupUrl(g.name)} label={g.name}
                icon={<span className={cx('!size-2.5 rounded-full', g.last === 'failed' ? 'bg-fail' : g.last === 'approval' ? 'bg-warn' : g.last === 'running' ? 'bg-run' : g.last ? 'bg-primary' : 'bg-line-3')} />}
                right={<span className="font-mono text-[13px] text-fg-3">{g.pipelines}</span>} />
            ))}
          </div>
        </div>
      )}
      <div>
        <div className="mb-2 px-1 font-mono text-[11px] uppercase tracking-[0.08em] text-fg-3">Theme</div>
        <Segmented className="w-full [&>button]:flex-1" value={theme} onChange={(t) => setTheme(t as typeof theme)}
          items={[{ id: 'classic', label: 'Classic' }, { id: 'midnight', label: 'Midnight' }, { id: 'light', label: 'Light' }]} />
      </div>
      <button type="button" onClick={async () => { if (await confirm({ title: 'Sign out?', message: 'Runs keep going on the server.', confirmText: 'Sign out' })) logout(); }}
        className="flex min-h-12 items-center justify-center gap-2 rounded-card border border-line bg-surface text-[16px] text-fail">
        <LogOut className="size-5" />Sign out
      </button>
      <p className="text-center font-mono text-[12px] text-fg-3">EZPipeline {appVersion.version}</p>
    </div>
  );
}

type Report = UpdateState & { os?: string };
const SHOWN = ['available', 'downloading', 'ready', 'failed', 'updated'];

/**
 * A new version for the computer EZPipeline runs on (2.1.0, design f186 ④), from a phone: the
 * desktop app downloads it, checks it, and restarts when no run is going. Only for an admin,
 * and only when the desktop app runs this server (GET /phone/update says).
 */
function UpdateCard() {
  const [r, setR] = useState<{ desktop: boolean; update: Report | null } | null>(null);
  const [asked, setAsked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    const get = () => { if (document.visibilityState === 'visible') void api<{ desktop: boolean; update: Report | null }>('/phone/update').then(setR, () => {}); };
    get();
    const t = window.setInterval(get, 5000);
    return () => window.clearInterval(t);
  }, []);
  const u = r?.update;
  if (!r?.desktop || !u || !SHOWN.includes(u.phase)) return null;
  const what = u.os === 'darwin' ? 'Mac' : u.os === 'win32' ? 'PC' : 'computer';
  const notes = headlines(parseNotes(u.notes), 3);
  const pct = u.phase === 'downloading' && u.got && u.total ? Math.round((u.got / u.total) * 100) : null;
  const update = async () => {
    setBusy(true); setErr(null);
    try { await api('/phone/update', { method: 'POST' }); setAsked(true); } catch (e) { setErr((e as Error).message); }
    setBusy(false);
  };
  if (u.phase === 'updated') {
    return (
      <div className="flex items-center gap-3 rounded-card border border-primary-line bg-primary-soft p-4 text-[14px]">
        <Sparkles className="size-5 shrink-0 text-primary-hi" />
        <span>Your {what} is on <b className="font-semibold">{u.version}</b>{u.from ? `, from ${u.from}` : ''}.</span>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-3 rounded-card border border-primary-line bg-[linear-gradient(160deg,rgba(16,185,129,.12),transparent_60%)] p-4">
      <span className="inline-flex h-6 items-center gap-1.5 self-start rounded-full border border-primary-line px-2.5 text-[12px] text-primary-hi"><Sparkles className="size-3" />New version</span>
      <div>
        <div className="font-mono text-[32px] font-semibold leading-none tracking-[0.04em]">{u.version}</div>
        <div className="mt-1.5 text-[13.5px] text-fg-3">Your {what} has {u.current}</div>
      </div>
      {notes.length > 0 && (
        <ul className="flex flex-col gap-1 pl-4 text-[14px] text-fg-2 marker:text-primary-hi [list-style:disc]">
          {notes.map((n) => <li key={n}>{n}</li>)}
        </ul>
      )}
      {u.phase === 'downloading' ? (
        <div className="flex flex-col gap-1.5">
          <span className="text-[14px]">Downloading on the {what}{pct !== null ? `, ${pct}%` : '…'}</span>
          <span className="h-1.5 overflow-hidden rounded-full bg-line-2"><span className="block h-full rounded-full bg-primary transition-[width]" style={{ width: `${pct ?? 5}%` }} /></span>
        </div>
      ) : u.phase === 'ready' && (u.waiting || asked) ? (
        <p className="text-[14px] text-fg-2">Downloaded and checked. The {what} restarts when no run is going; you will get an alert when it is back.</p>
      ) : (
        <>
          {u.phase === 'failed' && <p className="text-[13.5px] text-warn">{u.message ?? 'The update did not finish.'}</p>}
          <Button size="lg" variant="primary" icon={<Download className="size-4" />} loading={busy} disabled={asked && u.phase !== 'failed'} onClick={() => void update()}>
            {asked && u.phase !== 'failed' ? 'Asked: starting…' : u.phase === 'failed' ? 'Try again' : `Update the ${what}`}
          </Button>
          {err && <p className="text-[13.5px] text-warn">{err}</p>}
          <p className="text-center text-[12.5px] leading-[1.5] text-fg-3">It downloads, checks, and restarts when no run is going. You will get an alert when it is back.</p>
        </>
      )}
    </div>
  );
}
