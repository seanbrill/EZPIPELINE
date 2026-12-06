/**
 * Settings › Admin › Where it runs (2.1.0, designs f183, f184; f198 took in Self-hosting; f201 the
 * computers that run pipelines, Runners.tsx).
 * What this EZPipeline is now (on this computer natively, in a container on Docker or
 * Podman, or a server), and moving it with everything in it: between natively and a
 * container (the desktop app does that), or to a cloud (the self-host wizard), with each
 * deploy the wizard made. Copies kept after a move never run.
 */
import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, Box, Check, Cloud, ExternalLink, Info, Laptop, Server, Trash2, X } from 'lucide-react';
import { api } from '../../lib/api';
import { ago } from '../../lib/format';
import { desktop, type Engine, type EngineInfo, type KeptCopy, type MoveState, type MoveStep, type WhereState } from '../../lib/desktop';
import { PageHead } from '../../components/settings/kit';
import { Button, Spinner } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import { Skeleton } from '../../components/ui/Feedback';
import { cx } from '../../components/ui/cx';
import { useConfirm } from '../../contexts/ConfirmationContext';
import { useLive } from '../../contexts/LiveContext';
import { RunnersSection } from './Runners';

const LABEL = 'font-mono text-[10.5px] font-medium uppercase tracking-[.08em] text-fg-3';
const size = (kb: number) => (kb >= 1024 * 1024 ? `${(kb / 1024 / 1024).toFixed(1)} GB` : `${Math.max(1, Math.round(kb / 1024))} MB`);
const bytes = (b: number) => size(b / 1024);
const mac = desktop?.platform === 'darwin';
const here = mac ? 'this Mac' : 'this computer';
const when = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

function useWhere() {
  const [where, setWhere] = useState<WhereState | null | undefined>(desktop?.where ? undefined : null);
  const [move, setMove] = useState<MoveState | null>(null);
  const reload = useCallback(() => { desktop?.where?.().then((w) => { setWhere(w); if (w) setMove(w.move); }).catch(() => setWhere(null)); }, []);
  useEffect(() => {
    if (!desktop?.where) return;
    reload();
    const off = desktop.move?.onChange((m) => { setMove(m); if (m.phase !== 'moving') reload(); });
    return () => off?.();
  }, [reload]);
  return { where, move, reload };
}

export default function WhereItRuns() {
  const nav = useNavigate();
  const { confirm } = useConfirm();
  const { where, move, reload } = useWhere();
  const [total, setTotal] = useState<number | null>(null);
  const [wizard, setWizard] = useState<{ to: 'native' | 'container'; engine?: Engine } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => { api<{ total: number }>('/system/storage').then((r) => setTotal(r.total)).catch(() => {}); }, []);
  // A move under way (the window reloads while it goes): its steps stay on screen.
  const moving = move?.phase === 'moving';
  const showMove = !!wizard || moving;

  if (where === undefined) return <><PageHead title="Where it runs" /><Skeleton className="h-40 w-full" /></>;
  const local = !!where;
  const inContainer = where?.runtime === 'container';
  const title = !local ? 'A server' : inContainer ? `This computer, in a container (${where.label})` : 'This computer, natively';
  const rows: [string, string | null][] = [
    ['Version', where?.version ?? null],
    ['Address', where?.address ?? window.location.host],
    ['Data', local ? (inContainer ? `The volume ${where.volume}` : where.dataDir) : null],
    ['Image', inContainer ? where.image : null],
    ['Size', total != null ? bytes(total) : null],
  ];

  const removeKept = async (k: KeptCopy) => {
    const what = k.runtime === 'native' ? `its data folder (${k.where})` : `the volume ${k.where} on ${k.label ?? k.engine}`;
    if (!(await confirm({ title: `Delete the copy kept ${k.runtime === 'native' ? 'natively' : 'in a container'}?`, message: `This deletes ${what}: ${size(k.kb)}. The copy that runs is not touched.`, confirmText: 'Delete', isDangerous: true }))) return;
    const r = await desktop?.move?.deleteKept(k.runtime);
    if (r && !r.ok) setError(r.message ?? 'It could not be deleted.');
    reload();
  };

  return (
    <>
      <PageHead title="Where it runs" lede="This EZPipeline, and moving it with everything in it: pipelines, run history, people, tokens, keys and settings." />
      {move?.phase === 'done' && !wizard && <MovedBanner move={move} label={where?.label ?? null} onClose={() => void desktop?.move?.clear()} />}
      {move?.phase === 'failed' && !wizard && <FailedBanner move={move} onAgain={() => setWizard({ to: move.to ?? 'container', engine: move.engine })} onClose={() => void desktop?.move?.clear()} />}
      {error && <div role="alert" className="mb-3 rounded-box border border-fail-line bg-fail-soft px-3.5 py-2.5 text-[13px] text-fail">{error}</div>}

      <div className="flex gap-3.5 rounded-card border border-line bg-surface p-4 shadow-e1">
        <span className="grid size-11 shrink-0 place-items-center rounded-[12px] bg-primary-soft text-primary-hi">{!local ? <Server className="size-5" /> : inContainer ? <Box className="size-5" /> : <Laptop className="size-5" />}</span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <b className="text-[15px] font-semibold">{title}</b>
            <span className="inline-flex h-[22px] items-center gap-1.5 rounded-full border border-primary-line px-2.5 text-[11.5px] text-primary-hi"><i className="size-1.5 rounded-full bg-primary-hi" />Running</span>
          </div>
          <dl className="mt-2.5 grid grid-cols-[72px_1fr] gap-x-3 gap-y-1 text-[12.5px]">
            {rows.filter(([, v]) => v).map(([k, v]) => (
              <div key={k} className="contents"><dt className="text-fg-3">{k}</dt><dd className={cx('min-w-0 truncate', k !== 'Size' && 'font-mono')} title={v ?? undefined}>{v}</dd></div>
            ))}
          </dl>
        </div>
      </div>

      <RunnersSection />

      <h3 className={cx(LABEL, 'mb-2.5 mt-6')}>Move it</h3>
      <div className="flex flex-col gap-2.5">
        {local && (inContainer ? (
          <MoveCard icon={<Laptop className="size-4" />} title="Back to natively" text={`The server this app carries. Steps use ${here}'s own tools.`}
            action={<Button size="sm" disabled={moving} onClick={() => setWizard({ to: 'native', engine: where.engine ?? undefined })}>Move…</Button>} />
        ) : (
          <MoveCard icon={<Box className="size-4" />} title="Into a container on this computer" text="Docker or Podman. Steps run in Linux; this app opens it as before."
            action={<Button size="sm" disabled={moving} onClick={() => setWizard({ to: 'container' })}>Move…</Button>} />
        ))}
        <MoveCard icon={<Cloud className="size-4" />} title="To a cloud" text="AWS, with the self-host wizard, which moves the data itself."
          action={<Button size="sm" onClick={() => nav('/selfhost')}>Open the wizard…</Button>} />
        {!local && (
          <p className="text-[12.5px] leading-snug text-fg-3">
            {desktop ? 'This window is connected to a server elsewhere: it moves from the computer it runs on.' : 'Moving between natively and a container is done in the EZPipeline app, on the computer it runs on.'}
          </p>
        )}
      </div>

      <CloudDeploys />

      {local && where.kept.length > 0 && (
        <>
          <h3 className={cx(LABEL, 'mb-2.5 mt-6')}>Copies kept on {here}</h3>
          <div className="flex flex-col gap-2.5">
            {where.kept.map((k) => (
              <div key={k.runtime} className="flex flex-wrap items-center gap-3 rounded-card border border-dashed border-line-3 px-3.5 py-3">
                <span className="grid size-[30px] shrink-0 place-items-center rounded-[8px] bg-surface-3 text-fg-2">{k.runtime === 'native' ? <Laptop className="size-3.5" /> : <Box className="size-3.5" />}</span>
                <div className="min-w-0 flex-1">
                  <b className="block text-[13.5px] font-semibold">{k.runtime === 'native' ? 'Natively' : `In a container (${k.label ?? k.engine})`}</b>
                  <span className="block text-[12.5px] text-fg-3">Kept when you moved from it on {when(k.at)} · not running · {size(k.kb)}</span>
                </div>
                <Button size="sm" variant="ghost" disabled={moving} onClick={() => setWizard({ to: k.runtime, engine: k.engine })}>Move back…</Button>
                <Button size="sm" variant="ghost" className="text-fail" icon={<Trash2 className="size-3.5" />} disabled={moving} onClick={() => void removeKept(k)}>Delete</Button>
              </div>
            ))}
          </div>
          <p className="mt-2.5 text-[11.5px] leading-snug text-fg-3">A kept copy never runs: two copies would deploy the same commits twice. Moving back takes the newest data with it, over the kept copy.</p>
        </>
      )}

      {local && showMove && (
        <MoveWizard where={where} move={move} start={wizard} total={total}
          onClose={() => { setWizard(null); if (move && move.phase !== 'moving') void desktop?.move?.clear(); reload(); }} />
      )}
    </>
  );
}

interface Deploy {
  id: string; step: number; updatedAt: string;
  config: { name: string; region: string; address: 'lb' | 'domain'; domain: string; size: string; vcpu?: number; memoryGb?: number; hours?: { mode: string } };
  /** The wizard's estimate a month, for what it deploys now. */
  monthly?: number;
  deploy: null | { finished: { at: string } | null; lbDns: string | null; moved: unknown };
  run: null | { id: string; number: number; status: string; steps: { name: string; status: string }[] };
}

const TONE: Record<string, string> = { success: 'text-primary-hi', running: 'text-info', failed: 'text-fail', aborted: 'text-fg-3' };

/** The deploys the self-host wizard made (or has as drafts), each with what its last run did. */
function CloudDeploys() {
  const nav = useNavigate();
  const [list, setList] = useState<Deploy[] | null>(null);
  useEffect(() => { api<{ deploys: Deploy[] }>('/selfhost').then((r) => setList(r.deploys)).catch(() => setList([])); }, []);
  if (!list?.length) return null;
  return (
    <>
      <h3 className={cx(LABEL, 'mb-2.5 mt-6')}>In your cloud</h3>
      <div className="flex flex-col gap-2.5">
        {list.map((d) => {
          const address = d.config.address === 'domain' ? `https://${d.config.domain}` : d.deploy?.lbDns;
          const status = !d.deploy ? 'draft' : d.run?.status ?? 'not started';
          const failed = d.run?.steps.find((s) => s.status === 'failed');
          return (
            <div key={d.id} className="flex flex-wrap items-center gap-3 rounded-card border border-line bg-surface px-3.5 py-3">
              <span className="grid size-[30px] shrink-0 place-items-center rounded-[8px] border border-line-2 font-mono text-[9.5px] font-semibold text-warn">AWS</span>
              <div className="min-w-0 flex-1">
                <b className="block text-[13.5px] font-semibold">{d.config.name} <span className="font-mono text-[12px] font-normal text-fg-3">{d.config.region}</span></b>
                <span className="block truncate text-[12.5px] text-fg-3">
                  <span className={TONE[status]}>{status === 'draft' ? `Draft, at step ${d.step} of 7` : failed ? `Stopped at ${failed.name}` : status === 'success' ? 'Deployed' : status.charAt(0).toUpperCase() + status.slice(1)}</span>
                  {address && <> · <span className="font-mono">{address}</span></>}
                  {d.monthly != null && <> · <span title="The wizard's estimate from AWS list prices. AWS's bill is the real number.">≈ ${Math.round(d.monthly)} a month{d.config.hours && d.config.hours.mode !== 'always' ? ', on its hours' : ''}</span></>} · changed {ago(d.updatedAt)}
                </span>
              </div>
              {address && d.run?.status === 'success' && <a href={address} target="_blank" rel="noreferrer"><Button size="sm" variant="ghost" iconRight={<ExternalLink className="size-3.5" />}>Open it</Button></a>}
              {d.run && <Link className="hidden sm:block" to={`/runs/${d.run.id}`}><Button size="sm" variant="ghost">Run #{d.run.number}</Button></Link>}
              <Button size="sm" onClick={() => nav(`/selfhost/${d.id}`)}>{d.deploy ? 'Manage' : 'Continue'}</Button>
            </div>
          );
        })}
      </div>
      <p className="mt-2.5 text-[11.5px] leading-snug text-fg-3">The deploy and its removal are pipelines in the Self-hosting group. Their Terraform and its state are in this instance's data directory, under selfhost/.</p>
    </>
  );
}

function MoveCard({ icon, title, text, action }: { icon: React.ReactNode; title: string; text: string; action: React.ReactNode }) {
  return (
    <div className="flex items-center gap-3.5 rounded-box border border-line bg-surface px-4 py-3.5">
      <span className="grid size-9 shrink-0 place-items-center rounded-[10px] bg-surface-3 text-fg-2">{icon}</span>
      <div className="min-w-0 flex-1"><b className="block text-[14px] font-semibold">{title}</b><span className="block text-[12.5px] text-fg-2">{text}</span></div>
      {action}
    </div>
  );
}

function MovedBanner({ move, label, onClose }: { move: MoveState; label: string | null; onClose: () => void }) {
  const to = move.to === 'container' ? `It runs in a container now` : 'It runs natively now';
  return (
    <div role="status" className="mb-4 flex items-start gap-3 rounded-card border border-primary-line bg-primary-soft/40 p-3.5 shadow-[0_0_0_1px_var(--primary-line)]">
      <span className="grid size-9 shrink-0 place-items-center rounded-[10px] bg-primary text-primary-ink"><Check className="size-4" /></span>
      <div className="min-w-0 flex-1">
        <b className="block text-[14px] font-semibold">{to}</b>
        <span className="block text-[12.5px] text-fg-2">{move.to === 'container' ? `On ${label ?? 'its engine'}, at` : 'At'} the same address in this app. You are still signed in.{move.keep ? ' The old copy is kept below; it never runs.' : ''}</span>
      </div>
      <Button size="sm" variant="ghost" onClick={onClose}>Close</Button>
    </div>
  );
}

function FailedBanner({ move, onAgain, onClose }: { move: MoveState; onAgain: () => void; onClose: () => void }) {
  return (
    <div role="alert" className="mb-4 rounded-card border border-fail-line bg-fail-soft p-3.5">
      <b className="block text-[14px] font-semibold text-fail">{move.to === 'container' ? 'It could not move into the container' : 'It could not move back to natively'}</b>
      <p className="mt-1 text-[13px] text-fg-2">{move.error}{move.putBack ? ' This copy is running again, as it was.' : ''}</p>
      {move.log && <pre className="mt-1.5 max-h-24 overflow-auto whitespace-pre-wrap font-mono text-[11.5px] text-fg-3">{move.log}</pre>}
      <div className="mt-2.5 flex gap-1.5">
        <Button size="sm" onClick={onAgain}>Try again</Button>
        {desktop?.showLog && <Button size="sm" variant="ghost" onClick={() => void desktop?.showLog?.()}>Show the log</Button>}
        <Button size="sm" variant="ghost" className="ml-auto" onClick={onClose}>Close</Button>
      </div>
    </div>
  );
}

/** Move (f184): choose the engine and what happens to this copy, then watch each step. */
function MoveWizard({ where, move, start, total, onClose }: {
  where: WhereState; move: MoveState | null; start: { to: 'native' | 'container'; engine?: Engine } | null; total: number | null; onClose: () => void;
}) {
  const live = useLive();
  const going = live.history.filter((r) => r.status === 'running' || r.status === 'paused').length;
  const [engines, setEngines] = useState<EngineInfo[] | null>(null);
  const [engine, setEngine] = useState<Engine | null>(start?.engine ?? null);
  const [keep, setKeep] = useState(true);
  // The image check, for the engine it was asked of: until that matches, it is checking.
  const [checked, setChecked] = useState<{ engine: Engine; ok: boolean; image?: string; here?: boolean; message?: string } | null>(null);
  const watching = move?.phase === 'moving' || ((move?.phase === 'done' || move?.phase === 'failed') && !!move.steps && !start);
  const to = watching ? move!.to! : start?.to ?? 'container';
  // Moving back to natively, the data comes out of the engine that holds it.
  const engineNeeded = to === 'container' ? engine : (where.engine ?? start?.engine ?? null);

  useEffect(() => {
    if (watching) return;
    desktop?.engines?.().then((list) => {
      setEngines(list);
      setEngine((e) => e ?? list.find((x) => x.running)?.engine ?? null);
    }).catch(() => setEngines([]));
  }, [watching]);
  useEffect(() => {
    if (watching || !engineNeeded || !desktop?.move) return;
    let ok = true;
    desktop.move.checkImage(engineNeeded).then((r) => { if (ok) setChecked({ engine: engineNeeded, ...r }); })
      .catch(() => { if (ok) setChecked({ engine: engineNeeded, ok: false, message: 'It could not be checked.' }); });
    return () => { ok = false; };
  }, [engineNeeded, watching]);
  const image = checked?.engine === engineNeeded ? checked : null;
  const checking = !!engineNeeded && !image;

  const chosen = engines?.find((e) => e.engine === engineNeeded);
  const canMove = !!chosen?.running && !!image?.ok;
  const go = () => { if (engineNeeded) void desktop?.move?.start({ to, engine: engineNeeded, keep }); };
  const titleTo = to === 'container' ? 'into a container' : 'back to natively';

  if (watching && move?.steps) {
    const doneAll = move.phase === 'done';
    return (
      <Modal open onClose={onClose} busy={move.phase === 'moving'} size="sm" icon={<Box className="size-[18px]" />} iconTone="ok"
        title={doneAll ? `Moved ${titleTo}` : move.phase === 'failed' ? 'It was put back' : `Moving ${titleTo}`}
        description={move.phase === 'moving' ? 'About a minute. You can keep this open.' : doneAll ? 'At the same address in this app. You are still signed in.' : move.error}
        footer={move.phase !== 'moving' ? <Button variant={doneAll ? 'primary' : 'secondary'} onClick={onClose}>Close</Button> : undefined}>
        <ol className="flex flex-col gap-3.5">
          {move.steps.map((s) => <StepRow key={s.id} s={s} />)}
        </ol>
        <div className="mt-4 flex gap-2.5 rounded-box border border-line bg-bg-2 px-3.5 py-3 text-[12.5px] leading-snug text-fg-2">
          <Info className="mt-0.5 size-3.5 shrink-0 text-fg-3" />
          If a step fails, the new copy is removed and this copy starts again as it was, schedules on. Nothing here is deleted before the new one is checked.
        </div>
      </Modal>
    );
  }

  return (
    <Modal open onClose={onClose} size="sm" icon={to === 'container' ? <Box className="size-[18px]" /> : <Laptop className="size-[18px]" />} iconTone="ok"
      title={to === 'container' ? 'Move into a container' : 'Move back to natively'}
      description={to === 'container' ? 'From this computer, natively' : `From the container on ${where.label ?? 'its engine'}`}
      footerStart={<span>{going ? `${going === 1 ? '1 run is' : `${going} runs are`} going or waiting: it waits for ${going === 1 ? 'it' : 'them'}.` : 'Nothing running or waiting.'}</span>}
      footer={<><Button variant="ghost" data-cancel onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!canMove} iconRight={<ArrowRight className="size-4" />} onClick={go}>Move</Button></>}>
      {to === 'container' && (
        <>
          <div className="mb-2 text-[13px] font-medium text-fg-2">Run it with</div>
          {engines === null ? <Skeleton className="h-10 w-full" />
            : !engines.length ? <p className="rounded-box border border-warn-line bg-warn-soft px-3.5 py-2.5 text-[13px] text-fg-2">No Docker or Podman on this computer. Install Docker Desktop or Podman Desktop and start it.</p>
              : (
                <div role="radiogroup" aria-label="Container engine" className="grid grid-cols-2 gap-2">
                  {engines.map((e) => (
                    <button key={e.engine} type="button" role="radio" aria-checked={engine === e.engine} onClick={() => setEngine(e.engine)}
                      className={cx('flex h-10 items-center gap-2 rounded-box border bg-bg-2 px-3 text-left text-[13px] transition-colors', engine === e.engine ? 'border-primary bg-primary-soft/40 shadow-[0_0_0_1px_var(--primary-line)]' : 'border-line-2 hover:border-line-3')}>
                      <Box className="size-3.5 shrink-0 text-fg-2" />
                      <span className="min-w-0 flex-1 truncate">{e.label} {e.version?.split('.').slice(0, 2).join('.')}</span>
                      <span className={cx('text-[11.5px]', e.running ? 'text-primary-hi' : 'text-warn')}>{e.running ? '' : e.note}</span>
                    </button>
                  ))}
                </div>
              )}
          {chosen && !chosen.running && <p className="mt-1.5 text-[12.5px] text-warn">{chosen.label} is not running. {chosen.engine === 'docker' ? 'Start Docker Desktop' : 'Start the Podman machine'}, then choose it again.</p>}
        </>
      )}
      <div className={cx('mb-2 text-[13px] font-medium text-fg-2', to === 'container' && 'mt-4')}>Image</div>
      <div className="flex h-10 items-center truncate rounded-box border border-line-2 bg-bg-2 px-3 font-mono text-[12.5px]">{image?.image ?? `api.filefreak.io/ezpipeline/ezpipeline:${where.version}`}</div>
      <div className={cx('mt-1.5 flex items-center gap-1.5 text-[12px]', checking ? 'text-fg-3' : image?.ok ? 'text-primary-hi' : 'text-fail')}>
        {checking ? <><Spinner size={12} />Checking {chosen?.label ?? 'the engine'} can get it…</>
          : image?.ok ? <><Check className="size-3.5" />{image.here ? `Already on ${chosen?.label ?? 'this computer'}` : `Public: ${chosen?.label ?? 'the engine'} can pull it`}</>
            : image ? <><X className="size-3.5" />{image.message}</> : null}
      </div>
      {to === 'native' && <p className="mt-2 text-[12.5px] leading-snug text-fg-3">The image copies the data out of its volume. Steps then use {here}&rsquo;s own tools.</p>}

      <div className="mb-2 mt-4 text-[13px] font-medium text-fg-2">When it has moved, this copy</div>
      <div role="radiogroup" aria-label="This copy" className="flex flex-col gap-2">
        {[
          { v: true, t: 'Stays here, never running', d: 'Move back any time; moving back brings the newer data.' },
          { v: false, t: 'Is deleted', d: `Only once the ${to === 'container' ? 'container' : 'new copy'} is checked.` },
        ].map((o) => (
          <button key={String(o.v)} type="button" role="radio" aria-checked={keep === o.v} onClick={() => setKeep(o.v)}
            className={cx('flex gap-2.5 rounded-box border px-3.5 py-3 text-left transition-colors', keep === o.v ? 'border-primary-line bg-primary-soft/40 shadow-[0_0_0_1px_var(--primary-line)]' : 'border-line-2 hover:border-line-3')}>
            <span className={cx('mt-0.5 size-4 shrink-0 rounded-full border-[1.5px]', keep === o.v ? 'border-[5px] border-primary' : 'border-line-3')} />
            <span className="min-w-0"><b className="block text-[13.5px] font-semibold">{o.t}</b><span className="block text-[12.5px] text-fg-2">{o.d}</span></span>
          </button>
        ))}
      </div>
      <div className="mt-4 flex gap-2.5 rounded-box border border-line bg-bg-2 px-3.5 py-3 text-[12.5px] leading-snug text-fg-2">
        <Info className="mt-0.5 size-3.5 shrink-0 text-fg-3" />
        <span>Everything in the data folder moves: {live.pipelines.length ? `${live.pipelines.length} pipelines, ` : 'pipelines, '}runs and their logs, people, tokens, git keys, variables and secrets, settings{total != null ? `. ${bytes(total)}` : ''}. Nothing leaves this computer.</span>
      </div>
    </Modal>
  );
}

function StepRow({ s }: { s: MoveStep }) {
  const pct = s.id === 'started' && s.detail ? /(\d+)%/.exec(s.detail)?.[1] : null;
  return (
    <li className="flex gap-3">
      <span className="mt-px grid size-5 shrink-0 place-items-center">
        {s.state === 'done' ? <span className="grid size-5 place-items-center rounded-full bg-primary text-primary-ink"><Check className="size-3" strokeWidth={3} /></span>
          : s.state === 'now' ? <Spinner size={18} className="text-primary-hi" />
            : s.state === 'failed' ? <span className="grid size-5 place-items-center rounded-full bg-fail text-bg"><X className="size-3" strokeWidth={3} /></span>
              : <span className="size-[18px] rounded-full border-[1.5px] border-line-3" />}
      </span>
      <div className="min-w-0 flex-1">
        <span className={cx('block text-[13.5px]', s.state === 'todo' ? 'text-fg-3' : s.state === 'failed' ? 'font-medium text-fail' : 'font-medium text-fg')}>{s.label}</span>
        {s.detail && <span className="block truncate text-[12px] text-fg-3" title={s.detail}>{s.detail}</span>}
        {pct && s.state !== 'done' && <span className="mt-1.5 block h-1 overflow-hidden rounded-full bg-surface-3"><i className="block h-full rounded-full bg-primary transition-[width]" style={{ width: `${pct}%` }} /></span>}
      </div>
    </li>
  );
}
