/**
 * Settings › Connect an agent (Phase 14, f174).
 *
 * EZPipeline is an MCP server at /api/mcp, and through it an agent can do
 * anything the API can (2.0.5, f177), within what its token was granted. Four
 * steps: name it (and for how long), choose what it may do (area by area, the
 * same picker as API tokens), add it to the agent (the exact command or config
 * for Claude Code, Claude Desktop, Cursor, VS Code, or the address and header
 * for anything else), and test the connection from here. The token is shown
 * once, filled into the snippets, and never again.
 */
import { useEffect, useMemo, useState } from 'react';
import { Bot, Check, CheckCircle2, Copy, KeyRound, PlugZap, SlidersHorizontal, Trash2, XCircle } from 'lucide-react';
import { api } from '../../lib/api';
import API_URL from '../../config/api';
import { ago } from '../../lib/format';
import { useToast } from '../../contexts/ToastContext';
import { useConfirm } from '../../contexts/ConfirmationContext';
import { PageHead } from '../../components/settings/kit';
import { Button } from '../../components/ui/Button';
import { Field, Input, Select } from '../../components/ui/Field';
import { EditGrantModal, GrantChips, PermissionPicker } from '../../components/settings/permissions';
import { EXPIRY, expiryLabel, grantSummary, type Grant, type GrantData, type Tok } from '../../components/settings/grant';
import { Tabs } from '../../components/ui/Tabs';
import { Skeleton } from '../../components/ui/Feedback';
import { cx } from '../../components/ui/cx';

type Client = 'claude-code' | 'claude-desktop' | 'cursor' | 'vscode' | 'other';
const CLIENTS: { id: Client; label: string }[] = [
  { id: 'claude-code', label: 'Claude Code' }, { id: 'claude-desktop', label: 'Claude Desktop' },
  { id: 'cursor', label: 'Cursor' }, { id: 'vscode', label: 'VS Code' }, { id: 'other', label: 'Other' },
];

const origin = () => (API_URL || window.location.origin).replace(/\/$/, '');

function snippet(c: Client, url: string, token: string): { where: string; code: string; lang: 'sh' | 'json' | 'text' } {
  switch (c) {
    case 'claude-code':
      return { where: 'Run in a terminal. Add --scope user to have it in every project.', lang: 'sh', code: `claude mcp add --transport http ezpipeline ${url} \\\n  --header "Authorization: Bearer ${token}"` };
    case 'claude-desktop':
      return {
        where: 'Settings › Developer › Edit Config (claude_desktop_config.json), then restart Claude Desktop. It needs Node.js for npx.', lang: 'json',
        code: JSON.stringify({ mcpServers: { ezpipeline: { command: 'npx', args: ['-y', 'mcp-remote', url, '--header', 'Authorization:${EZP_AUTH}'], env: { EZP_AUTH: `Bearer ${token}` } } } }, null, 2),
      };
    case 'cursor':
      return { where: '~/.cursor/mcp.json (every project) or .cursor/mcp.json (this one).', lang: 'json', code: JSON.stringify({ mcpServers: { ezpipeline: { url, headers: { Authorization: `Bearer ${token}` } } } }, null, 2) };
    case 'vscode':
      return { where: '.vscode/mcp.json in the workspace, or MCP: Add Server… › HTTP.', lang: 'json', code: JSON.stringify({ servers: { ezpipeline: { type: 'http', url, headers: { Authorization: `Bearer ${token}` } } } }, null, 2) };
    default:
      return { where: 'Any MCP client that speaks Streamable HTTP. The server is stateless: POST only, no session.', lang: 'text', code: `URL     ${url}\nHeader  Authorization: Bearer ${token}` };
  }
}

export default function Agents() {
  const toast = useToast();
  const { confirm } = useConfirm();
  const [name, setName] = useState('Claude Code');
  const [days, setDays] = useState('90');
  const [stage, setStage] = useState<'name' | 'perms'>('name');
  const [data, setData] = useState<GrantData | null>(null);
  const [grant, setGrant] = useState<Grant | null>(null);
  const [busy, setBusy] = useState(false);
  const [made, setMade] = useState<{ token: string; record: Tok } | null>(null);
  const [editing, setEditing] = useState<Tok | null>(null);
  const [client, setClient] = useState<Client>('claude-code');
  const [test, setTest] = useState<{ state: 'idle' | 'busy' | 'ok' | 'fail'; text?: string }>({ state: 'idle' });
  const [tokens, setTokens] = useState<Tok[] | null>(null);
  const url = `${origin()}/api/mcp`;
  const local = /\/\/(localhost|127\.0\.0\.1|\[::1\])[:/]/.test(url);

  const loadTokens = () => api<{ tokens: Tok[] } & GrantData>('/me/tokens').then((r) => {
    setTokens(r.tokens);
    setData({ areas: r.areas, presets: r.presets });
    // Read only to start: an agent should be given more on purpose.
    setGrant((g) => g ?? r.presets.find((p) => p.id === 'read')!.grant);
  }).catch(() => setTokens([]));
  useEffect(() => { void loadTokens(); }, []);

  const make = async () => {
    setBusy(true);
    try {
      const r = await api<{ token: string; record: Tok }>('/me/tokens', { method: 'POST', body: { name: name.trim(), grant, days: days === 'never' ? null : Number(days) } });
      setMade({ token: r.token, record: r.record });
      setTest({ state: 'idle' });
      void loadTokens();
    } catch (e) { toast.error('Could not make the token', { description: (e as Error).message }); }
    setBusy(false);
  };

  const shown = useMemo(() => snippet(client, url, made?.token ?? 'ezp_…'), [client, url, made]);

  // The same two calls an agent makes first: initialize, then tools/list.
  const runTest = async () => {
    if (!made) return;
    setTest({ state: 'busy' });
    const call = async (body: unknown) => {
      const r = await fetch(url, { method: 'POST', headers: { Authorization: `Bearer ${made.token}`, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, body: JSON.stringify(body) });
      const t = await r.text();
      if (!r.ok) throw new Error((() => { try { const j = JSON.parse(t); return j.error?.message ?? j.message ?? j.error ?? `${r.status}`; } catch { return `${r.status} ${r.statusText}`; } })());
      return JSON.parse(t);
    };
    try {
      await call({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'ezpipeline-settings-test', version: '1' } } });
      const list = await call({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });
      const who = await call({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'whoami', arguments: {} } });
      const me = (() => { try { return JSON.parse(who.result?.content?.[0]?.text ?? '{}'); } catch { return {}; } })();
      setTest({ state: 'ok', text: `Connected as ${me.username ?? 'you'} · ${list.result?.tools?.length ?? 0} tools it may use` });
    } catch (e) { setTest({ state: 'fail', text: (e as Error).message }); }
  };

  const revoke = async (t: Tok) => {
    if (!(await confirm({ title: `Revoke “${t.name}”?`, message: 'The agent using it is cut off at once.', confirmText: 'Revoke', isDangerous: true }))) return;
    try { await api(`/me/tokens/${t.id}`, { method: 'DELETE' }); void loadTokens(); if (made && t.id === made.record.id) { setMade(null); setStage('name'); } }
    catch (e) { toast.error((e as Error).message); }
  };

  return (
    <>
      <PageHead title="Connect an agent" lede={<>Let Claude Code, Claude Desktop, Cursor or any MCP client see and run your pipelines. It acts as you, through a token that can do what you can, or less.</>} />

      <ol className="flex flex-col gap-3">
        <Step n={1} title="Name it" done={stage === 'perms' || !!made}
          aside={stage === 'perms' && !made ? <Button size="sm" variant="ghost" onClick={() => setStage('name')}>Change</Button> : made ? <Button size="sm" variant="ghost" onClick={() => { setMade(null); setStage('name'); setTest({ state: 'idle' }); }}>Make another</Button> : undefined}>
          {stage === 'name' && !made ? (
            <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); if (name.trim()) setStage('perms'); }}>
              <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_180px]">
                <Field label="Name" hint="Which agent, on which machine: revoke one without the rest."><Input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} /></Field>
                <Field label="Expires">
                  <Select value={days} onChange={(e) => setDays(e.target.value)}>{EXPIRY.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select>
                </Field>
              </div>
              <div><Button type="submit" variant="primary" disabled={!name.trim()}>Next: what it may do</Button></div>
            </form>
          ) : (
            <p className="text-[13px] text-fg-2"><b className="font-medium text-fg">{made?.record.name ?? name}</b> · {expiryLabel(days)}</p>
          )}
        </Step>

        <Step n={2} title="What it may do" done={!!made} dim={stage === 'name' && !made}
          aside={made && data ? <Button size="sm" variant="ghost" icon={<SlidersHorizontal className="size-3.5" />} onClick={() => setEditing(made.record)}>Change</Button> : undefined}>
          {made && data ? <GrantChips grant={made.record.grant} data={data} />
            : stage === 'perms' && data && grant ? (
              <div className="flex flex-col gap-4">
                <PermissionPicker data={data} value={grant} onChange={setGrant} />
                <div className="flex items-center gap-2">
                  <Button variant="ghost" onClick={() => setStage('name')}>Back</Button>
                  <span className="flex-1" />
                  <Button variant="primary" icon={<KeyRound className="size-4" />} loading={busy} onClick={() => void make()}>Make the token</Button>
                </div>
              </div>
            ) : <p className="text-[12.5px] text-fg-3">Choose, area by area, what it may see and change. It starts at Read only.</p>}
        </Step>

        <Step n={3} title="Add it to your agent" done={false} dim={!made}>
          <Tabs value={client} onChange={setClient} items={CLIENTS.map((c) => ({ id: c.id, label: c.label }))} />
          <p className="mt-3 text-[12.5px] text-fg-3">{shown.where}</p>
          <div className="relative mt-2">
            <pre className={cx('overflow-x-auto rounded-box border border-line bg-log-bg p-3.5 pr-24 font-mono text-[12.5px] leading-relaxed text-log-fg', !made && 'select-none opacity-60')}>{shown.code}</pre>
            <Button size="sm" className="absolute right-2 top-2" icon={<Copy className="size-3.5" />} disabled={!made}
              onClick={() => { void navigator.clipboard.writeText(shown.code); toast.success('Copied', { description: 'It has the token in it: paste it straight into the agent.' }); }}>Copy</Button>
          </div>
          {made && <p className="mt-2 text-[12px] text-warn">The token is shown here once. Copy what you need before you leave this page.</p>}
          {local && <p className="mt-2 text-[12px] text-fg-3">This address is this computer, so it works for agents running here. For one elsewhere, use the address people reach EZPipeline at.</p>}
        </Step>

        <Step n={4} title="Test the connection" done={test.state === 'ok'} dim={!made}>
          <div className="flex flex-wrap items-center gap-3">
            <Button icon={<PlugZap className="size-4" />} loading={test.state === 'busy'} disabled={!made} onClick={() => void runTest()}>Test it</Button>
            {test.state === 'ok' && <span className="inline-flex items-center gap-1.5 text-[13px] text-primary-hi"><CheckCircle2 className="size-4" />{test.text}</span>}
            {test.state === 'fail' && <span className="inline-flex items-center gap-1.5 text-[13px] text-fail"><XCircle className="size-4" />{test.text}</span>}
          </div>
          <p className="mt-2 text-[12.5px] text-fg-3">Then ask your agent something like &ldquo;Which EZPipeline runs failed today, and why?&rdquo;</p>
        </Step>
      </ol>

      <section className="mt-6">
        <h2 className="mb-2 text-[14px] font-semibold">Your tokens</h2>
        <p className="mb-3 text-[12.5px] text-fg-3">Agents and scripts use these. Each call is in the audit log under your name.</p>
        {tokens == null ? <Skeleton className="h-20 w-full" /> : tokens.length === 0 ? <p className="text-[13px] text-fg-3">None yet.</p> : (
          <ul className="overflow-hidden rounded-box border border-line">
            {tokens.map((t) => (
              <li key={t.id} className="flex items-center gap-3 border-t border-line px-3.5 py-2.5 first:border-t-0">
                <Bot className="size-4 shrink-0 text-fg-3" />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[13.5px] font-medium">{t.name} <span className="font-mono text-[12px] font-normal text-fg-3">…{t.last4}</span></div>
                  <div className="text-[12px] text-fg-3">{data ? grantSummary(t.grant, data) : ''} · used {ago(t.lastUsedAt, 'never').toLowerCase()}</div>
                </div>
                <Button size="sm" variant="ghost" icon={<SlidersHorizontal className="size-3.5" />} onClick={() => setEditing(t)} disabled={!data}><span className="max-sm:hidden">Edit what it may do</span></Button>
                <Button size="sm" variant="ghost" icon={<Trash2 className="size-3.5" />} onClick={() => void revoke(t)}>Revoke</Button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <EditGrantModal token={editing} data={data} onClose={() => setEditing(null)}
        onSaved={(rec) => { setTokens((ts) => ts?.map((x) => (x.id === rec.id ? rec : x)) ?? null); if (made && made.record.id === rec.id) setMade({ ...made, record: rec }); setEditing(null); setTest({ state: 'idle' }); }} />
    </>
  );
}

function Step({ n, title, done, dim, aside, children }: { n: number; title: string; done: boolean; dim?: boolean; aside?: React.ReactNode; children: React.ReactNode }) {
  return (
    <li className={cx('rounded-card border border-line bg-surface p-4 transition-opacity', dim && 'opacity-60')}>
      <h3 className="mb-3 flex items-center gap-2.5 text-[14px] font-semibold">
        <span className={cx('grid size-6 place-items-center rounded-full font-mono text-[12px]', done ? 'bg-primary text-primary-ink' : 'border border-line-2 text-fg-2')}>{done ? <Check className="size-3.5" /> : n}</span>
        <span className="flex-1">{title}</span>
        {aside}
      </h3>
      {children}
    </li>
  );
}
