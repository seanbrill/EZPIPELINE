/**
 * What a gate asks, on its run (2.2.0, design f189): type a phrase, pick an option, a code from
 * your app, or your passkey. Shown under the block while the run waits there; Stop the run is
 * always beside it. An approval keeps its own Approve (ApprovalModal), with the commits.
 *
 * Only a person answers, signed in, now: the server checks a code or a passkey against whoever
 * answers, not whoever started the run (POST /builds/:id/answer).
 */
import { useState } from 'react';
import { CircleX, Fingerprint, ListChecks, Smartphone, TextCursorInput } from 'lucide-react';
import { api } from '../../lib/api';
import type { CodeAnswer, KeyAnswer } from '../../lib/verify';
import { useToast } from '../../contexts/ToastContext';
import { useLive } from '../../contexts/LiveContext';
import type { BuildHistoryEntry, RunStep } from '../../types/build';
import { Button } from '../ui/Button';
import { Input } from '../ui/Field';
import { IconTile } from '../ui/Modal';
import { cx } from '../ui/cx';
import { CodeEntry, KeyEntry } from '../verify/Verify';
import { useSignInInfo } from '../verify/useSignInInfo';
import { useRunActions } from './useRunActions';

/** As the server compares: spaces at the ends and capitals do not count, nor doubled spaces. */
const norm = (s: string) => s.trim().replace(/\s+/g, ' ').toLocaleLowerCase();

export function GateCard({ run, step, canAnswer, pipelineName }: { run: BuildHistoryEntry; step: RunStep; canAnswer: boolean; pipelineName: string }) {
  const toast = useToast();
  const { refresh } = useLive();
  const actions = useRunActions();
  const info = useSignInInfo();
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const g = step.gate ?? {};

  /** Send the answer. Throws (for the code boxes to clear) when it is refused. */
  const answer = async (body: Record<string, unknown>, label: string) => {
    setBusy(label); setError(null);
    try {
      const r = await api<{ ok: boolean; stopped: boolean }>(`/builds/${run.id}/answer`, { body: { step: step.name, ...body } });
      if (r.stopped) toast.info(`${run.pipelineName} #${run.buildNumber} stopped at ${step.name}`, { description: `You answered “${label}”.` });
      else toast.success(`${run.pipelineName} #${run.buildNumber} goes on`);
      void refresh();
    } catch (e) {
      setError((e as Error).message);
      void refresh();
      throw e;
    } finally { setBusy(null); }
  };
  const quiet = (p: Promise<unknown>) => p.catch(() => undefined);

  const stopRun = !canAnswer ? null : (
    <Button variant="ghost" icon={<CircleX className="size-4" />} onClick={() => void actions.reject(run)}>Stop the run</Button>
  );

  let icon = <TextCursorInput />, title: React.ReactNode = step.name, sub: React.ReactNode = null, body: React.ReactNode = null, foot: React.ReactNode = null;
  switch (step.type) {
    case 'confirm': {
      const phrase = g.phrase ?? pipelineName;
      const ok = norm(typed) === norm(phrase);
      title = <>Type <code className="mx-0.5 rounded-[5px] border border-line-2 bg-bg-2 px-1.5 py-px font-mono text-[13px]">{phrase}</code> to go on</>;
      sub = 'So nobody goes on by a slip of the hand.';
      body = canAnswer && (
        <form className="flex flex-wrap items-center gap-2.5" onSubmit={(e) => { e.preventDefault(); if (ok) void quiet(answer({ answer: typed }, phrase)); }}>
          <Input mono autoFocus value={typed} onChange={(e) => { setTyped(e.target.value); setError(null); }} placeholder={phrase} aria-label={`Type ${phrase}`}
            className="min-w-[220px] flex-1" spellCheck={false} autoComplete="off" />
          <Button type="submit" variant="primary" disabled={!ok} loading={!!busy}>Continue</Button>
          {stopRun}
        </form>
      );
      foot = 'Letters must match; capitals and spaces at the ends do not count.';
      break;
    }
    case 'choice': {
      icon = <ListChecks />;
      sub = g.question;
      const opts = g.options ?? [];
      const stops = opts.filter((o) => o.stop).map((o) => o.label);
      body = canAnswer && (
        <div className="flex flex-wrap items-center gap-2">
          {opts.map((o) => (
            <Button key={o.label} variant={o.stop ? 'danger' : 'secondary'} icon={o.stop ? <CircleX className="size-4" /> : undefined}
              loading={busy === o.label} disabled={!!busy && busy !== o.label}
              onClick={() => void quiet(answer({ answer: o.label }, o.label))}>{o.label}</Button>
          ))}
          {!stops.length && stopRun}
        </div>
      );
      foot = <>
        {stops.length ? `${stops.map((s) => `“${s}”`).join(' or ')} stops the run here. ` : ''}
        The answer is kept as <code className="font-mono text-[11.5px]">{`\${{ steps.${g.id ?? 'id'}.answer }}`}</code> for the steps after it.
      </>;
      break;
    }
    case 'mfa':
      icon = <Smartphone />;
      sub = 'The 6-digit code from your authenticator app.';
      body = canAnswer && <CodeEntry info={info} busy={!!busy} onSubmit={(a: CodeAnswer) => answer(a, 'a code')} />;
      foot = 'Whoever answers checks it is them, now: their own app, not the app of the person who started the run.';
      break;
    case 'passkey':
      icon = <Fingerprint />;
      sub = 'Touch ID, Face ID, Windows Hello or a security key.';
      body = canAnswer && <KeyEntry info={info} busy={!!busy} reason={`go on with ${run.pipelineName} #${run.buildNumber}`} onSubmit={(a: KeyAnswer) => answer(a, 'a passkey')} />;
      foot = 'Whoever answers checks it is them, now, with their own passkey.';
      break;
  }

  return (
    <section aria-label={`${step.name}: waiting for you`}
      className="rounded-card border border-warn-line bg-[color-mix(in_srgb,var(--warn)_5%,var(--surface))] p-4 shadow-e1">
      <div className="flex items-start gap-3">
        <IconTile tone="warn">{icon}</IconTile>
        <div className="min-w-0 flex-1 pt-0.5">
          <h2 className="text-[15px] font-semibold leading-tight text-fg">{title}</h2>
          {sub && <p className="mt-1 text-[13px] text-fg-2">{sub}</p>}
        </div>
      </div>
      {canAnswer ? (
        <div className={cx('mt-3.5', (step.type === 'mfa' || step.type === 'passkey') && 'flex flex-wrap items-end justify-between gap-3')}>
          <div className={cx((step.type === 'mfa' || step.type === 'passkey') && 'min-w-0 flex-1 md:max-w-[440px]')}>{body}</div>
          {(step.type === 'mfa' || step.type === 'passkey') && stopRun}
        </div>
      ) : (
        <p className="mt-3 text-[13px] text-fg-2">Someone who may run {pipelineName} answers this. You can see the run, but not go on with it.</p>
      )}
      {error && step.type !== 'mfa' && step.type !== 'passkey' && <p role="alert" className="mt-2.5 text-[12.5px] text-fail">{error}</p>}
      {foot && <p className="mt-3 border-t border-line pt-2.5 text-[12px] text-fg-3">{foot}</p>}
    </section>
  );
}
