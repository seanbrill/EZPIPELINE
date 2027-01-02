/**
 * /runs/:buildId (design R8, f164; phone f123–f127).
 *
 * A URL per run, so a run can be linked, shared and gone back to. The page
 * opens with the SAME block as every list (R2), always open, so a run looks
 * the same here as anywhere: same header, same actions, same tiles. Clicking
 * a tile selects it and scopes the log underneath to it; a tile with substeps
 * opens them in place, one level down, as deep as they go (R11, f167). A
 * substep tile clicked on a list lands here zoomed to it, log scoped. Under the log: the commit and the
 * run's facts. The page header carries nothing the block does not.
 */
import { useCallback, useMemo, useState } from 'react';
import { useLocation, useParams } from 'react-router-dom';
import { GitBranch, RotateCcw } from 'lucide-react';
import { format } from 'date-fns';
import { useLive } from '../../contexts/LiveContext';
import { usePageChrome } from '../../components/shell/chrome';
import { NotFound, Page } from '../../components/shell/states';
import { CommitCard } from '../../components/run/CommitCard';
import { StepZoom, nameOfPath } from '../../components/run/StepZoom';
import { LogView, useRunLog } from '../../components/run/LogView';
import { FailureCard } from '../../components/run/FailureCard';
import { GateCard } from '../../components/run/GateCard';
import { SwitchLanes } from '../../components/run/SwitchLanes';
import { PipelineBlock } from '../../components/run/PipelineBlock';
import { runState, triggerOf } from '../../components/run/status';
import { isGate, waitingAt } from '../../components/run/gates';
import { useRunCommit } from '../../components/run/RunRow';
import { branchOf, focusStep, runElapsed, tilesFor, useNow, useStepTree } from '../../components/run/model';
import { useRunActions } from '../../components/run/useRunActions';
import { formatDurationCompact } from '../../helpers/formatDuration';
import { Card, Skeleton } from '../../components/ui/Feedback';
import { Button } from '../../components/ui/Button';
import type { LogLine } from '../../types/build';

export default function RunPage() {
  const { buildId = '' } = useParams();
  const location = useLocation();
  const { history, pipelines, loaded, onEvent } = useLive();
  const run = history.find((h) => h.id === buildId);
  const state = run ? runState(run) : null;
  const live = state === 'running' || state === 'starting' || state === 'approval';
  const now = useNow(live);
  const actions = useRunActions();
  // A tile clicked on a list arrives with where it was (PipelineBlock passes it in
  // the location state): a top-level step, or a substep ("leaf") inside "zoom".
  const arrived = location.state as { step?: number; zoom?: string; leaf?: string } | null;
  const [picked, setPicked] = useState<number | null | undefined>(typeof arrived?.step === 'number' ? arrived.step : undefined);
  // Zoomed into a step's substeps: the node shown ("2", "2.2") and the tile selected inside it.
  const [zoom, setZoomState] = useState<string | null>(arrived?.zoom ?? null);
  const [leaf, setLeaf] = useState<string | null>(arrived?.leaf ?? null);
  const setZoom = useCallback((p: string | null) => { setZoomState(p); setLeaf(null); }, []);
  const [jump, setJump] = useState<{ line: LogLine; n: number } | null>(null);
  // Another run: start again where the link says, or at the top on the step that matters.
  const [stateFor, setStateFor] = useState(buildId);
  if (stateFor !== buildId) {
    setStateFor(buildId);
    setZoomState(arrived?.zoom ?? null);
    setLeaf(arrived?.leaf ?? null);
    setPicked(typeof arrived?.step === 'number' ? arrived.step : undefined);
    setJump(null);
  }
  const { lines, error } = useRunLog(buildId, !live);
  const commit = useRunCommit(run);
  const pipeline = run ? pipelines.find((p) => p.id === run.pipelineId) : undefined;
  const subs = useStepTree(run, pipeline?.steps, onEvent);

  usePageChrome(
    run ? [{ label: 'Dashboard', to: '/' }, { label: run.pipelineName, to: `/pipelines/${encodeURIComponent(run.pipelineId)}` }, { label: `#${run.buildNumber}` }] : [{ label: 'Dashboard', to: '/' }, { label: 'Run' }],
    undefined,
    [run?.id],
  );

  const tiles = useMemo(() => (run ? tilesFor(run, now) : []), [run, now]);
  if (!loaded) return <Page wide><Skeleton className="h-40 w-full" rounded="rounded-card" /></Page>;
  if (!run || !state) return <NotFound />;

  const focus = focusStep(run);
  const step = zoom ? Number(zoom.split('.')[0]) - 1 : picked === undefined ? focus : picked;
  const scope = zoom ? leaf ?? zoom : null;
  const names = run.steps.map((s) => s.name);
  const scopeName = scope ? scope.split('.').map((_, i, a) => nameOfPath(names, subs, a.slice(0, i + 1).join('.'))).join(' › ') : undefined;
  const canRun = !!pipeline && pipeline.permissions?.canRun !== false;
  const rerunFrom = !live && canRun && step !== null && run.steps[step] && !isGate(run.steps[step].type) && run.steps[step].type !== 'action' ? run.steps[step].name : null;
  const el = runElapsed(run, now);
  const failed = run.steps.find((s) => (s.status === 'failed' || s.status === 'error') && !s.continueOnError);
  const t = triggerOf(run.triggeredBy, run.triggerVia, run.triggerLabel);
  // A gate that asks something (2.2.0, f189): answered here, under the block. An approval keeps its Approve.
  const gate = waitingAt(run);
  const asking = gate && gate.type !== 'approval' ? gate : undefined;
  const sw = step !== null && run.steps[step]?.type === 'switch' ? run.steps[step] : undefined;

  return (
    <Page wide>
      <div className="flex flex-col gap-4">
        <PipelineBlock pinned open pipeline={pipeline} run={run}
          body={
            <StepZoom inBlock minimap names={names} now={now} subs={subs} tiles={tiles} zoom={zoom}
              selected={zoom ? leaf : step === null ? null : String(step)}
              onZoom={setZoom}
              onSelect={(k) => (zoom ? setLeaf(k) : setPicked(k === null ? null : Number(k)))} />
          } />

        {asking && <GateCard run={run} step={asking} canAnswer={canRun} pipelineName={pipeline?.appName ?? run.pipelineName} />}
        {sw && step !== null && <SwitchLanes run={run} step={sw} index={step} subs={subs} now={now} />}

        {failed && !live && (
          <FailureCard run={run} index={run.steps.indexOf(failed)} lines={lines} canRun={canRun}
            onRerunFrom={(name) => pipeline && void actions.run(pipeline, { open: true, fromStep: name })}
            onRerunAll={() => pipeline && void actions.run(pipeline, { open: true })}
            onJump={(line) => {
              setZoom(null);
              setPicked(run.steps.indexOf(failed));
              setJump((j) => ({ line, n: (j?.n ?? 0) + 1 }));
              document.getElementById('run-log')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }} />
        )}

        <div id="run-log" className="scroll-mt-4" />
        <LogView lines={lines} error={error} step={step} scope={scope} focus={jump}
          stepName={scopeName ?? (step !== null ? run.steps[step]?.name : undefined)} fileName={`${run.pipelineId}-${run.buildNumber}.log`} />
        {rerunFrom && (
          <div className="-mt-2 flex justify-end">
            <Button size="sm" variant="ghost" icon={<RotateCcw className="size-3.5" />}
              onClick={() => pipeline && void actions.run(pipeline, { open: true, fromStep: rerunFrom })}>
              Rerun from “{rerunFrom}”
            </Button>
          </div>
        )}

        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
          {commit ? (
            <CommitCard commit={{ ...commit, branch: branchOf(run.triggeredBy) }} alsoIn={(run.commits ?? []).slice(1).map((c) => ({ sha: c.sha, subject: c.subject }))} />
          ) : run.commitSha || (live && branchOf(run.triggeredBy)) ? (
            // A sha is known (or a watch fired, so one is coming): its details are on their way.
            <CommitCard resolving commit={{ sha: run.commitSha ?? '', subject: '' }} />
          ) : (
            <Card className="flex items-center gap-3 text-[13.5px] text-fg-3"><GitBranch className="size-4 shrink-0" />
              {live ? 'No commit yet. One is recorded if a step checks out a git repository.' : 'This run did not record a commit: its workspace had no git checkout.'}
            </Card>
          )}
          <Card pad={false} className="text-[13px]">
            <dl className="grid grid-cols-[96px_minmax(0,1fr)] gap-x-3 gap-y-2.5 p-4">
              <dt className="text-fg-3">Started</dt><dd>{format(new Date(run.startTime), 'd MMM yyyy, HH:mm:ss')}</dd>
              {run.endTime && <><dt className="text-fg-3">Finished</dt><dd>{format(new Date(run.endTime), 'd MMM, HH:mm:ss')}</dd></>}
              <dt className="text-fg-3">Took</dt><dd className="font-mono">{el != null ? formatDurationCompact(el) : '—'}{live && <span className="font-sans text-run"> · still going</span>}</dd>
              <dt className="text-fg-3">Started by</dt><dd>{t.kind === 'auto' ? <>a watch on <span className="font-mono">{branchOf(run.triggeredBy) ?? 'a branch'}</span></> : t.kind === 'schedule' ? 'its schedule'
                : t.kind === 'person' ? (t.who ?? 'a person')
                  : <>{t.who ?? 'a person'} <span className="text-fg-3">{t.kind === 'assistant' ? 'from the assistant' : t.kind === 'api' ? `with the API token ${run.triggerLabel ?? ''}` : `through the agent ${run.triggerLabel ?? ''}`.trim()}</span></>}</dd>
              {run.branch && <><dt className="text-fg-3">Branch</dt><dd className="truncate font-mono" title={run.branch}>{run.branch}</dd></>}
              {run.group && <><dt className="text-fg-3">Group</dt><dd className="truncate">{run.group}</dd></>}
              {run.environment && <><dt className="text-fg-3">Environment</dt><dd>{run.environment}</dd></>}
              <dt className="text-fg-3">Run id</dt><dd className="truncate font-mono text-[12px] text-fg-2" title={run.id}>{run.id}</dd>
            </dl>
          </Card>
        </div>
      </div>
    </Page>
  );
}
