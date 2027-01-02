/**
 * A pipeline as one line (2.1.0, design f178): the Pipelines tree no longer
 * draws run blocks. Icon, name, environment, "asks first"; then its last run:
 * state, the step it is on or stopped at, its number, when; Run; ⋯.
 * The whole row opens the pipeline's page, where its runs, steps and logs are.
 */
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, Check, MoreHorizontal, Play, Settings, ShieldCheck, Star, Workflow, X } from 'lucide-react';
import { formatDistanceToNowStrict } from 'date-fns';
import type { BuildHistoryEntry, PipelineInfo } from '../../types/build';
import { Button, IconButton } from '../ui/Button';
import { EnvTag } from '../ui/EnvTag';
import { PlaceTag } from '../ui/PlaceTag';
import { Menu } from '../ui/Menu';
import type { MenuEntry } from '../ui/Menu';
import { cx } from '../ui/cx';
import { useStarred } from '../../hooks/useStarred';
import { usePipelineMenu } from '../pipeline/PipelineMenu';
import { ApprovalModal } from './ApprovalModal';
import { StepIcon } from './status';
import { waitingAt } from './gates';
import { lastRunLine, stateIcon } from './lastRun';
import { useRunActions } from './useRunActions';

const short = (iso: string) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  if (Date.now() - d.getTime() < 60_000) return 'just now';
  return `${formatDistanceToNowStrict(d).replace(/ seconds?/, 's').replace(/ minutes?/, 'm').replace(/ hours?/, 'h').replace(/ days?/, 'd').replace(/ months?/, 'mo').replace(/ years?/, 'y')} ago`;
};

export function PipelineRow({ pipeline: p, run: r, className }: { pipeline: PipelineInfo; run?: BuildHistoryEntry; className?: string }) {
  const nav = useNavigate();
  const actions = useRunActions();
  const menu = usePipelineMenu(p);
  const starred = useStarred();
  const isStar = starred.isStarred('pipeline', p.id);
  const [approving, setApproving] = useState(false);
  const canRun = p.permissions?.canRun !== false;
  const line = lastRunLine(r);
  // A gate that asks something (2.2.0) is answered on its run, not with Approve.
  const gate = r && line.state === 'approval' ? waitingAt(r) : undefined;
  const asks = gate && gate.type !== 'approval' ? gate : undefined;
  const href = `/pipelines/${encodeURIComponent(p.id)}`;
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();

  const items: MenuEntry[] = [
    { label: 'Pipeline settings', icon: <Settings className="size-4" />, onSelect: () => nav(`${href}/steps`) },
    { label: isStar ? 'Unstar' : 'Star', icon: <Star className="size-4" />, onSelect: () => starred.toggle('pipeline', p.id) },
    ...(menu.items.length ? [{ separator: true } as const, ...menu.items] : []),
  ];

  // Below sm (640px) a row keeps its name, environment, last-run state icon and buttons: the
  // state text, step progress, number and time would push the name and buttons off a phone.
  // The waiting row takes two lines there, so its Approve and Reject get a full-width line.
  const twoLine = line.state === 'approval';
  return (
    <div className={cx('group/row relative flex min-h-[46px] items-center gap-3 rounded-box border bg-surface py-1.5 pl-2.5 pr-2 transition-colors',
      twoLine ? 'border-warn-line shadow-[inset_3px_0_0_var(--warn)] max-sm:flex-wrap max-sm:gap-y-2' : 'border-line hover:border-line-2 hover:bg-surface-2', className)}>
      <Link to={href} aria-label={`Open ${p.appName}`} className="absolute inset-0 rounded-[inherit] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary" />
      <span className="grid size-7 shrink-0 place-items-center rounded-[7px] border border-line-2 bg-bg-2 text-fg-3 max-sm:hidden"><Workflow className="size-3.5" /></span>
      <span className={cx('flex min-w-0 flex-1 items-center gap-2', twoLine && 'max-sm:order-2')}>
        <span className="min-w-0 truncate text-[14px] font-semibold">{p.appName}</span>
        {isStar && <Star className="size-3 shrink-0 text-warn" fill="currentColor" aria-label="Starred" />}
        {/* EnvTag is shrink-0 and up to 14rem wide, so below sm it is capped at half the name's span
            and clipped there; otherwise a long environment takes the whole name and spills onto the state icon. */}
        {p.environment && (
          <span className="flex max-sm:max-w-[50%] max-sm:overflow-hidden">
            <EnvTag env={p.environment} group={p.group} />
          </span>
        )}
        <PlaceTag className="max-sm:hidden" runner={p.runsOn} compact />
        {p.requireConfirmation && (
          <span className="inline-flex shrink-0 items-center gap-1 text-[12px] text-fg-3 max-md:hidden" title="Asks to be confirmed before it runs">
            <ShieldCheck className="size-3.5" aria-hidden="true" />asks first
          </span>
        )}
      </span>
      <span className={cx('flex min-w-0 shrink items-center gap-2 whitespace-nowrap text-[12.5px]', twoLine && 'max-sm:order-1')} title={line.title ?? line.text}>
        <StepIcon state={stateIcon(line.state)} size={16} />
        <span className={cx('min-w-0 max-w-[16rem] truncate max-sm:hidden', line.tone)}>{line.text}</span>
        {line.progress && <span className="font-mono text-[11.5px] text-fg-3 max-sm:hidden">{line.progress}</span>}
        {r && <span className="font-mono text-[12px] text-fg-3 max-sm:hidden">#{r.buildNumber}</span>}
        {r && <span className="w-[62px] text-[12px] text-fg-3 max-sm:hidden">{short(r.startTime)}</span>}
      </span>
      {/* Below sm this wrapper is dropped, so its two parts sit in the row directly and can be ordered. */}
      <span className="relative z-[1] flex shrink-0 items-center gap-1 max-sm:contents" onClick={stop}>
        <span className={cx('relative z-[1] flex shrink-0 items-center gap-1', twoLine && 'max-sm:order-4 max-sm:w-full')}>
          {canRun && r && asks && (
            <Button size="sm" variant="primary" icon={<ArrowRight className="size-3.5" />} onClick={() => nav(`/runs/${r.id}`)}>Answer</Button>
          )}
          {canRun && r && line.state === 'approval' && !asks && (
            <>
              <Button size="sm" variant="primary" icon={<Check className="size-3.5" />} className="max-sm:h-11 max-sm:flex-1" onClick={() => setApproving(true)}>Approve</Button>
              <IconButton size="sm" label="Reject" className="text-fail max-sm:size-11" onClick={() => void actions.reject(r)}><X className="size-4" /></IconButton>
            </>
          )}
          {canRun && line.state !== 'approval' && (
            <Button size="sm" icon={<Play className="size-3.5 text-primary" />} className="max-sm:h-9 max-sm:w-9 max-sm:!px-0" onClick={() => void actions.run(p, { open: true })}>
              <span className="max-sm:sr-only">Run</span>
            </Button>
          )}
        </span>
        <span className={cx('relative z-[1] flex shrink-0 items-center', twoLine && 'max-sm:order-3')}>
          <Menu title={p.appName} items={items} trigger={<IconButton size="sm" label={`More for ${p.appName}`}><MoreHorizontal className="size-4" /></IconButton>} />
        </span>
      </span>
      {r && approving && <ApprovalModal run={r} open onClose={() => setApproving(false)} />}
      {menu.dialogs}
    </div>
  );
}
