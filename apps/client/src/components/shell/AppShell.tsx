/**
 * The v2 app shell (design sheet f3; phone f118, f130).
 *
 * Desktop: a 240px black sidebar (logo, ⌘K, the three places, what you
 * starred, then Settings, Admin and the account) that collapses to a 64px
 * rail. Groups live on Pipelines, where they are defined and configured (R3,
 * f158); the ones you star are listed here (Phase 14, f168). A 56px top bar
 * with breadcrumbs, the bell and the page's one primary action; and, when it
 * is open, the assistant docked on the right (R9, f165), ⌘J. Phone: an app
 * bar, a tab bar (Dashboard, Pipelines, Docs, More) and sheets instead of
 * popovers.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { DragEvent as ReactDragEvent, KeyboardEvent as ReactKeyboardEvent, ReactNode } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { Book, ChevronsLeft, ChevronsRight, FolderOpen, LayoutDashboard, LogOut, Menu as MenuIcon, MoreHorizontal, Search, Settings, Star, Workflow, WifiOff } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useTheme } from '../../contexts/ThemeContext';
import { useLive } from '../../contexts/LiveContext';
import { useConfirm } from '../../contexts/ConfirmationContext';
import { usePreferences } from '../../contexts/PreferencesContext';
import { useIsPhone, useMediaQuery } from '../../hooks/useMediaQuery';
import { api } from '../../lib/api';
import { Logo, LogoMark } from '../brand/Logo';
import { Avatar } from '../ui/Avatar';
import { Kbd } from '../ui/Badge';
import { Menu } from '../ui/Menu';
import { cx } from '../ui/cx';
import { AssistantButton, AssistantPanel } from '../assistant/AssistantPanel';
import { DesktopStateReporter, DesktopUpdateCard, VersionPill } from './Desktop';
import { ConnectionsTag } from './Connections';
import { hasConnections } from '../../lib/connections';
import { desktop, desktopMac } from '../../lib/desktop';
import { CommandPalette } from './CommandPalette';
import { NotificationBell } from './Notifications';
import { ChromeProvider, useChrome } from './chrome';
import { useRunsSummary } from './useRuns';
import { useStarred } from '../../hooks/useStarred';
import { moveBy, moveOver, starKey } from '../../helpers/starOrder';
import { runDot, runState } from '../run/status';
import type { RunState } from '../run/status';

function SideLink({ to, icon, label, count, rail, end, live, also }: { to: string; icon: ReactNode; label: string; count?: ReactNode; rail: boolean; end?: boolean; live?: boolean; also?: boolean }) {
  // Where you are is green (R1, f156): a tint and a 2px bar, not 2.0.0's gray.
  return (
    <NavLink to={to} end={end} title={rail ? label : undefined}
      className={({ isActive }) => cx(
        'group/nav flex h-9 items-center gap-2.5 rounded-ctl px-2.5 text-[13.5px] font-medium transition-colors [&>svg]:size-4 [&>svg]:shrink-0',
        rail && 'justify-center px-0',
        isActive || also
          ? 'bg-primary-soft text-fg shadow-[inset_2px_0_0_var(--primary)] [&>svg]:text-primary-hi'
          : 'text-fg-2 hover:bg-[color-mix(in_srgb,var(--fg)_6%,transparent)] hover:text-fg [&>svg]:text-fg-3',
      )}>
      {icon}
      {!rail && <span className="flex-1 truncate">{label}</span>}
      {!rail && count !== undefined && <span className={cx('font-mono text-[11px]', live ? 'text-run' : 'text-fg-3')}>{count}</span>}
    </NavLink>
  );
}

/** The worst state among some runs: failed, then waiting, then running, then fine. */
function worst(states: (RunState | null)[]): RunState | null {
  const rank = (x: RunState | null) => (x === 'failed' ? 4 : x === 'approval' ? 3 : x === 'running' || x === 'starting' ? 2 : x ? 1 : 0);
  return states.reduce<RunState | null>((a, b) => (rank(b) > rank(a) ? b : a), null);
}

/** How the keyboard move is written in a tooltip: Option on a Mac, Alt elsewhere. */
const ALT = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform) ? '⌥' : 'Alt+';

/**
 * What you starred (f168): groups and pipelines, where the groups used to be.
 * In your own order (f205): a row drags up or down, the others making room as
 * it goes, and the order is kept when it is let go inside the list (outside,
 * or Esc, changes nothing); Option/Alt+↑ ↓ moves the focused one.
 */
function Starred({ rail }: { rail: boolean }) {
  const { stars, reorder } = useStarred();
  const { pipelines } = useLive();
  const { lastByPipeline } = useRunsSummary();
  const { pathname, search } = useLocation();
  const here = pathname + search;
  const [held, setHeld] = useState<string | null>(null);
  const [order, setOrder] = useState<string[] | null>(null);
  const links = useRef(new Map<string, HTMLAnchorElement>());
  const refocus = useRef<string | null>(null);
  // A row moved with the keyboard keeps the focus (moving it in the page can drop it).
  useEffect(() => {
    if (!refocus.current) return;
    const el = links.current.get(refocus.current);
    refocus.current = null;
    if (el && document.activeElement !== el) el.focus();
  }, [stars]);

  const stateOf = (id: string) => { const r = lastByPipeline.get(id); return r ? runState(r) : null; };
  const items = stars.flatMap((s) => {
    if (s.kind === 'pipeline') {
      const p = pipelines.find((x) => x.id === s.id);
      if (!p) return [];
      return [{ key: starKey(s), to: `/pipelines/${encodeURIComponent(p.id)}`, label: p.appName, sub: p.group ?? '', icon: <Workflow />, state: stateOf(p.id) }];
    }
    // A group with no pipeline yet still shows; a deleted one would 404 on Pipelines, which says so.
    const inside = pipelines.filter((p) => (p.group ?? '') === s.id || (p.group ?? '').startsWith(`${s.id}/`));
    return [{ key: starKey(s), to: `/pipelines?group=${encodeURIComponent(s.id)}`, label: s.id.split('/').pop() ?? s.id, sub: s.id.includes('/') ? s.id.split('/').slice(0, -1).join(' / ') : '', icon: <FolderOpen />, state: worst(inside.map((p) => stateOf(p.id))) }];
  });
  const keys = items.map((i) => i.key);
  const byKey = new Map(items.map((i) => [i.key, i]));
  const shown = order ? order.flatMap((k) => byKey.get(k) ?? []) : items;
  const movable = items.length > 1;

  const drag = (key: string, label: string) => ({
    draggable: movable,
    onDragStart: (e: ReactDragEvent<HTMLAnchorElement>) => {
      // The row is what is dragged, not its address: nothing to drop in another app.
      const r = e.currentTarget.getBoundingClientRect();
      e.dataTransfer.clearData();
      e.dataTransfer.setData('text/plain', label);
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setDragImage(e.currentTarget, e.clientX - r.left, e.clientY - r.top);
      setHeld(key);
      setOrder(keys);
    },
    onDragOver: (e: ReactDragEvent) => {
      if (!held || !order) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      const next = moveOver(order, held, key);
      if (next !== order) setOrder(next);
    },
    onDragEnd: () => { setHeld(null); setOrder(null); },
    onKeyDown: (e: ReactKeyboardEvent<HTMLAnchorElement>) => {
      if (!e.altKey || e.metaKey || e.ctrlKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
      e.preventDefault();
      const next = moveBy(keys, key, e.key === 'ArrowUp' ? -1 : 1);
      if (next === keys) return;
      refocus.current = key;
      reorder(next);
    },
    'aria-keyshortcuts': movable ? 'Alt+ArrowUp Alt+ArrowDown' : undefined,
    ref: (el: HTMLAnchorElement | null) => { if (el) links.current.set(key, el); else links.current.delete(key); },
  });
  // The whole list takes the drop, gaps between rows included.
  const list = {
    onDragOver: (e: ReactDragEvent) => { if (held) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; } },
    onDrop: (e: ReactDragEvent) => {
      if (!held || !order) return;
      e.preventDefault();
      reorder(order);
      setHeld(null);
      setOrder(null);
    },
  };
  const hint = (name: string) => (movable ? `${name} · drag, or ${ALT}↑ ${ALT}↓, to reorder` : name);

  if (rail) {
    return items.length ? (
      <div className="mt-3 flex flex-col gap-0.5 border-t border-chrome-line px-2 pt-3" aria-label="Starred" {...list}>
        {shown.map((i) => (
          <Link key={i.key} to={i.to} title={hint(i.label)} {...drag(i.key, i.label)}
            className={cx('relative flex h-9 items-center justify-center rounded-ctl text-fg-3 hover:bg-[color-mix(in_srgb,var(--fg)_6%,transparent)] hover:text-fg [&>svg]:size-4', here === i.to && 'bg-primary-soft text-fg',
              held === i.key && 'bg-primary-soft opacity-50 shadow-[inset_0_0_0_1px_var(--primary-line)]')}>
            {i.icon}<span className={cx('absolute right-2.5 top-2 size-1.5 rounded-full', runDot(i.state))} />
          </Link>
        ))}
      </div>
    ) : null;
  }
  return (
    <div className="mt-5 flex min-h-0 flex-col px-3">
      <h2 className="mb-1 flex items-center gap-1.5 px-2.5 font-mono text-[10.5px] font-medium uppercase tracking-[0.1em] text-fg-3"><Star className="size-3" />Starred</h2>
      {items.length === 0 ? (
        <p className="px-2.5 py-1 text-[12px] leading-relaxed text-fg-3">Star a group or a pipeline (☆ or ⋯ › Star) to keep it here.</p>
      ) : (
        <ul className="-mr-1 flex min-h-0 flex-col gap-0.5 overflow-y-auto pr-1" aria-label="Starred" {...list}>
          {shown.map((i) => (
            <li key={i.key}>
              <Link to={i.to} title={hint(i.sub ? `${i.sub} / ${i.label}` : i.label)} {...drag(i.key, i.label)}
                className={cx('flex h-8 items-center gap-2.5 rounded-ctl px-2.5 text-[13px] transition-colors [&>svg]:size-[15px] [&>svg]:shrink-0',
                  here === i.to ? 'bg-primary-soft text-fg [&>svg]:text-primary-hi' : 'text-fg-2 hover:bg-[color-mix(in_srgb,var(--fg)_6%,transparent)] hover:text-fg [&>svg]:text-fg-3',
                  held === i.key && 'bg-primary-soft text-fg opacity-50 shadow-[inset_0_0_0_1px_var(--primary-line)]')}>
                {i.icon}
                <span className="min-w-0 flex-1 truncate">{i.label}</span>
                <span className={cx('size-2 shrink-0 rounded-full', runDot(i.state))} aria-label={i.state ?? 'never run'} />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Sidebar({ rail, onToggle, onSearch }: { rail: boolean; onToggle: () => void; onSearch: () => void }) {
  const { user, isAdmin, logout } = useAuth();
  const { theme, setTheme } = useTheme();
  const { confirm } = useConfirm();
  const { pipelines } = useLive();
  const { live, waiting } = useRunsSummary();
  const { pathname } = useLocation();
  return (
    <aside className={cx('flex h-full shrink-0 flex-col border-r border-chrome-line bg-chrome transition-[width] duration-[var(--dur-base)]', rail ? 'w-16' : 'w-[240px]')}>
      <div className={cx('flex h-16 items-center gap-2 px-4', rail && 'justify-center px-0')}>
        <Link to="/" aria-label="EZPipeline, Dashboard">{rail ? <LogoMark size={34} /> : <Logo size={34} />}</Link>
        {!rail && <VersionPill running={live} />}
      </div>
      <div className={cx('px-3', rail && 'px-2')}>
        <button type="button" onClick={onSearch} title="Search or jump to (⌘K)"
          className={cx('flex h-9 w-full items-center gap-2 rounded-ctl border border-chrome-line bg-chrome-2 px-2.5 text-[13px] text-fg-3 hover:border-line-3 hover:text-fg-2', rail && 'justify-center px-0')}>
          <Search className="size-4 shrink-0" />
          {!rail && <><span className="flex-1 text-left">Search or jump to…</span><Kbd>⌘K</Kbd></>}
        </button>
      </div>
      <nav className={cx('mt-3 flex flex-col gap-0.5 px-3', rail && 'px-2')} aria-label="Main">
        <SideLink to="/" end rail={rail} icon={<LayoutDashboard />} label="Dashboard" also={pathname.startsWith('/runs/')}
          count={waiting ? `${waiting} waiting` : live ? `${live} live` : undefined} live={!waiting && live > 0} />
        <SideLink to="/pipelines" rail={rail} icon={<Workflow />} label="Pipelines" count={pipelines.length || undefined} also={pathname.startsWith('/groups/')} />
        <SideLink to="/docs" rail={rail} icon={<Book />} label="Docs" />
      </nav>
      <Starred rail={rail} />
      <div className="flex-1" />
      {desktop && <DesktopUpdateCard rail={rail} running={live} />}
      <div className={cx('flex flex-col gap-0.5 border-t border-chrome-line px-3 py-3', rail && 'px-2')}>
        <SideLink to="/settings" rail={rail} icon={<Settings />} label="Settings" />
        <div className={cx('mt-1 flex items-center gap-2.5 px-1.5', rail && 'flex-col px-0')}>
          <Avatar name={user ?? '?'} size={30} />
          {!rail && <span className="min-w-0 flex-1"><span className="block truncate text-[13px] font-medium">{user}</span><span className="block text-[11.5px] text-fg-3">{isAdmin ? 'Admin' : 'Member'}</span></span>}
          <Menu align="start" title={user ?? 'Account'}
            trigger={<button type="button" aria-label="Account menu" className="grid size-8 place-items-center rounded-ctl text-fg-3 hover:bg-[color-mix(in_srgb,var(--fg)_8%,transparent)] hover:text-fg"><MoreHorizontal className="size-4" /></button>}
            items={[
              { heading: 'Theme' },
              { label: 'Classic', checked: theme === 'classic', onSelect: () => setTheme('classic') },
              { label: 'Midnight', checked: theme === 'midnight', onSelect: () => setTheme('midnight') },
              { label: 'Light', checked: theme === 'light', onSelect: () => setTheme('light') },
              { separator: true },
              { label: 'Sign out', icon: <LogOut />, onSelect: async () => { if (await confirm({ title: 'Sign out?', message: 'Runs keep going on the server.', confirmText: 'Sign out' })) logout(); } },
            ]} />
        </div>
        <button type="button" onClick={onToggle} aria-label={rail ? 'Expand sidebar' : 'Collapse sidebar'}
          className={cx('mt-1 flex h-8 items-center gap-2 rounded-ctl px-2.5 text-[12.5px] text-fg-3 hover:bg-[color-mix(in_srgb,var(--fg)_6%,transparent)] hover:text-fg-2', rail && 'justify-center px-0')}>
          {rail ? <ChevronsRight className="size-4" /> : <><ChevronsLeft className="size-4" />Collapse</>}
        </button>
      </div>
    </aside>
  );
}

function TopBar({ assistant }: { assistant?: ReactNode }) {
  const { crumbs, action } = useChrome();
  const { connection } = useLive();
  return (
    <header className="flex h-14 shrink-0 items-center gap-3 border-b border-line bg-bg/80 px-6 backdrop-blur">
      <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1.5 text-[13.5px]">
        {crumbs.map((c, i) => (
          <span key={i} className="flex min-w-0 items-center gap-1.5">
            {i > 0 && <span className="text-fg-3">/</span>}
            {c.to && i < crumbs.length - 1
              ? <Link to={c.to} className="truncate text-fg-2 hover:text-fg">{c.label}</Link>
              : <b className="truncate font-semibold text-fg">{c.label}</b>}
          </span>
        ))}
      </nav>
      <div className="flex-1" />
      {connection !== 'live' && connection !== 'connecting' && (
        <span className="flex items-center gap-1.5 rounded-full border border-warn-line bg-warn-soft px-2.5 py-1 text-[12px] text-warn">
          <WifiOff className="size-3.5" />{connection === 'offline' ? 'Offline · retrying' : 'Reconnecting…'}
        </span>
      )}
      {desktop && !desktopMac && hasConnections && <ConnectionsTag />}
      <NotificationBell />
      {assistant}
      {action}
    </header>
  );
}

const TABS = [
  { to: '/', label: 'Dashboard', icon: <LayoutDashboard />, end: true },
  { to: '/pipelines', label: 'Pipelines', icon: <Workflow /> },
  { to: '/docs', label: 'Docs', icon: <Book /> },
  { to: '/more', label: 'More', icon: <MenuIcon /> },
];

function PhoneChrome({ onSearch, assistant, children }: { onSearch: () => void; assistant?: ReactNode; children: ReactNode }) {
  const { crumbs, action } = useChrome();
  const { pathname } = useLocation();
  const { waiting, live } = useRunsSummary();
  const title = crumbs[crumbs.length - 1]?.label ?? 'EZPipeline';
  return (
    <div className="flex h-dvh flex-col bg-bg">
      <header className="flex h-14 shrink-0 items-center gap-1 border-b border-line bg-bg px-2 pt-[env(safe-area-inset-top)]">
        <Link to="/" aria-label="Dashboard" className="grid size-11 place-items-center"><LogoMark size={28} /></Link>
        <h1 className="min-w-0 flex-1 truncate text-[18px] font-semibold">{title}</h1>
        <button type="button" aria-label="Search" onClick={onSearch} className="grid size-11 place-items-center text-fg-2"><Search className="size-5" /></button>
        <NotificationBell />
        {assistant}
        {action}
      </header>
      <main id="main" className="relative min-h-0 flex-1 overflow-y-auto">{children}</main>
      <nav aria-label="Main" className="grid shrink-0 grid-cols-4 border-t border-line bg-bg-2 pb-[env(safe-area-inset-bottom)]">
        {TABS.map((t) => (
          <NavLink key={t.to} to={t.to} end={t.end}
            className={({ isActive }) => cx('relative flex h-16 flex-col items-center justify-center gap-1 text-[11.5px] font-medium [&>svg]:size-[22px]', isActive || (t.to === '/pipelines' && pathname.startsWith('/groups/')) || (t.to === '/' && pathname.startsWith('/runs/')) ? 'text-primary-hi' : 'text-fg-3')}>
            {t.icon}{t.label}
            {t.to === '/' && (waiting || live) > 0 && (
              <span className={cx('absolute left-1/2 top-2 ml-2 grid min-w-4 place-items-center rounded-full px-1 text-[10px] font-bold leading-4 text-bg', waiting ? 'bg-warn' : 'bg-run')}>{waiting || live}</span>
            )}
          </NavLink>
        ))}
      </nav>
    </div>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const phone = useIsPhone();
  const narrow = useMediaQuery('(max-width: 1023px)');
  const wide = useMediaQuery('(min-width: 1280px)');
  const roomy = useMediaQuery('(min-width: 1680px)');
  const { enableAI } = usePreferences();
  // The assistant's panel (R9): open or not is remembered on this browser.
  const [assistantOpen, setAssistantOpen] = useState(() => localStorage.getItem('ezp.assistant.open') === '1');
  const toggleAssistant = useCallback(() => setAssistantOpen((o) => {
    localStorage.setItem('ezp.assistant.open', o ? '0' : '1');
    return !o;
  }), []);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [collapsed, setCollapsed] = useState<boolean | null>(null);
  const loc = useLocation();
  const nav = useNavigate();

  useEffect(() => {
    api<{ state: Record<string, unknown> }>('/me/state').then((r) => {
      if (typeof r.state['sidebar.collapsed'] === 'boolean') setCollapsed(r.state['sidebar.collapsed'] as boolean);
    }).catch(() => {});
  }, []);
  // Docked, the assistant takes 460px: below 1680 the sidebar folds to its
  // rail while it is open, so pages keep room for their tables. Not saved.
  // Expanding it by hand while docked wins, until the panel closes.
  const [keepSidebar, setKeepSidebar] = useState(false);
  const docked = enableAI && assistantOpen && wide && !phone;
  const folded = docked && !roomy && !keepSidebar;
  const rail = (collapsed ?? narrow) || folded;
  if (!docked && keepSidebar) setKeepSidebar(false);
  const toggle = useCallback(() => {
    if (folded && !(collapsed ?? narrow)) { setKeepSidebar(true); return; }
    const next = !rail;
    setCollapsed(next);
    if (!next && folded) setKeepSidebar(true);
    void api('/me/state/sidebar.collapsed', { method: 'PUT', body: { value: next } }).catch(() => {});
  }, [rail, folded, collapsed, narrow]);

  // ⌘K / Ctrl+K anywhere; "/" when not typing; G then O/P/D/S to go places (R, for the old Runs page, is the Dashboard too).
  useEffect(() => {
    let g = false;
    const onKey = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement)?.closest?.('input, textarea, select, [contenteditable="true"], .monaco-editor');
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setPaletteOpen((o) => !o); return; }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'j' && enableAI) { e.preventDefault(); toggleAssistant(); return; }
      if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === '/') { e.preventDefault(); setPaletteOpen(true); return; }
      if (g) {
        g = false;
        const to = { o: '/', r: '/', p: '/pipelines', d: '/docs', s: '/settings' }[e.key.toLowerCase()];
        if (to) { e.preventDefault(); nav(to); }
        return;
      }
      if (e.key.toLowerCase() === 'g') { g = true; window.setTimeout(() => { g = false; }, 900); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [nav, enableAI, toggleAssistant]);

  // A new page starts at the top.
  useEffect(() => {
    document.getElementById('main')?.scrollTo({ top: 0 });
  }, [loc.pathname]);

  const palette = <>{desktop && <DesktopStateReporter />}<CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} /></>;
  const closeAssistant = () => { if (assistantOpen) toggleAssistant(); };
  if (phone) {
    return (
      <>
        <PhoneChrome onSearch={() => setPaletteOpen(true)}
          assistant={enableAI ? <AssistantButton compact open={assistantOpen} onClick={toggleAssistant} /> : undefined}>{children}</PhoneChrome>
        {palette}
        {enableAI && <AssistantPanel open={assistantOpen} layout="sheet" onClose={closeAssistant} />}
      </>
    );
  }
  return (
    <div className="flex h-dvh bg-bg text-fg">
      <Sidebar rail={rail} onToggle={toggle} onSearch={() => setPaletteOpen(true)} />
      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar assistant={enableAI ? <AssistantButton open={assistantOpen} onClick={toggleAssistant} /> : undefined} />
        <main id="main" className="relative min-h-0 flex-1 overflow-y-auto">{children}</main>
      </div>
      {palette}
      {enableAI && <AssistantPanel open={assistantOpen} layout={wide ? 'dock' : 'overlay'} onClose={closeAssistant} />}
    </div>
  );
}

/** Wrap a page: the chrome context is per shell. */
export function ShellRoot({ children }: { children: ReactNode }) {
  return (
    <ChromeProvider>
      <AppShell>{children}</AppShell>
    </ChromeProvider>
  );
}
