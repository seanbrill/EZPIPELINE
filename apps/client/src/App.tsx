import React, { lazy, Suspense, useEffect, useState } from 'react';
import { api } from './lib/api';
import { BrowserRouter, Routes, Route, Navigate, Outlet, useLocation, useParams } from 'react-router-dom';
import { groupUrl } from './lib/urls';
import type { GroupTab } from './lib/urls';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { ThemeProvider } from './contexts/ThemeContext';
import { PreferencesProvider } from './contexts/PreferencesContext';
import { ConfirmationProvider } from './contexts/ConfirmationContext';
import { SafetyProvider } from './components/run/RunChecks';
import { ToastProvider } from './contexts/ToastContext';
import { LiveProvider } from './contexts/LiveContext';
import { ShellRoot } from './components/shell/AppShell';
import { BootSplash, NotFound } from './components/shell/states';
import LoginPage from './pages/LoginPage';
import SetupPage from './pages/SetupPage';
import DashboardPage from './pages/DashboardPage';
import PipelinesPage from './pages/PipelinesPage';
import PipelinePage from './pages/PipelinePage';
import RunPage from './pages/RunPage';
import MorePage from './pages/MorePage';
import './styles/index.css';
import { desktopMac } from './lib/desktop';
import { DesktopTitleBar } from './components/shell/Desktop';
import { DesktopConnections } from './components/shell/Connections';
import { hasConnections } from './lib/connections';
import { keepPhone, thisPhoneId } from './lib/phone';

// Big and visited less often: loaded when first opened.
/**
 * Groups live on Pipelines now (R3, f158). An old /groups/A/B/<tab> link opens
 * /pipelines?group=A/B, with the group's settings drawer at that tab.
 */
const GROUP_TABS: GroupTab[] = ['environment', 'resources', 'auto-deploy', 'credentials'];
function GroupRedirect() {
  const parts = (useParams()['*'] ?? '').split('/').filter(Boolean).map((x) => { try { return decodeURIComponent(x); } catch { return x; } });
  const last = parts[parts.length - 1] as GroupTab;
  const tab = GROUP_TABS.includes(last) ? last : null;
  const group = (tab ? parts.slice(0, -1) : parts).join('/');
  return <Navigate to={group ? groupUrl(group, tab) : '/pipelines'} replace />;
}

/** Admin is a section of Settings now (f198): an old /admin/<section> link opens it there. */
const ADMIN_MOVED: Record<string, string> = { where: 'where-it-runs' };
function AdminRedirect() {
  const { section } = useParams();
  return <Navigate to={`/settings/${section ? ADMIN_MOVED[section] ?? section : 'users'}`} replace />;
}

const SettingsPage = lazy(() => import('./pages/SettingsPage'));
const ImportPage = lazy(() => import('./pages/ImportPage'));
const SelfHostPage = lazy(() => import('./pages/SelfHostPage'));
const DocsPage = lazy(() => import('./pages/DocsPage'));
const PairPage = lazy(() => import('./pages/PairPage'));
// The component kit, for checking primitives against the design sheet. Never in a production bundle.
const DevKit = import.meta.env.DEV ? lazy(() => import('./pages/DevKit')) : null;

const ProtectedRoute: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { isAuthenticated, isLoading } = useAuth();
  if (isLoading) return <BootSplash label="Signing in…" />;
  return isAuthenticated ? <>{children}</> : <Navigate to="/login" />;
};

/** Sends a fresh instance to /setup. Waits at most 2s for the answer. */
const SetupCheck: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { pathname } = useLocation();
  const [loading, setLoading] = useState(true);
  const [needsSetup, setNeedsSetup] = useState(false);

  useEffect(() => {
    let mounted = true;
    const timer = setTimeout(() => mounted && setLoading(false), 2000);
    // An admin who closed the tab mid-setup is sent back to it: only an admin
    // is told the step, so anyone else just sees "initialized".
    api<{ initialized: boolean; done?: boolean; step?: number }>('/setup/state')
      .then((data) => {
        if (!mounted) return;
        if (!data.initialized || (data.step !== undefined && !data.done)) setNeedsSetup(true);
        setLoading(false);
      })
      .catch(() => mounted && setLoading(false))
      .finally(() => clearTimeout(timer));
    return () => {
      mounted = false;
      clearTimeout(timer);
    };
  }, []);

  if (loading) return <BootSplash />;
  // Sent to import a bundle (the app's Restore from an export): setup, restoring (f197).
  if (needsSetup) return <Navigate to={pathname === '/import' ? '/setup?restore=1' : '/setup'} />;
  return <>{children}</>;
};

/** Runs became part of the Dashboard (Phase 14): /runs?status=failed lands on /?status=failed. */
function RunsRedirect() {
  const { search } = useLocation();
  return <Navigate to={`/${search}`} replace />;
}

/** v1 linked runs as /builds/:id. */
function LegacyBuild() {
  const { id } = useParams();
  return <Navigate to={`/runs/${id}`} replace />;
}

function Shell() {
  return (
    <SetupCheck>
      <ProtectedRoute>
        <LiveProvider>
          <ShellRoot>
            <Suspense fallback={null}>
              <Outlet />
            </Suspense>
          </ShellRoot>
        </LiveProvider>
      </ProtectedRoute>
    </SetupCheck>
  );
}

/** On a phone signed in by a code: its alerts and its sign-in kept going (lib/phone.ts). */
function KeepPhone() {
  const { token, user, isAdmin, login } = useAuth();
  useEffect(() => {
    if (!token || !thisPhoneId()) return;
    void keepPhone((t) => login(t, user ?? '', isAdmin));
    // Once a sign-in; a refreshed one is new for a week.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);
  return null;
}

function App() {
  return (
    <BrowserRouter>
      <ThemeProvider>
        <AuthProvider>
          <PreferencesProvider>
            <ToastProvider>
              <ConfirmationProvider>
                <SafetyProvider>
                {desktopMac && <DesktopTitleBar />}
                {hasConnections && <DesktopConnections />}
                <KeepPhone />
                <Routes>
                  <Route path="/login" element={<LoginPage />} />
                  <Route path="/setup" element={<SetupPage />} />
                  <Route path="/pair" element={<Suspense fallback={<BootSplash label="Opening…" />}><PairPage /></Suspense>} />
                  <Route path="/selfhost/:id?" element={<SetupCheck><ProtectedRoute><Suspense fallback={<BootSplash label="Opening the wizard…" />}><SelfHostPage /></Suspense></ProtectedRoute></SetupCheck>} />
                  {DevKit && <Route path="/dev/kit" element={<Suspense fallback={null}><LiveProvider><DevKit /></LiveProvider></Suspense>} />}
                  <Route element={<Shell />}>
                    <Route index element={<DashboardPage />} />
                    <Route path="pipelines" element={<PipelinesPage />} />
                    <Route path="pipelines/:id/:tab?" element={<PipelinePage />} />
                    <Route path="groups/*" element={<GroupRedirect />} />
                    <Route path="runs" element={<RunsRedirect />} />
                    <Route path="runs/:buildId" element={<RunPage />} />
                    <Route path="builds/:id" element={<LegacyBuild />} />
                    <Route path="settings/:section?" element={<SettingsPage />} />
                    <Route path="admin/:section?" element={<AdminRedirect />} />
                    <Route path="import" element={<ImportPage />} />
                    <Route path="docs/*" element={<DocsPage />} />
                    <Route path="more" element={<MorePage />} />
                    <Route path="*" element={<NotFound />} />
                  </Route>
                </Routes>
                </SafetyProvider>
              </ConfirmationProvider>
            </ToastProvider>
          </PreferencesProvider>
        </AuthProvider>
      </ThemeProvider>
    </BrowserRouter>
  );
}

export default App;
