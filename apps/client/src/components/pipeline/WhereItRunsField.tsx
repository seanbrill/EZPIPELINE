/**
 * Where a pipeline runs (2.4.0, design f201 ③): on the server, or on a computer that runs
 * pipelines for it, natively, as that computer's owner. The whole pipeline: its steps share one
 * folder. Saved at once and kept on the server, not in the YAML: only an admin chooses, and a
 * computer is chosen by which one it is, not by a name anybody could type into a file.
 */
import { useEffect, useState } from 'react';
import { ChevronDown, Laptop } from 'lucide-react';
import { api } from '../../lib/api';
import { useAuth } from '../../contexts/AuthContext';
import { useLive } from '../../contexts/LiveContext';
import { useToast } from '../../contexts/ToastContext';
import { reloadRunners, useRunners, useWhere, type RunnerView } from '../../hooks/useRunners';
import { Field } from '../ui/Field';
import { Menu } from '../ui/Menu';
import type { MenuEntry } from '../ui/Menu';
import { PlaceTag } from '../ui/PlaceTag';
import { Segmented } from '../ui/Tabs';
import { cx } from '../ui/cx';

const OS: Record<string, string> = { darwin: 'macOS', win32: 'Windows', linux: 'Linux' };
const osLabel = (os: string | null) => (os ? OS[os] ?? os : null);
const stateLabel = (r: RunnerView) => (r.state === 'ready' ? (r.busy ? 'running a step' : 'online') : r.state === 'off' ? 'turned off' : 'away');

/** A computer in a list: online or not, what it is. */
export function RunnerLine({ r, here }: { r: RunnerView; here?: boolean }) {
  return (
    <span className="flex min-w-0 items-center gap-2.5">
      <span aria-hidden="true" className={cx('size-2 shrink-0 rounded-full', r.state === 'ready' ? 'bg-primary-hi' : r.state === 'off' ? 'bg-warn' : 'bg-line-3')} />
      <span className="flex min-w-0 flex-col">
        <span className="truncate text-[13px] font-medium text-fg">{r.name}{here ? <span className="font-normal text-fg-3"> · this computer</span> : null}</span>
        <span className="truncate text-[11.5px] text-fg-3">{[osLabel(r.os), r.arch, r.appVersion && `app ${r.appVersion}`, stateLabel(r)].filter(Boolean).join(' · ')}</span>
      </span>
    </span>
  );
}

export function WhereItRunsField({ pipelineId }: { pipelineId: string }) {
  const { pipelines, refresh } = useLive();
  const { isAdmin } = useAuth();
  const toast = useToast();
  const d = useRunners(true);
  const w = useWhere();
  const p = pipelines.find((x) => x.id === pipelineId);
  const runsOn = p?.runsOn ?? null;
  const runsOnId = runsOn?.id ?? null;
  const [mode, setMode] = useState<'server' | 'computer'>(runsOn ? 'computer' : 'server');
  const [busy, setBusy] = useState(false);
  useEffect(() => { setMode(runsOnId ? 'computer' : 'server'); }, [runsOnId]);
  const runners = d?.runners ?? [];
  const serverWords = d?.server.place === 'container' ? 'On the server, in its container.' : 'On the server.';

  const save = async (runnerId: string | null) => {
    setBusy(true);
    try {
      await api(`/pipelines/${encodeURIComponent(pipelineId)}/runner`, { method: 'PUT', body: { runnerId } });
      await Promise.all([refresh(), reloadRunners()]);
      toast.success(runnerId ? `${p?.appName ?? 'It'} runs on ${runners.find((r) => r.id === runnerId)?.name ?? 'that computer'} from its next run` : `${p?.appName ?? 'It'} runs on the server from its next run`);
    } catch (e) {
      toast.error((e as Error).message);
      setMode(runsOn ? 'computer' : 'server');
    } finally { setBusy(false); }
  };

  if (!isAdmin) {
    return (
      <Field label="Where it runs">
        <span className="flex h-9 items-center gap-2 px-1 text-[13px] text-fg-3">
          <PlaceTag runner={runsOn} always />{runsOn ? 'natively, on that computer' : serverWords}
          <span className="text-fg-3">An admin chooses.</span>
        </span>
      </Field>
    );
  }

  const current = runsOn ? runners.find((r) => r.id === runsOn.id) : undefined;
  const items: MenuEntry[] = runners.map((r) => ({
    label: <RunnerLine r={r} here={w.hereId === r.id} />, text: r.name, checked: runsOn?.id === r.id,
    onSelect: () => { if (runsOn?.id !== r.id) void save(r.id); },
  }));

  return (
    <Field label="Where it runs">
      <div className="flex flex-col gap-2">
        <Segmented size="sm" label="Where it runs" value={mode} className="self-start"
          items={[{ id: 'server', label: 'On the server' }, { id: 'computer', label: 'On a computer' }]}
          onChange={(m) => { if (busy) return; setMode(m); if (m === 'server' && runsOn) void save(null); }} />
        {mode === 'server' ? (
          <p className="text-[12.5px] text-fg-3">{serverWords} Every pipeline runs here unless it is set to run on a computer.</p>
        ) : runners.length === 0 ? (
          <p className="rounded-box border border-line bg-surface-2 px-3 py-2 text-[12.5px] text-fg-2">
            No computer runs pipelines for this server yet. In the EZPipeline app on one, signed in here: Settings, Where it runs, Run pipelines on this Mac.
          </p>
        ) : (
          <>
            <Menu align="start" width={320} title="Run it on" items={items} trigger={
              <button type="button" disabled={busy} aria-label={`Runs on: ${runsOn?.name ?? 'choose a computer'}`}
                className="flex min-h-9 w-full items-center gap-2 rounded-ctl border border-line-2 bg-bg-2 px-2.5 py-1.5 text-left hover:border-line-3 aria-expanded:border-primary-line disabled:opacity-60">
                {current ? <RunnerLine r={current} here={w.hereId === current.id} />
                  : runsOn ? <span className="flex items-center gap-2 text-[13px] text-warn"><Laptop className="size-4" />A computer that was removed: choose another</span>
                  : <span className="text-[13px] text-fg-3">Choose a computer</span>}
                <span className="flex-1" /><ChevronDown className="size-4 shrink-0 text-fg-3" />
              </button>
            } />
            <p className="text-[12.5px] text-fg-3">
              Every step runs there natively, as its owner, in its own folder; the log is here. The run's variables and secrets go to it for the run only. When it is away, a run waits for it, up to an hour.
            </p>
          </>
        )}
      </div>
    </Field>
  );
}
