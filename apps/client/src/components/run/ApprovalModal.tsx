/**
 * Releasing an approval gate (f58): what goes out with the run, then Approve.
 * Opened from the run page and from a block's Approve (R2, f157), so a gate is
 * never released without seeing the commits it lets through.
 */
import { useEffect, useState } from 'react';
import { Check, ShieldCheck, X } from 'lucide-react';
import { api } from '../../lib/api';
import type { BuildHistoryEntry, Commit } from '../../types/build';
import { Button } from '../ui/Button';
import { Modal } from '../ui/Modal';
import { CommitCard } from './CommitCard';
import { useRunCommit } from './RunRow';
import { branchOf } from './model';
import { useRunActions } from './useRunActions';

interface Pending { commits: Commit[]; branch: string | null; reason?: string }

/**
 * A failed load is not an empty list: the modal says so, and `retry` re-runs
 * the fetch. Without the state, a refused request looked like "no commits".
 */
type Load =
  | { state: 'loading' }
  | { state: 'ready'; pending: Pending }
  | { state: 'failed'; message: string; retry: () => void };
type Outcome = Exclude<Load, { state: 'loading' }>;

/**
 * The server says why the list is empty. "Not checked yet" and "no watch" are
 * not the same as "nothing to ship", so each gets its own sentence.
 */
function noCommitText(reason: string | undefined): string {
  if (reason === 'no-watch') return 'This pipeline has no git watch, so no commits are tracked. Approving runs the steps after this gate.';
  if (reason === 'not-checked-yet') return 'The git watch has not checked the repository yet, so the commits that go out are not known. Approving runs the steps after this gate.';
  return 'This run recorded no commit. Approving runs the steps after this gate.';
}

export function ApprovalModal({ run, open, onClose }: { run: BuildHistoryEntry; open: boolean; onClose: () => void }) {
  const { approve, reject } = useRunActions();
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  // Each opening counts as a new load. Its key keeps an answer from an earlier
  // opening from showing as this one's, and the loading state is derived from
  // the key rather than set inside the effect.
  const [opening, setOpening] = useState({ open, count: 0 });
  if (opening.open !== open) setOpening({ open, count: open ? opening.count + 1 : opening.count });
  const requestKey = `${opening.count}:${attempt}`;
  const [loaded, setLoaded] = useState<{ key: string; outcome: Outcome } | null>(null);
  const load: Load = loaded?.key === requestKey ? loaded.outcome : { state: 'loading' };
  const commit = useRunCommit(run);
  useEffect(() => {
    if (!open) return;
    // The abort stops an answer for an earlier pipeline or opening from
    // landing after the current one has started.
    const ctrl = new AbortController();
    const retry = () => setAttempt((n) => n + 1);
    api<Pending>(`/pipelines/${encodeURIComponent(run.pipelineId)}/pending-commits`, { signal: ctrl.signal })
      .then((pending) => { if (!ctrl.signal.aborted) setLoaded({ key: requestKey, outcome: { state: 'ready', pending } }); })
      .catch((err: unknown) => {
        if (ctrl.signal.aborted) return;
        setLoaded({ key: requestKey, outcome: { state: 'failed', message: err instanceof Error ? err.message : 'The commits could not be loaded.', retry } });
      });
    return () => ctrl.abort();
  }, [open, run.pipelineId, requestKey]);
  const going = run.commits?.length ? run.commits : load.state === 'ready' ? load.pending.commits : [];
  // Approve waits until the commit list is known: the gate must not be released without seeing what it lets through.
  const known = run.commits?.length ? true : load.state === 'ready';
  // A run that recorded its own commits does not need the server list, so a failed request only matters without them.
  const needsLoad = !run.commits?.length;
  const loading = needsLoad && load.state === 'loading';
  const failed = needsLoad && load.state === 'failed' ? load : null;
  const go = async () => { if (!known) return; setBusy(true); if (await approve(run)) onClose(); setBusy(false); };
  return (
    <Modal open={open} onClose={onClose} size="md" icon={<ShieldCheck />} iconTone="warn" busy={busy}
      title={run.activeStep ?? 'Approval'}
      description={<>{run.pipelineName} #{run.buildNumber} stopped here and waits for someone to let it continue.</>}
      error={failed ? `Could not load the commits this run lets through: ${failed.message}` : undefined}
      onSubmit={known ? () => void go() : undefined}
      footerStart={<Button variant="danger" icon={<X className="size-4" />} onClick={() => { onClose(); void reject(run); }}>Reject</Button>}
      footer={<>
        <Button variant="ghost" onClick={onClose}>Not yet</Button>
        <Button variant="primary" icon={<Check className="size-4" />} loading={busy} loadingText="Approving…" disabled={!known} onClick={() => void go()}>Approve and continue</Button>
      </>}>
      {commit && <CommitCard compact commit={{ ...commit, branch: branchOf(run.triggeredBy) }} />}
      {going.length > 1 && (
        <div className="mt-4">
          <div className="mb-2 text-[12.5px] font-medium text-fg-2">{going.length} commits go out with this run</div>
          <ul className="max-h-48 overflow-y-auto rounded-box border border-line">
            {going.map((c) => (
              <li key={c.sha} className="flex gap-3 border-b border-line px-3 py-2 text-[13px] last:border-0">
                <span className="font-mono text-fg-3">{c.shortSha ?? c.sha.slice(0, 7)}</span><span className="min-w-0 flex-1 truncate">{c.subject}</span><span className="text-fg-3">{c.author}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {loading && <p className="text-[13.5px] text-fg-2">Loading the commits that go out with this run...</p>}
      {failed && <div className="mt-4"><Button variant="secondary" onClick={failed.retry}>Try again</Button></div>}
      {!known && <p className="mt-4 text-[13px] text-fg-3">Approve waits until the commits that go out with this run are known.</p>}
      {load.state === 'ready' && going.length === 0 && !commit && <p className="text-[13.5px] text-fg-2">{noCommitText(load.pending.reason)}</p>}
    </Modal>
  );
}
