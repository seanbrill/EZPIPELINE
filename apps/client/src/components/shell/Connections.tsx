/**
 * Connections (2.1.0, design f185), drawn only inside a desktop app that has them.
 *
 *   ConnectionsTag      the tag at the top right: what this window shows, with a dot (green:
 *                       it answers; amber: something waits for you; grey: it cannot be
 *                       reached). Its menu switches (⌘1 to ⌘9 too, from the app's menu),
 *                       adds and manages.
 *   DesktopConnections  mounted once: keeps the list fresh, and draws Manage connections
 *                       (rename, reorder, which opens at launch, keep this computer running
 *                       behind, remove, add) when the tag, ⌘K or the app's menu asks.
 *
 * Each connection keeps its own sign-in (each address has its own storage), so switching
 * needs none. A server elsewhere says what runs and waits there only while it is shown;
 * the app keeps that a while after (main.mjs, connectionsView).
 */
import { useEffect, useRef, useState } from 'react';
import type { DragEvent, KeyboardEvent } from 'react';
import { Check, ChevronDown, Cloud, GripVertical, Laptop, Pin, Plus, Settings2, Trash2, TriangleAlert } from 'lucide-react';
import type { Connection, ConnectionsView, ProbeResult } from '../../lib/desktop';
import { bridge, connectionLine, openConnections, OPEN, put, refreshConnections, shortcut, switchConnection, tagTone, useConnections, type Tone } from '../../lib/connections';
import { Button, IconButton } from '../ui/Button';
import { Input } from '../ui/Field';
import { Menu, type MenuEntry } from '../ui/Menu';
import { Modal } from '../ui/Modal';
import { Switch } from '../ui/Toggle';
import { cx } from '../ui/cx';

const DOT: Record<Tone, string> = { ok: 'bg-primary', warn: 'bg-warn', off: 'bg-fg-3' };

function Tile({ kind, className }: { kind: Connection['kind']; className?: string }) {
  return (
    <span className={cx('grid size-8 shrink-0 place-items-center rounded-[8px] border border-line-2 bg-bg-2 text-fg-2 [&>svg]:size-4', className)}>
      {kind === 'local' ? <Laptop /> : <Cloud />}
    </span>
  );
}

/**
 * The tag at the top right (f185 ①②). `fallback` names what is shown until the app has said
 * (2.0's "where"); `bar`: drawn in the Mac title bar, so it is a hole in the drag region.
 */
export function ConnectionsTag({ fallback, bar }: { fallback?: string | null; bar?: boolean }) {
  const view = useConnections();
  if (!bridge) return null;
  const cur = view?.list.find((c) => c.id === view.current);
  const label = cur?.label ?? fallback ?? 'Connections';
  const tone = tagTone(view);
  const items: MenuEntry[] = [
    { heading: 'Connections' },
    ...(view?.list ?? []).map((c, i): MenuEntry => {
      const here = c.id === view?.current;
      return {
        label: c.label, text: c.label, description: connectionLine(c, view?.keepLocal ?? true),
        icon: <Tile kind={c.kind} />,
        hint: here ? <Check className="size-4 text-primary-hi" aria-label="Shown now" />
          : c.waiting ? <span className="grid h-[18px] min-w-[18px] place-items-center rounded-full bg-warn px-1 text-[10.5px] font-bold text-bg" aria-label={`${c.waiting} waiting for you`}>{c.waiting}</span>
            : !c.reachable ? <span className="block size-1.5 rounded-full bg-fg-3" aria-label="Not reachable" /> : undefined,
        shortcut: shortcut(i),
        onSelect: () => { if (!here) switchConnection(c.id); },
      };
    }),
    { separator: true },
    { label: 'Add a connection…', icon: <Plus />, onSelect: () => openConnections(true) },
    { label: 'Manage connections…', icon: <Settings2 />, onSelect: () => openConnections() },
  ];
  return (
    <Menu width={372} align="end" title="Connections" items={items}
      trigger={
        <button type="button" aria-label={`Connections: ${label}`} onClick={refreshConnections}
          className={cx(
            'inline-flex max-w-[260px] items-center gap-1.5 border border-line-2 font-mono text-fg-2 outline-none transition-colors hover:border-line-3 hover:bg-surface-3 hover:text-fg focus-visible:ring-2 focus-visible:ring-primary/50 aria-expanded:bg-surface-3 aria-expanded:text-fg',
            bar ? 'h-[24px] rounded-[6px] px-2 text-[11.5px] [-webkit-app-region:no-drag]' : 'h-9 rounded-ctl px-3 text-[12.5px]',
          )}>
          <span className={cx('size-1.5 shrink-0 rounded-full', DOT[tone])} />
          <span className="truncate">{label}</span>
          <ChevronDown className="size-3.5 shrink-0 text-fg-3" />
        </button>
      } />
  );
}

/** Mounted once, inside the app: keeps the list fresh and draws Manage connections. */
export function DesktopConnections() {
  const [open, setOpen] = useState<{ add: boolean } | null>(null);
  useEffect(() => {
    if (!bridge) return;
    refreshConnections();
    const get = () => { if (document.visibilityState === 'visible') refreshConnections(); };
    const t = window.setInterval(get, 20_000);
    window.addEventListener('focus', get);
    const onOpen = (e: Event) => setOpen({ add: !!(e as CustomEvent<{ add?: boolean }>).detail?.add });
    window.addEventListener(OPEN, onOpen);
    const off = bridge.onOpen((o) => setOpen({ add: !!o?.add }));
    return () => { window.clearInterval(t); window.removeEventListener('focus', get); window.removeEventListener(OPEN, onOpen); off(); };
  }, []);
  if (!bridge) return null;
  return <ManageConnections open={!!open} add={open?.add ?? false} onClose={() => setOpen(null)} />;
}

/** f185 ③: the connections, in order, and a way to add one. */
function ManageConnections({ open, add, onClose }: { open: boolean; add: boolean; onClose: () => void }) {
  const view = useConnections();
  const [dragOrder, setDragOrder] = useState<string[] | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [url, setUrl] = useState('');
  const [probe, setProbe] = useState<ProbeResult | null>(null);
  const [busy, setBusy] = useState<'probe' | 'add' | null>(null);
  const addRef = useRef<HTMLInputElement>(null);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) { setRemoving(null); setUrl(''); setProbe(null); setBusy(null); setDragOrder(null); setDragging(null); }
  }
  useEffect(() => {
    if (!open) return;
    refreshConnections();
    if (add) { const t = window.setTimeout(() => addRef.current?.focus(), 60); return () => window.clearTimeout(t); }
  }, [open, add]);

  const b = bridge;
  if (!b) return null;
  const list = view?.list ?? [];
  const byId = new Map(list.map((c) => [c.id, c]));
  const shown = (dragOrder ?? list.map((c) => c.id)).map((id) => byId.get(id)).filter(Boolean) as Connection[];
  const known = probe?.ok ? list.find((c) => c.id === probe.origin) : undefined;

  const reorder = (ids: string[]) => { void b.order(ids).then(put); };
  const move = (id: string, by: number) => {
    const ids = list.map((c) => c.id);
    const i = ids.indexOf(id), j = i + by;
    if (i < 0 || j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    reorder(ids);
  };
  const onDragOver = (e: DragEvent, over: string) => {
    if (!dragging) return;
    e.preventDefault();
    if (over === dragging) return;
    const ids = [...(dragOrder ?? list.map((c) => c.id))].filter((x) => x !== dragging);
    const at = ids.indexOf(over);
    const before = (dragOrder ?? list.map((c) => c.id)).indexOf(dragging) > (dragOrder ?? list.map((c) => c.id)).indexOf(over);
    ids.splice(before ? at : at + 1, 0, dragging);
    setDragOrder(ids);
  };
  const endDrag = () => {
    if (dragOrder && dragOrder.join('\n') !== list.map((c) => c.id).join('\n')) reorder(dragOrder);
    setDragging(null);
    setDragOrder(null);
  };

  const check = async () => {
    if (!url.trim() || busy) return;
    setBusy('probe');
    setProbe(await b.probe(url).catch(() => ({ ok: false as const, message: 'The app could not check that address.' })));
    setBusy(null);
  };
  const signIn = async () => {
    if (!probe?.ok) return;
    if (known) { switchConnection(known.id); onClose(); return; }
    setBusy('add');
    const p = await b.add(probe.origin).catch(() => ({ ok: false as const, message: 'The app could not add that address.' }));
    // On success the window goes to its sign-in, and this page with it; if it does not, the window is usable again.
    if (!p.ok) { setProbe(p); setBusy(null); } else window.setTimeout(() => setBusy(null), 5000);
  };

  return (
    <Modal open={open} onClose={onClose} title="Connections" size="md" busy={busy === 'add'}
      description="This computer and the servers you have signed in to. Each stays signed in, so switching needs no sign-in.">
      <ul className="flex flex-col gap-2" aria-label="Connections, in order">
        {shown.map((c, i) => (
          <li key={c.id}
            onDragOver={(e) => onDragOver(e, c.id)} onDrop={(e) => { e.preventDefault(); endDrag(); }}
            className={cx('transition-opacity', dragging === c.id && 'opacity-50')}>
            <ConnectionRow c={c} index={i} count={shown.length} view={view!}
              onDragStart={(e) => { setDragging(c.id); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', c.label); }}
              onDragEnd={endDrag} onMove={(by) => move(c.id, by)}
              removing={removing === c.id} onRemove={() => setRemoving(c.id)} onCancelRemove={() => setRemoving(null)} />
            {c.kind === 'local' && (
              <div className="py-3 pl-[83px] pr-3">
                <Switch checked={view?.keepLocal ?? true} onChange={(on) => { void b.keepLocal(on).then(put); }}
                  label="Keep it running while you look at another"
                  description="Schedules, auto deploys and alerts go on, and the menu bar shows its runs. Off: it stops until you come back to it." />
              </div>
            )}
          </li>
        ))}
        {!list.length && view && <li className="rounded-box border border-dashed border-line-2 px-4 py-6 text-center text-[13px] text-fg-3">No connections yet. Add one below.</li>}
      </ul>

      <form className="mt-5" onSubmit={(e) => { e.preventDefault(); void (probe?.ok ? signIn() : check()); }}>
        <label htmlFor="ezp-add-connection" className="mb-2 block font-mono text-[11px] uppercase tracking-[0.08em] text-fg-3">Add a connection</label>
        <div className="flex gap-2">
          <Input id="ezp-add-connection" ref={addRef} mono className="min-w-0 flex-1" value={url} spellCheck={false} autoComplete="off"
            placeholder="https://pipelines.example.com" onChange={(e) => { setUrl(e.target.value); setProbe(null); }} />
          <Button type="submit" variant="primary" loading={busy !== null} disabled={!url.trim()}>
            {probe?.ok ? (known ? 'Switch to it' : 'Sign in') : 'Add'}
          </Button>
        </div>
        {probe && (
          <p role="status" className={cx('mt-2.5 flex items-start gap-2 text-[12.5px] leading-[1.5]', probe.ok ? (probe.secure ? 'text-primary-hi' : 'text-warn') : 'text-fail')}>
            {probe.ok && probe.secure ? <Check className="mt-0.5 size-3.5 shrink-0" /> : <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />}
            <span>
              {!probe.ok ? probe.message
                : known ? `That is ${known.label}, already here.`
                  : `${probe.name === 'EZPipeline' ? 'EZPipeline' : `${probe.name} (EZPipeline)`}${probe.version ? ` ${probe.version}` : ''} answered at ${new URL(probe.origin).host}, over ${probe.secure ? 'HTTPS' : 'plain HTTP, so what you send it can be read on the way'}. Sign in next.`}
            </span>
          </p>
        )}
      </form>
    </Modal>
  );
}

function ConnectionRow({ c, index, count, view, onDragStart, onDragEnd, onMove, removing, onRemove, onCancelRemove }: {
  c: Connection; index: number; count: number; view: ConnectionsView;
  onDragStart: (e: DragEvent) => void; onDragEnd: () => void; onMove: (by: number) => void;
  removing: boolean; onRemove: () => void; onCancelRemove: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const atLaunch = view.launch === c.id;
  const pinned = view.launchChosen === c.id;
  const here = view.current === c.id;
  const onHandleKey = (e: KeyboardEvent) => {
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); onMove(e.key === 'ArrowUp' ? -1 : 1); }
  };
  const sub = c.kind === 'local'
    ? c.how ?? 'On this computer'
    : `${c.url}${c.reachable ? (c.version ? ` · ${c.version}` : '') : ' · not reachable'}`;
  return (
    <div className={cx('rounded-box border bg-surface-2', removing ? 'border-fail-line' : 'border-line')}>
      <div className="flex items-center gap-3 py-2.5 pl-1.5 pr-2.5">
        <button type="button" aria-label={`Move ${c.label} (${index + 1} of ${count}): arrow keys`} disabled={count < 2} onKeyDown={onHandleKey}
          draggable={count > 1} onDragEnd={onDragEnd}
          onDragStart={(e) => { const row = e.currentTarget.closest('li'); if (row) e.dataTransfer.setDragImage(row, 24, 24); onDragStart(e); }}
          className="grid h-8 w-5 shrink-0 cursor-grab place-items-center rounded-[4px] text-fg-3 outline-none hover:text-fg-2 focus-visible:ring-2 focus-visible:ring-primary/50 active:cursor-grabbing disabled:invisible">
          <GripVertical className="size-4" />
        </button>
        <Tile kind={c.kind} />
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-2">
            {c.kind === 'local' ? <b className="truncate text-[14px] font-semibold">{c.label}</b> : <Name c={c} />}
            {here && <span className="shrink-0 rounded-full bg-surface-3 px-1.5 text-[11px] text-fg-3">shown now</span>}
          </div>
          <p className={cx('mt-0.5 truncate text-[12px] text-fg-3', c.kind === 'remote' && 'font-mono')} title={sub}>{sub}</p>
        </div>
        {atLaunch ? (
          <button type="button" aria-pressed={pinned}
            title={pinned ? 'Chosen to open at launch. Click to open the one shown last instead.' : 'Shown last, so it opens at launch. Click to keep it so.'}
            onClick={() => { void bridge?.launch(pinned ? 'last' : c.id).then(put); }}
            className="inline-flex h-[26px] shrink-0 items-center gap-1 rounded-full border border-primary-line bg-primary-soft px-2.5 text-[12px] font-medium text-primary-hi outline-none hover:brightness-110 focus-visible:ring-2 focus-visible:ring-primary/50">
            {pinned && <Pin className="size-3" />}Opens at launch
          </button>
        ) : (
          <Button size="sm" variant="ghost" className="shrink-0" onClick={() => { void bridge?.launch(c.id).then(put); }}>Open at launch</Button>
        )}
        {c.kind === 'remote' && (
          <IconButton size="sm" label={`Remove ${c.label}`} onClick={onRemove} className="shrink-0 text-fg-3 hover:text-fail"><Trash2 className="size-4" /></IconButton>
        )}
      </div>
      {removing && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-fail-line px-3 py-2.5 pl-[83px]">
          <p className="min-w-[220px] flex-1 text-[12.5px] leading-[1.5] text-fg-2">
            Remove <b className="font-semibold text-fg">{c.label}</b>? Its sign-in on this computer goes; nothing changes on {c.host ?? 'the server'}.
            {here && ' The window goes to the next connection.'}
          </p>
          <div className="flex gap-2">
            <Button size="sm" variant="ghost" onClick={onCancelRemove}>Cancel</Button>
            <Button size="sm" variant="danger-solid" loading={busy} onClick={() => { setBusy(true); void bridge?.remove(c.id).then(put).finally(() => setBusy(false)); }}>Remove</Button>
          </div>
        </div>
      )}
    </div>
  );
}

/** A server's name here: click to rename; empty goes back to the server's own. */
function Name({ c }: { c: Connection }) {
  const [editing, setEditing] = useState<string | null>(null);
  const own = c.name && c.name !== 'EZPipeline' ? c.name : c.host ?? c.label;
  const save = () => {
    if (editing === null) return;
    const label = editing.trim();
    setEditing(null);
    if (label !== (c.renamed ? c.label : '')) void bridge?.rename(c.id, label === own ? '' : label).then(put);
  };
  if (editing !== null) {
    return (
      <input autoFocus value={editing} maxLength={60} placeholder={own} aria-label={`Name for ${c.host ?? c.label}`}
        onChange={(e) => setEditing(e.target.value)} onBlur={save}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); save(); } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setEditing(null); } }}
        className="h-7 min-w-0 flex-1 rounded-[4px] border border-line-3 bg-bg-2 px-2 text-[14px] font-semibold text-fg outline-none focus:border-primary" />
    );
  }
  return (
    <button type="button" title="Rename" onClick={() => setEditing(c.renamed ? c.label : '')}
      className="truncate text-left text-[14px] font-semibold text-fg underline decoration-fg-3/60 decoration-dotted underline-offset-4 outline-none hover:decoration-fg-2 focus-visible:ring-2 focus-visible:ring-primary/50">
      {c.label}
    </button>
  );
}
