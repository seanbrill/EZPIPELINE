/**
 * Settings › Admin › Where it runs: the computers that run pipelines for this server (2.4.0,
 * design f201 ④ ⑤). In the EZPipeline app, Run pipelines on this Mac turns this computer on
 * for the server the window shows; then the list: each computer, online or not, what it is,
 * what runs there, and Forget. Which pipeline runs where is each pipeline's own setting.
 */
import { useState } from 'react';
import { FolderOpen, Laptop, Trash2 } from 'lucide-react';
import { api } from '../../lib/api';
import { ago } from '../../lib/format';
import { desktop, desktopMac } from '../../lib/desktop';
import { reloadHere, reloadRunners, useRunnerHere, useRunners, type RunnerView } from '../../hooks/useRunners';
import { useConfirm } from '../../contexts/ConfirmationContext';
import { useLive } from '../../contexts/LiveContext';
import { useToast } from '../../contexts/ToastContext';
import { RunnerLine } from '../../components/pipeline/WhereItRunsField';
import { Button } from '../../components/ui/Button';
import { Switch } from '../../components/ui/Toggle';
import { cx } from '../../components/ui/cx';

const LABEL = 'font-mono text-[10.5px] font-medium uppercase tracking-[.08em] text-fg-3';
const THIS = desktopMac ? 'this Mac' : 'this computer';
const tilde = (p: string) => p.replace(/^\/Users\/[^/]+\//, '~/').replace(/^\/home\/[^/]+\//, '~/');

export function RunnersSection() {
  const d = useRunners(true);
  const here = useRunnerHere();
  const { pipelines, refresh } = useLive();
  const toast = useToast();
  const { confirm } = useConfirm();
  const [busy, setBusy] = useState(false);
  const runners = d?.runners ?? [];
  const names = (ids: string[]) => ids.map((id) => pipelines.find((p) => p.id === id)?.appName ?? id);
  const mine = here?.id ? runners.find((r) => r.id === here.id) : undefined;
  const later = () => setTimeout(() => void reloadRunners(), 1200);

  const turnOn = async () => {
    if (!desktop?.runner) return;
    setBusy(true);
    try {
      if (mine) await desktop.runner.enable(null);
      else {
        const c = await desktop.runner.computer();
        const made = await api<{ runner: RunnerView; secret: string }>('/runners', { method: 'POST', body: c });
        await desktop.runner.enable({ id: made.runner.id, secret: made.secret });
      }
      await reloadHere();
      await reloadRunners();
      later();
    } catch (e) {
      toast.error((e as Error).message);
    } finally { setBusy(false); }
  };
  const turnOff = async () => {
    if (!desktop?.runner) return;
    setBusy(true);
    try { await desktop.runner.disable(); await reloadHere(); await reloadRunners(); } finally { setBusy(false); }
  };
  const forget = async (r: RunnerView) => {
    const using = names(r.pipelines);
    const ok = await confirm({
      title: `Forget ${r.name}?`,
      message: using.length
        ? `${using.join(', ')} ${using.length === 1 ? 'runs' : 'run'} there. Until you choose where ${using.length === 1 ? 'it runs' : 'they run'}, ${using.length === 1 ? 'its runs fail' : 'their runs fail'} and say why. Turning it on again in its app adds it back as a new computer.`
        : 'It stops running pipelines for this server. Turning it on again in its app adds it back.',
      confirmText: 'Forget it', isDangerous: true,
    });
    if (!ok) return;
    try {
      await api(`/runners/${encodeURIComponent(r.id)}`, { method: 'DELETE' });
      if (r.id === here?.id) await desktop?.runner?.forget();
      await Promise.all([reloadRunners(), reloadHere(), refresh()]);
    } catch (e) { toast.error((e as Error).message); }
  };

  const now = !here?.on ? null
    : here.error ? here.error
    : !here.connected ? 'Connecting…'
    : here.busy ? `Running ${here.pipeline ?? 'a step'}${here.since ? `, since ${ago(here.since)}` : ''}`
    : `Idle${here.lastRanAt ? ` · last ran ${ago(here.lastRanAt)}` : mine?.lastRanAt ? ` · last ran ${ago(mine.lastRanAt)}` : ''}`;

  return (
    <>
      <h3 className={cx(LABEL, 'mb-2.5 mt-6')}>Computers that run pipelines</h3>
      <p className="mb-3 text-[12.5px] leading-snug text-fg-3">
        A pipeline runs on the server, or on one of these, natively: choose where in its Pipeline settings. A computer runs only what an admin set to run there, and only while it is turned on in its app.
      </p>

      {desktop?.runner && here && !here.available && (
        <p className="mb-2.5 rounded-box border border-line bg-surface-2 px-3.5 py-2.5 text-[12.5px] text-fg-2">{here.why}</p>
      )}
      {desktop?.runner && here?.available && (
        <div className="mb-2.5 rounded-card border border-line bg-surface p-4 shadow-e1">
          <div className="flex items-start gap-3.5">
            <span className="grid size-9 shrink-0 place-items-center rounded-[10px] bg-[rgba(196,181,253,.1)] text-[#c4b5fd]"><Laptop className="size-4" /></span>
            <div className="min-w-0 flex-1">
              <b className="block text-[14px] font-semibold">Run pipelines on {THIS}</b>
              <span className="block text-[12.5px] leading-snug text-fg-2">
                For this server. Pipelines set to run here run natively, as you, with your tools, keys and sign-ins. Turned off, they wait for {THIS}.
              </span>
            </div>
            <Switch checked={!!here.on} disabled={busy} ariaLabel={`Run pipelines on ${THIS}`} onChange={(on) => void (on ? turnOn() : turnOff())} />
          </div>
          {here.on && (
            <dl className="ml-[50px] mt-3 grid grid-cols-[84px_1fr] gap-x-3 gap-y-1.5 border-t border-line pt-3 text-[12.5px]">
              <dt className="text-fg-3">Folder</dt>
              <dd className="flex min-w-0 items-center gap-2">
                <span className="min-w-0 truncate font-mono text-[12px]" title={here.folder}>{tilde(here.folder ?? '')}</span>
                <button type="button" onClick={() => void desktop?.runner?.openFolder()} className="inline-flex shrink-0 items-center gap-1 text-[12px] text-fg-3 hover:text-fg"><FolderOpen className="size-3.5" />Show</button>
              </dd>
              <dt className="text-fg-3">Runs here</dt>
              <dd className="min-w-0 truncate">{mine?.pipelines.length ? names(mine.pipelines).join(', ') : <span className="text-fg-3">Nothing yet: choose a pipeline's Where it runs</span>}</dd>
              <dt className="text-fg-3">Now</dt>
              <dd className={cx('min-w-0', here.error && 'text-warn')}>{now}</dd>
            </dl>
          )}
        </div>
      )}

      {runners.length === 0 ? (
        !desktop?.runner && (
          <p className="rounded-box border border-dashed border-line-3 px-3.5 py-3 text-[12.5px] text-fg-3">
            None yet. In the EZPipeline app on a computer, signed in to this server: Settings, Where it runs, Run pipelines on this Mac.
          </p>
        )
      ) : (
        <div className="flex flex-col gap-2">
          {runners.map((r) => (
            <div key={r.id} className="flex flex-wrap items-center gap-3 rounded-box border border-line bg-surface px-3.5 py-2.5">
              <span className="min-w-0 flex-1"><RunnerLine r={r} here={r.id === here?.id} /></span>
              <span className="text-[12px] text-fg-3" title={names(r.pipelines).join(', ') || undefined}>
                {r.pipelines.length ? `${r.pipelines.length} pipeline${r.pipelines.length === 1 ? '' : 's'}` : 'no pipelines'}
                {r.owner.username ? ` · ${r.owner.username}'s` : ''}
              </span>
              <Button size="sm" variant="ghost" className="text-fail" icon={<Trash2 className="size-3.5" />} onClick={() => void forget(r)}>Forget</Button>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
