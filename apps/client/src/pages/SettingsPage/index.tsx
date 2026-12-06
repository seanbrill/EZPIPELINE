/**
 * Settings (design sheet f21–f28, f145–f148; one page since f198; Webhooks f200). What is yours, then the
 * Admin section: this instance, every pipeline, people, and the server. Admins see all of
 * Admin; someone who manages users sees People's first two, and anyone allowed the terminal
 * sees Terminal. Each thing is in one place only. One URL per section, so a link or the back
 * button lands where you were. On a phone, /settings is the list (f27) and each section is
 * its own page.
 */
import { lazy, Suspense, useEffect, useState, useSyncExternalStore } from 'react';
import { Link, Navigate, useLocation, useParams } from 'react-router-dom';
import {
  Activity, ChevronLeft, Database, FileText, KeyRound, Palette, Plug, ScrollText, Settings2, ShieldCheck, Smartphone, SquareTerminal, Tag, UserCircle, Users, Variable, Waypoints, Webhook,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useTheme } from '../../contexts/ThemeContext';
import { useIsPhone } from '../../hooks/useMediaQuery';
import { usePageChrome } from '../../components/shell/chrome';
import { Page, NotFound } from '../../components/shell/states';
import { NavList, PageHead, SplitLayout, SubNav, type NavGroup } from '../../components/settings/kit';
import { EnvPanel } from '../../components/pipeline/EnvPanel';
import { ResourcesPanel } from '../../components/pipeline/ResourcesPanel';
import { Skeleton } from '../../components/ui/Feedback';
import { api } from '../../lib/api';
import { installsSnapshot, subscribeInstalls } from '../../lib/pluginInstall';

const Account = lazy(() => import('./Account'));
const Appearance = lazy(() => import('./Appearance'));
const Phone = lazy(() => import('./Phone'));
const Tokens = lazy(() => import('./Tokens'));
const Webhooks = lazy(() => import('./Webhooks'));
const General = lazy(() => import('./General'));
const WhereItRuns = lazy(() => import('./WhereItRuns'));
const Data = lazy(() => import('./Data'));
const Plugins = lazy(() => import('./Plugins'));
const Environments = lazy(() => import('./Environments'));
const UsersSection = lazy(() => import('./Users'));
const Permissions = lazy(() => import('./Permissions'));
const Audit = lazy(() => import('./Audit'));
const Health = lazy(() => import('./Health'));
const Terminal = lazy(() => import('./Terminal'));

const TITLES: Record<string, string> = {
  account: 'Account', appearance: 'Appearance', phone: 'Your phone', tokens: 'Tokens & agents', webhooks: 'Webhooks',
  general: 'General', 'where-it-runs': 'Where it runs', data: 'Data', plugins: 'Plugins',
  environment: 'Environment variables', resources: 'Resources', environments: 'Environments',
  users: 'Users & roles', permissions: 'Permissions', audit: 'Audit log',
  health: 'System health', terminal: 'Terminal',
};
/** Everything in Admin; plugins is in it for admins, and under You (to browse) for everyone else. */
const ADMIN = new Set(['general', 'where-it-runs', 'data', 'environment', 'resources', 'environments', 'users', 'permissions', 'audit', 'health', 'terminal']);
const MANAGER = new Set(['users', 'permissions']);
/** Sections that moved or merged (f198), and the old ?tab= links. */
const MOVED: Record<string, string> = { agents: 'tokens?connect=1', 'self-hosting': 'where-it-runs' };
const LEGACY: Record<string, string> = { account: 'account', general: 'general', env: 'environment', resources: 'resources', plugins: 'plugins', users: 'users', system: 'health' };

export default function SettingsPage() {
  const { section } = useParams();
  const { search } = useLocation();
  const phone = useIsPhone();
  const { isAdmin } = useAuth();
  const { theme } = useTheme();
  const installs = useSyncExternalStore(subscribeInstalls, installsSnapshot);
  const installing = installs.filter((i) => i.state === 'installing' || i.state === 'queued').length;
  const [tokens, setTokens] = useState<number | null>(null);
  const [me, setMe] = useState<{ canManageUsers: boolean; terminal: boolean } | null>(isAdmin ? { canManageUsers: true, terminal: true } : null);
  const [people, setPeople] = useState<number | undefined>();

  useEffect(() => {
    let live = true;
    api<{ tokens: unknown[] }>('/me/tokens').then((r) => { if (live) setTokens(r.tokens.length); }).catch(() => {});
    return () => { live = false; };
  }, [section]);
  useEffect(() => {
    let live = true;
    if (isAdmin) setMe({ canManageUsers: true, terminal: true });
    else {
      Promise.all([
        api<{ canManageUsers: boolean }>('/users/me').then((m) => m.canManageUsers).catch(() => false),
        api<{ hasAccess: boolean }>('/terminal/check-access').then((r) => r.hasAccess).catch(() => false),
      ]).then(([canManageUsers, terminal]) => { if (live) setMe({ canManageUsers, terminal }); });
    }
    return () => { live = false; };
  }, [isAdmin]);
  const manages = isAdmin || !!me?.canManageUsers;
  useEffect(() => {
    let live = true;
    if (manages) api<{ users: unknown[] }>('/users').then((r) => { if (live) setPeople(r.users.length); }).catch(() => {});
    return () => { live = false; };
  }, [manages]);

  const current = section ?? (phone ? '' : 'account');
  usePageChrome(current ? [{ label: 'Settings', to: '/settings' }, { label: TITLES[current] ?? 'Settings' }] : [{ label: 'Settings' }]);

  // Old links: /settings?tab=users and friends, and sections that moved.
  const legacy = new URLSearchParams(search).get('tab');
  if (legacy && LEGACY[legacy]) return <Navigate to={`/settings/${LEGACY[legacy]}`} replace />;
  if (MOVED[current]) return <Navigate to={`/settings/${MOVED[current]}`} replace />;

  const allowed = (id: string) => !ADMIN.has(id) || isAdmin || (MANAGER.has(id) && !!me?.canManageUsers) || (id === 'terminal' && !!me?.terminal);
  const item = (id: string, icon: React.ReactNode, extra: Partial<NavGroup['items'][number]> = {}) => ({ id, label: TITLES[id], icon, hidden: !allowed(id), ...extra });

  const you: NavGroup = { label: 'You', items: [
    item('account', <UserCircle />),
    item('appearance', <Palette />, { value: theme[0].toUpperCase() + theme.slice(1) }),
    item('phone', <Smartphone />),
    item('tokens', <KeyRound />, { count: tokens || undefined, value: tokens ? String(tokens) : undefined }),
    item('webhooks', <Webhook />),
    ...(isAdmin ? [] : [item('plugins', <Plug />)]),
  ] };
  const admin: NavGroup[] = [
    { label: 'This instance', sub: true, items: [
      item('general', <Settings2 />),
      item('where-it-runs', <Waypoints />),
      item('data', <Database />),
      ...(isAdmin ? [item('plugins', <Plug />, { dot: installing > 0, value: installing ? `${installing} installing` : undefined })] : []),
    ] },
    { label: 'Every pipeline', sub: true, items: [item('environment', <Variable />), item('resources', <FileText />), item('environments', <Tag />)] },
    { label: 'People', sub: true, items: [item('users', <Users />, { count: people, value: people != null ? String(people) : undefined }), item('permissions', <ShieldCheck />), item('audit', <ScrollText />)] },
    { label: 'Server', sub: true, items: [item('health', <Activity />), item('terminal', <SquareTerminal />)] },
  ];
  const anyAdmin = admin.some((g) => g.items.some((i) => !i.hidden));
  const groups: NavGroup[] = [you, ...(anyAdmin ? [{ label: 'Admin', items: [], lede: isAdmin ? 'Only admins see this.' : 'What your role lets you manage.' }, ...admin] : [])];

  if (!current) return <Page><h1 className="mb-5 text-[24px] font-semibold">Settings</h1><NavList base="/settings" groups={groups} /></Page>;
  if (!TITLES[current]) return <NotFound />;
  // Who may see an Admin section is known once /users/me and the terminal have answered.
  if (ADMIN.has(current) && !me) return <Page><Skeleton className="h-64 w-full" /></Page>;
  if (!allowed(current)) return <Navigate to={`/settings/${admin.flatMap((g) => g.items).find((i) => !i.hidden)?.id ?? 'account'}`} replace />;

  return (
    <Page wide={current === 'permissions' || current === 'audit'}>
      {phone && <Link to="/settings" className="-mt-1 mb-3 inline-flex items-center gap-1 text-[14px] text-fg-2"><ChevronLeft className="size-4" />Settings</Link>}
      <SplitLayout nav={<SubNav base="/settings" groups={groups} current={current} />}>
        <Suspense fallback={<div className="flex flex-col gap-3"><Skeleton className="h-8 w-48" /><Skeleton className="h-40 w-full" /></div>}>
          <Section id={current} onPeople={setPeople} />
        </Suspense>
      </SplitLayout>
    </Page>
  );
}

function Section({ id, onPeople }: { id: string; onPeople: (n: number) => void }) {
  switch (id) {
    case 'account': return <Account />;
    case 'appearance': return <Appearance />;
    case 'phone': return <Phone />;
    case 'tokens': return <Tokens />;
    case 'webhooks': return <Webhooks />;
    case 'general': return <General />;
    case 'where-it-runs': return <WhereItRuns />;
    case 'data': return <Data />;
    case 'plugins': return <Plugins />;
    case 'environment':
      return (
        <>
          <PageHead title="Environment variables" lede="Variables every pipeline on this instance gets. A group or pipeline value with the same key wins." />
          <EnvPanel scope={{ global: true }} />
        </>
      );
    case 'resources':
      return (
        <>
          <PageHead title="Resources" lede={<>Files every run gets in <code className="font-mono text-[13px]">$RESOURCES</code>. A group or pipeline file with the same name wins.</>} />
          <ResourcesPanel scope={{ global: true }} />
        </>
      );
    case 'environments': return <Environments />;
    case 'users': return <UsersSection onCount={onPeople} />;
    case 'permissions': return <Permissions />;
    case 'audit': return <Audit />;
    case 'health': return <Health />;
    case 'terminal': return <Terminal />;
    default: return null;
  }
}
