/**
 * Settings › Webhooks (design f200; server: services/webhooks.ts). Addresses EZPipeline posts
 * to when one of your runs starts, waits at a gate, or finishes, signed with each one's
 * secret. Yours, like a token: they hear only about pipelines you may see. One an agent made
 * with its token says so, and goes when that token is revoked. Under each, its last
 * deliveries: what was sent, what came back, and when it is tried again.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronDown, ChevronRight, Copy, KeyRound, Pencil, Plus, RotateCcw, Send, Trash2, Webhook } from 'lucide-react';
import { formatDistanceToNowStrict } from 'date-fns';
import { api } from '../../lib/api';
import { ago, toDate } from '../../lib/format';
import { useToast } from '../../contexts/ToastContext';
import { useConfirm } from '../../contexts/ConfirmationContext';
import { PageHead } from '../../components/settings/kit';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Field, Input } from '../../components/ui/Field';
import { Modal } from '../../components/ui/Modal';
import { Segmented } from '../../components/ui/Tabs';
import { Checkbox, Switch } from '../../components/ui/Toggle';
import { Banner, EmptyState, Skeleton } from '../../components/ui/Feedback';
import { cx } from '../../components/ui/cx';

interface Delivery {
  id: string; event: string; runId: string | null;
  run: { pipeline: string; pipelineId: string; number: number; status: string; commit: string | null; waitingAt?: { step: string; kind: string } | null } | null;
  createdAt: string; state: 'pending' | 'delivered' | 'failed'; attempts: number; nextAt: string | null; lastAt: string | null;
  status: number | null; error: string | null; ms: number | null;
}
interface Hook {
  id: number; url: string; events: string[]; pipelines: string[] | null; enabled: boolean; createdAt: string;
  madeBy: { tokenId: number; name: string | null; last4: string | null } | null; last: Delivery | null;
}
interface EventInfo { id: string; label: string; desc: string }
interface Target { id: string; appName: string; group?: string }

const SHORT: Record<string, string> = { 'run.finished': 'Finished', 'run.waiting_approval': 'Waiting at a gate', 'run.started': 'Started' };
const until = (at: string | null) => (at ? formatDistanceToNowStrict(toDate(at)) : '');

export default function Webhooks() {
  const toast = useToast();
  const { confirm } = useConfirm();
  const [hooks, setHooks] = useState<Hook[] | null>(null);
  const [events, setEvents] = useState<EventInfo[]>([]);
  const [targets, setTargets] = useState<Target[]>([]);
  const [editing, setEditing] = useState<Hook | 'new' | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  const [testing, setTesting] = useState<number | null>(null);

  const load = useCallback(async () => {
    const r = await api<{ webhooks: Hook[]; events: EventInfo[] }>('/me/webhooks');
    setHooks(r.webhooks); setEvents(r.events);
  }, []);
  useEffect(() => {
    load().catch(() => setHooks([]));
    api<{ targets: Target[] }>('/targets').then((r) => setTargets(r.targets)).catch(() => {});
  }, [load]);
  const names = useMemo(() => new Map(targets.map((t) => [t.id, t.appName || t.id])), [targets]);
  const put = (h: Hook) => setHooks((hs) => (hs?.some((x) => x.id === h.id) ? hs.map((x) => (x.id === h.id ? h : x)) : [h, ...(hs ?? [])]));

  const toggle = async (h: Hook, on: boolean) => {
    put({ ...h, enabled: on });
    try { put((await api<{ webhook: Hook }>(`/me/webhooks/${h.id}`, { method: 'PATCH', body: { enabled: on } })).webhook); }
    catch (e) { put(h); toast.error((e as Error).message); }
  };
  const test = async (h: Hook) => {
    setTesting(h.id);
    try {
      const { delivery: d } = await api<{ delivery: Delivery }>(`/me/webhooks/${h.id}/test`, { method: 'POST' });
      if (d.state === 'delivered') toast.success(`It answered ${d.status} in ${d.ms} ms`);
      else toast.error(`Not delivered: ${d.error ?? d.status}`);
      await load();
    } catch (e) { toast.error((e as Error).message); } finally { setTesting(null); }
  };
  const remove = async (h: Hook) => {
    if (!(await confirm({ title: 'Delete this webhook?', message: `${h.url} hears nothing more from EZPipeline, and its deliveries go with it.`, confirmText: 'Delete', isDangerous: true }))) return;
    try { await api(`/me/webhooks/${h.id}`, { method: 'DELETE' }); setHooks((hs) => hs?.filter((x) => x.id !== h.id) ?? null); }
    catch (e) { toast.error((e as Error).message); }
  };
  const which = (h: Hook) => (h.pipelines ? `${h.pipelines.length === 1 ? names.get(h.pipelines[0]) ?? h.pipelines[0] : `${h.pipelines.length} pipelines`}` : 'Every pipeline you may see');

  return (
    <>
      <PageHead title="Webhooks" lede="EZPipeline posts to these addresses when a run starts, waits at a gate, or finishes, signed so the receiver knows it came from here. They hear only about pipelines you may see."
        action={<Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setEditing('new')} disabled={!events.length}>Add a webhook</Button>} />

      {hooks == null ? <Skeleton className="h-32 w-full" /> : hooks.length === 0 ? (
        <EmptyState icon={<Webhook />} title="No webhooks yet" className="rounded-card border border-line !py-10">
          Add one to tell another app, a chat or your own script when a run finishes or waits for you. An agent can add its own with its token.
        </EmptyState>
      ) : (
        <ul className="flex flex-col gap-3">
          {hooks.map((h) => (
            <li key={h.id} className="overflow-hidden rounded-card border border-line bg-surface">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3">
                <Switch checked={h.enabled} onChange={(on) => void toggle(h, on)} ariaLabel={`Send to ${h.url}`} />
                <div className="flex min-w-0 flex-1 basis-[240px] flex-col gap-1">
                  <span className="truncate font-mono text-[13px] text-fg" title={h.url}>{h.url}</span>
                  <span className="flex flex-wrap items-center gap-1.5 text-[12.5px] text-fg-3">
                    {h.events.map((e) => <Badge key={e}>{SHORT[e] ?? e}</Badge>)}
                    <span>· {which(h)}</span>
                    <span>· {h.madeBy ? <>made by the token <b className="font-medium text-fg-2">{h.madeBy.name ?? `ezp_…${h.madeBy.last4}`}</b></> : 'made here'}</span>
                    {!h.enabled && <span>· off</span>}
                  </span>
                </div>
                <LastSeen d={h.last} />
                <div className="flex flex-wrap gap-0.5">
                  <Button size="sm" variant="ghost" icon={<Send className="size-3.5" />} loading={testing === h.id} onClick={() => void test(h)}>Send a test</Button>
                  <Button size="sm" variant="ghost" icon={<Pencil className="size-3.5" />} onClick={() => setEditing(h)}>Edit</Button>
                  <Button size="sm" variant="ghost" className="text-fail" icon={<Trash2 className="size-3.5" />} onClick={() => void remove(h)}>Delete</Button>
                </div>
              </div>
              <button type="button" onClick={() => setOpen(open === h.id ? null : h.id)} aria-expanded={open === h.id}
                className="flex w-full items-center gap-1.5 border-t border-line bg-bg-2 px-4 py-2 text-left text-[12.5px] font-medium text-fg-2 hover:text-fg">
                {open === h.id ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}Last deliveries
                <span className="flex-1" /><span className="font-normal text-fg-3">kept for 7 days, the last 50</span>
              </button>
              {open === h.id && <Deliveries hook={h} onChanged={() => void load()} />}
            </li>
          ))}
        </ul>
      )}
      <p className="mt-3 text-[13px] text-fg-3">
        Check each one: the <code className="font-mono text-fg-2">X-EZP-Signature</code> header is <code className="font-mono text-fg-2">sha256=</code> and the HMAC-SHA256 of the body with its secret. <Link to="/docs/webhooks" className="text-primary-hi hover:underline">How to check it</Link>
      </p>

      {editing && <HookModal hook={editing === 'new' ? null : editing} events={events} targets={targets} onClose={() => setEditing(null)} onSaved={put} />}
    </>
  );
}

/** The last delivery, in a few words, by the webhook's address. */
function LastSeen({ d }: { d: Delivery | null }) {
  if (!d) return <span className="whitespace-nowrap text-[12.5px] text-fg-3">No deliveries yet</span>;
  const when = ago(d.lastAt ?? d.createdAt).toLowerCase();
  if (d.state === 'delivered') return <span className="whitespace-nowrap text-[12.5px] text-primary-hi">● {d.status} · {when}</span>;
  if (d.state === 'pending') return <span className="whitespace-nowrap text-[12.5px] text-warn" title={d.error ?? undefined}>● {d.attempts ? `Trying again in ${until(d.nextAt)}` : 'Sending'}</span>;
  return <span className="max-w-[220px] truncate whitespace-nowrap text-[12.5px] text-fail" title={d.error ?? undefined}>● {d.error ?? d.status} · {when}</span>;
}

function Deliveries({ hook, onChanged }: { hook: Hook; onChanged: () => void }) {
  const toast = useToast();
  const [list, setList] = useState<Delivery[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const load = useCallback(() => api<{ deliveries: Delivery[] }>(`/me/webhooks/${hook.id}/deliveries`).then((r) => setList(r.deliveries)).catch(() => setList([])), [hook.id]);
  // While something is still being tried, look again now and then.
  useEffect(() => { void load(); }, [load, hook.last?.id, hook.last?.state]);
  useEffect(() => {
    if (!list?.some((d) => d.state === 'pending')) return;
    const t = setInterval(() => void load(), 10_000);
    return () => clearInterval(t);
  }, [list, load]);

  const again = async (d: Delivery) => {
    setBusy(d.id);
    try {
      const r = await api<{ delivery: Delivery }>(`/me/webhooks/${hook.id}/deliveries/${d.id}/redeliver`, { method: 'POST' });
      if (r.delivery.state === 'delivered') toast.success(`Delivered: ${r.delivery.status}`); else toast.error(`Not delivered: ${r.delivery.error ?? r.delivery.status}`);
      await load(); onChanged();
    } catch (e) { toast.error((e as Error).message); } finally { setBusy(null); }
  };

  if (list == null) return <div className="border-t border-line bg-bg-2 px-4 py-3"><Skeleton className="h-16 w-full" /></div>;
  if (!list.length) return <p className="border-t border-line bg-bg-2 px-4 py-4 text-[13px] text-fg-3">Nothing sent yet. Send a test, or wait for a run.</p>;
  const th = 'px-4 py-2 font-normal';
  return (
    <div className="overflow-x-auto border-t border-line bg-bg-2">
      <table className="w-full min-w-[680px] text-left text-[13px]">
        <thead className="font-mono text-[11px] uppercase tracking-[0.06em] text-fg-3"><tr><th className={th}>When</th><th className={th}>Event</th><th className={th}>Run</th><th className={th}>Answer</th><th className={th}>Tries</th><th /></tr></thead>
        <tbody>
          {list.map((d) => (
            <tr key={d.id} className="border-t border-line align-middle">
              <td className="whitespace-nowrap px-4 py-2 text-fg-2" title={toDate(d.createdAt).toLocaleString()}>{ago(d.createdAt)}</td>
              <td className="px-4 py-2 font-mono text-[12px] text-fg-2">{d.event}</td>
              <td className="px-4 py-2">
                {d.run && d.runId ? (
                  <>
                    <Link to={`/runs/${d.runId}`} className="block font-medium text-fg hover:underline">{d.run.pipeline} #{d.run.number}</Link>
                    <span className="block text-[12px] text-fg-3">{d.run.waitingAt ? `at ${d.run.waitingAt.step}` : `${d.run.status}${d.run.commit ? ` · ${d.run.commit.slice(0, 7)}` : ''}`}</span>
                  </>
                ) : <span className="text-fg-3">A test</span>}
              </td>
              <td className="px-4 py-2">
                {d.status != null && d.status >= 200 && d.status < 300
                  ? <span><span className="font-mono text-[12px] font-semibold text-primary-hi">{d.status}</span> <span className="text-fg-3">in {d.ms} ms</span></span>
                  : <span className={cx('block', d.state === 'pending' ? 'text-warn' : 'text-fail')}>{d.error ?? (d.attempts ? d.status : 'Not sent yet')}</span>}
                {d.state === 'pending' && d.attempts > 0 && <span className="block text-[12px] text-fg-3">next try in {until(d.nextAt)}</span>}
                {d.state === 'failed' && d.event !== 'ping' && d.attempts > 1 && <span className="block text-[12px] text-fg-3">gave up after an hour</span>}
              </td>
              <td className="px-4 py-2 text-fg-2">{d.attempts}</td>
              <td className="px-4 py-2 text-right">
                {d.state !== 'delivered' && d.event !== 'ping' && <Button size="sm" variant="ghost" icon={<RotateCcw className="size-3.5" />} loading={busy === d.id} onClick={() => void again(d)}>Send again</Button>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Add one, or change one: where it posts, when, and about which pipelines. A new one shows its secret, once. */
function HookModal({ hook, events, targets, onClose, onSaved }: { hook: Hook | null; events: EventInfo[]; targets: Target[]; onClose: () => void; onSaved: (h: Hook) => void }) {
  const toast = useToast();
  const { confirm } = useConfirm();
  const [url, setUrl] = useState(hook?.url ?? '');
  const [on, setOn] = useState<string[]>(hook?.events ?? ['run.finished', 'run.waiting_approval']);
  const [scope, setScope] = useState<'all' | 'some'>(hook?.pipelines ? 'some' : 'all');
  const [picked, setPicked] = useState<string[]>(hook?.pipelines ?? []);
  const [find, setFind] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [secret, setSecret] = useState<string | null>(null);
  const [saved, setSaved] = useState<Hook | null>(hook);
  const [testing, setTesting] = useState(false);

  const shown = useMemo(() => {
    const q = find.trim().toLowerCase();
    return [...targets].filter((t) => !q || `${t.appName} ${t.group ?? ''} ${t.id}`.toLowerCase().includes(q))
      .sort((a, b) => `${a.group ?? ''}/${a.appName}`.localeCompare(`${b.group ?? ''}/${b.appName}`));
  }, [targets, find]);

  const save = async () => {
    setBusy(true); setErr(null);
    const body = { url, events: on, pipelines: scope === 'all' ? null : picked };
    try {
      if (hook) {
        const r = await api<{ webhook: Hook }>(`/me/webhooks/${hook.id}`, { method: 'PATCH', body });
        onSaved(r.webhook); toast.success('Saved'); onClose();
      } else {
        const r = await api<{ webhook: Hook; secret: string }>('/me/webhooks', { method: 'POST', body });
        onSaved(r.webhook); setSaved(r.webhook); setSecret(r.secret);
      }
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const rotate = async () => {
    if (!hook) return;
    if (!(await confirm({ title: 'Make a new secret?', message: 'The old one stops at once: the receiver needs the new one before it can check what is sent.', confirmText: 'New secret', isDangerous: true }))) return;
    setBusy(true); setErr(null);
    try {
      const r = await api<{ webhook: Hook; secret: string }>(`/me/webhooks/${hook.id}`, { method: 'PATCH', body: { newSecret: true } });
      onSaved(r.webhook); setSaved(r.webhook); setSecret(r.secret);
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const test = async () => {
    if (!saved) return;
    setTesting(true);
    try {
      const { delivery: d } = await api<{ delivery: Delivery }>(`/me/webhooks/${saved.id}/test`, { method: 'POST' });
      if (d.state === 'delivered') toast.success(`It answered ${d.status} in ${d.ms} ms`); else toast.error(`Not delivered: ${d.error ?? d.status}`);
      onSaved({ ...saved, last: d });
    } catch (e) { toast.error((e as Error).message); } finally { setTesting(false); }
  };

  const ready = url.trim() && on.length && (scope === 'all' || picked.length);
  const footer = secret ? (
    <><Button icon={<Send className="size-4" />} loading={testing} onClick={() => void test()}>Send a test</Button><Button variant="primary" onClick={onClose}>Done</Button></>
  ) : (
    <>
      {hook && <Button variant="ghost" icon={<KeyRound className="size-4" />} onClick={() => void rotate()} disabled={busy}>New secret</Button>}
      <span className="flex-1" />
      <Button variant="ghost" onClick={onClose}>Cancel</Button>
      <Button variant="primary" loading={busy} disabled={!ready} onClick={() => void save()}>{hook ? 'Save' : 'Add it'}</Button>
    </>
  );

  return (
    <Modal open onClose={onClose} title={hook ? 'Edit the webhook' : 'Add a webhook'} busy={busy} dirty={!secret && url !== (hook?.url ?? '')} footer={footer}>
      {secret ? (
        <div className="mt-1">
          <Banner tone="ok" title={hook ? 'A new secret. Copy it now' : 'It is added. Copy its secret now'}>
            <p>It is shown once. The receiver uses it to check each delivery came from here.</p>
            <div className="mt-2 flex items-center gap-2">
              <code className="min-w-0 flex-1 truncate rounded-ctl border border-line-2 bg-bg-2 px-2.5 py-1.5 font-mono text-[12.5px] text-fg">{secret}</code>
              <Button size="sm" icon={<Copy className="size-3.5" />} onClick={() => { void navigator.clipboard.writeText(secret); toast.success('Copied'); }}>Copy</Button>
            </div>
          </Banner>
          <p className="mt-3 text-[12.5px] text-fg-3">Lost it? Edit › New secret makes another; the old one stops at once.</p>
        </div>
      ) : (
        <form className="flex flex-col gap-5" onSubmit={(e) => { e.preventDefault(); if (ready) void save(); }}>
          <Field label="Address" hint="http or https. EZPipeline posts JSON to it. On the same computer as the desktop app, use host.docker.internal rather than localhost when EZPipeline runs in a container.">
            <Input mono autoFocus value={url} maxLength={2000} placeholder="https://example.com/hooks/ezpipeline" onChange={(e) => setUrl(e.target.value)} />
          </Field>
          <fieldset className="flex flex-col gap-2.5">
            <legend className="mb-2 text-[13px] font-medium text-fg-2">Tell it when a run</legend>
            {events.map((e) => (
              <Checkbox key={e.id} checked={on.includes(e.id)} onChange={(c) => setOn((xs) => (c ? [...xs, e.id] : xs.filter((x) => x !== e.id)))}
                label={e.label} hint={<>{e.desc}: <code className="font-mono">{e.id}</code></>} />
            ))}
          </fieldset>
          <div>
            <div className="mb-2 text-[13px] font-medium text-fg-2">Pipelines</div>
            <Segmented label="Pipelines" value={scope} onChange={setScope} items={[{ id: 'all', label: 'Every pipeline I may see' }, { id: 'some', label: 'Only these' }]} />
            {scope === 'some' && (
              <div className="mt-3 rounded-box border border-line">
                <div className="border-b border-line p-2"><Input value={find} placeholder="Find a pipeline" onChange={(e) => setFind(e.target.value)} /></div>
                <div className="flex max-h-56 flex-col gap-1 overflow-y-auto p-3">
                  {shown.length ? shown.map((t) => (
                    <Checkbox key={t.id} checked={picked.includes(t.id)} onChange={(c) => setPicked((xs) => (c ? [...xs, t.id] : xs.filter((x) => x !== t.id)))}
                      label={t.appName || t.id} hint={t.group || undefined} />
                  )) : <p className="text-[13px] text-fg-3">No pipeline matches.</p>}
                </div>
                <p className="border-t border-line px-3 py-2 text-[12px] text-fg-3">{picked.length} chosen</p>
              </div>
            )}
          </div>
          {err && <Banner tone="fail">{err}</Banner>}
        </form>
      )}
    </Modal>
  );
}
