/**
 * The pipeline's own settings, on top of its steps again (2.2.0, f188 ①): name, environment,
 * version, description, the repository it builds (②) and its safety (f190). Folded, one line
 * says them. Safety opens its own card.
 */
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Bot, CalendarClock, ChevronDown, CircleHelp, Fingerprint, GitBranch, KeyRound, Settings2, ShieldCheck, Smartphone, Sparkles, TextCursorInput, User, Workflow } from 'lucide-react';
import { api } from '../../../lib/api';
import { useLive } from '../../../contexts/LiveContext';
import { Button } from '../../ui/Button';
import { Field, Input } from '../../ui/Field';
import { Modal } from '../../ui/Modal';
import { Switch } from '../../ui/Toggle';
import { cx } from '../../ui/cx';
import { EnvSelect } from '../EnvSelect';
import type { Parsed, Safety } from './model';
import { setRootField, setRootSub } from './model';

interface Props { text: string; parsed: Parsed; readOnly: boolean; pipelineId: string; onChange: (n: string | null) => void }

export function SettingsCard({ text, parsed, readOnly, pipelineId, onChange }: Props) {
  const s = parsed.settings;
  const { pipelines } = useLive();
  const group = pipelines.find((p) => p.id === pipelineId)?.group;
  const [open, setOpen] = useState(() => localStorage.getItem('ezp.editor.settings') !== 'folded');
  const [safety, setSafety] = useState(false);
  const fold = () => { setOpen((o) => { localStorage.setItem('ezp.editor.settings', o ? 'folded' : 'open'); return !o; }); };
  const set = (k: string, v: string | boolean) => onChange(setRootField(text, k, v));
  const chips = safetyChips(s.safety, s.requireConfirmation, s.appName);

  return (
    <section className="rounded-card border border-line bg-surface shadow-e1">
      <button type="button" onClick={fold} aria-expanded={open}
        className="flex w-full items-center gap-3 px-4 py-3 text-left">
        <span className="grid size-7 shrink-0 place-items-center rounded-[7px] border border-line-2 bg-surface-2 text-fg-2"><Settings2 className="size-4" /></span>
        <span className="text-[14px] font-semibold">Pipeline settings</span>
        <span className="min-w-0 flex-1 truncate text-[12.5px] text-fg-3">
          {open ? 'the lines above its steps'
            : [s.environment || 'no environment', s.version && `v${s.version}`, s.repository.url && s.repository.url.replace(/^https?:\/\//, ''), chips.length ? `${chips.length} safety rule${chips.length === 1 ? '' : 's'}` : ''].filter(Boolean).join(' · ')}
        </span>
        <ChevronDown className={cx('size-4 shrink-0 text-fg-3 transition-transform', open && 'rotate-180')} />
      </button>
      {open && (
        <div className="flex flex-col gap-3.5 border-t border-line px-4 pb-4 pt-3.5">
          <div className="grid gap-3.5 md:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)_minmax(0,0.6fr)]">
            <Field label="Name"><Input value={s.appName} disabled={readOnly} onChange={(e) => set('appName', e.target.value)} /></Field>
            <Field label="Environment"><EnvSelect value={s.environment} group={group} disabled={readOnly} onChange={(v) => set('environment', v)} /></Field>
            <Field label="Version"><Input mono value={s.version} disabled={readOnly} placeholder="1.0.0" onChange={(e) => set('version', e.target.value)} /></Field>
          </div>
          <Field label="Description">
            <Input value={s.description} disabled={readOnly} placeholder="What it does, in a sentence. Shown under its name on the Pipelines page." onChange={(e) => set('description', e.target.value)} />
          </Field>
          <RepositoryFields text={text} parsed={parsed} readOnly={readOnly} group={group} onChange={onChange} />
          <div className="flex flex-wrap items-center gap-2 pt-0.5">
            <span className="mr-1 text-[12.5px] font-medium text-fg-2">Safety</span>
            {chips.length ? chips.map((c) => (
              <span key={c.key} className={cx('inline-flex h-6 items-center gap-1.5 rounded-full border px-2.5 text-[12px]', c.tone === 'key'
                ? 'border-[color-mix(in_srgb,#a78bfa_42%,transparent)] bg-[color-mix(in_srgb,#a78bfa_12%,transparent)] text-[#c4b5fd]'
                : 'border-warn-line bg-warn-soft text-warn')}>{c.icon}{c.label}</span>
            )) : <span className="text-[12.5px] text-fg-3">Anyone who may run it, and its automations, start it at once.</span>}
            <span className="flex-1" />
            <Button size="sm" variant="ghost" icon={<ShieldCheck className="size-4" />} onClick={() => setSafety(true)}>{readOnly ? 'Safety' : 'Edit safety'}</Button>
          </div>
        </div>
      )}
      {safety && <SafetyModal text={text} parsed={parsed} readOnly={readOnly} onChange={onChange} onClose={() => setSafety(false)} />}
    </section>
  );
}

function safetyChips(sf: Safety, ask: boolean, name: string) {
  const person = sf.startedBy || sf.verify.length > 0 || !!sf.typeToConfirm;
  const out: { key: string; label: string; icon: ReactNode; tone: 'warn' | 'key' }[] = [];
  if (person) out.push({ key: 'person', label: 'Only a person starts it', icon: <User className="size-3" />, tone: 'warn' });
  if (sf.typeToConfirm) out.push({ key: 'phrase', label: `Type “${sf.typeToConfirm || name}” first`, icon: <TextCursorInput className="size-3" />, tone: 'warn' });
  if (sf.verify.includes('authenticator')) out.push({ key: 'mfa', label: 'Authenticator code', icon: <Smartphone className="size-3" />, tone: 'key' });
  if (sf.verify.includes('passkey')) out.push({ key: 'passkey', label: 'Passkey', icon: <Fingerprint className="size-3" />, tone: 'key' });
  if (ask) out.push({ key: 'ask', label: 'Asks “are you sure?”', icon: <CircleHelp className="size-3" />, tone: 'warn' });
  return out;
}

/** The repository, kept once with the pipeline (②): a watch fills itself from it; steps get EZP_REPO_URL and EZP_REPO_BRANCH. */
function RepositoryFields({ text, parsed, readOnly, group, onChange }: { text: string; parsed: Parsed; readOnly: boolean; group?: string | null; onChange: (n: string | null) => void }) {
  const r = parsed.settings.repository;
  const [heads, setHeads] = useState<{ url: string; ok: boolean; branches?: { name: string }[]; error?: string } | null>(null);
  const asked = useRef('');
  useEffect(() => {
    const url = r.url.trim();
    if (!url || /^-/.test(url) || asked.current === url) return;
    const t = window.setTimeout(() => {
      asked.current = url;
      api<{ ok: boolean; branches?: { name: string }[]; error?: string }>('/git-watches/branches', { body: { repoUrl: url, groupPath: group ?? null } })
        .then((h) => setHeads({ url, ...h })).catch((e) => setHeads({ url, ok: false, error: (e as Error).message }));
    }, 700);
    return () => clearTimeout(t);
  }, [r.url, group]);
  const shown = heads && heads.url === r.url.trim() ? heads : null;
  const missing = shown?.ok && r.branch && !shown.branches?.some((b) => b.name === r.branch);
  return (
    <div className="grid gap-3.5 md:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)_minmax(0,0.6fr)]">
      <Field label="Repository" hint={shown && !shown.ok ? <span className="text-warn">{shown.error ?? 'It could not be read.'}</span> : 'A watch on a branch starts from it. Steps get EZP_REPO_URL and EZP_REPO_BRANCH.'}>
        <Input mono leading={<GitBranch />} value={r.url} disabled={readOnly} placeholder="git@github.com:acme/app.git" spellCheck={false}
          onChange={(e) => onChange(setRootSub(text, 'repository', 'url', e.target.value))} />
      </Field>
      <Field label="Branch" hint={missing ? <span className="text-warn">It has no branch {r.branch}.</span> : shown?.ok ? `${shown.branches?.length ?? 0} branches` : undefined}>
        <Input mono list="ezp-repo-branches" value={r.branch} disabled={readOnly || !r.url} placeholder="main" spellCheck={false}
          onChange={(e) => onChange(setRootSub(text, 'repository', 'branch', e.target.value))} />
      </Field>
      <datalist id="ezp-repo-branches">{shown?.branches?.map((b) => <option key={b.name} value={b.name} />)}</datalist>
      <Field label="Read with" hint="Admin › Git keys adds one.">
        <div className="flex h-9 items-center gap-2 rounded-ctl border border-line bg-bg-2/50 px-3 text-[13px] text-fg-2">
          <KeyRound className="size-4 shrink-0 text-fg-3" /><span className="min-w-0 truncate">{group ? `${group}’s git key` : 'the git key'}, if any</span>
        </div>
      </Field>
    </div>
  );
}

/** Who may start it, and what they do first (f190 ①②). Every change is written to the file as it is made. */
function SafetyModal({ text, parsed, readOnly, onChange, onClose }: { text: string; parsed: Parsed; readOnly: boolean; onChange: (n: string | null) => void; onClose: () => void }) {
  const s = parsed.settings;
  const sf = s.safety;
  const checks = sf.verify.length > 0 || !!sf.typeToConfirm;
  const person = sf.startedBy || checks;
  const [phrase, setPhrase] = useState(sf.typeToConfirm);
  const write = (sub: keyof Safety, v: unknown) => onChange(setRootSub(text, 'safety', sub, v));
  const verify = (k: 'authenticator' | 'passkey', on: boolean) => {
    // In the order they are asked: the code, then the passkey.
    const next = (['authenticator', 'passkey'] as const).filter((x) => (x === k ? on : sf.verify.includes(x)));
    write('verify', next);
  };
  return (
    <Modal open onClose={onClose} size="md" icon={<ShieldCheck />} title="Safety" description={`Pipeline settings · ${s.appName || 'this pipeline'}`}
      footer={<Button variant="primary" onClick={onClose}>Done</Button>}>
      <div className="flex flex-col gap-4">
        <div>
          <div className="mb-2 font-mono text-[10.5px] uppercase tracking-[0.1em] text-fg-3">Who may start it</div>
          <div className="flex flex-col gap-2">
            <Choice on={!person} disabled={readOnly || checks} onPick={() => write('startedBy', undefined)}
              title="Anyone who may run it, and automations" sub={checks ? 'Not while something is checked before it starts: only a person can do that.' : 'People, API tokens, agents, the assistant’s Run it, auto deploys and schedules.'} />
            <Choice on={person} disabled={readOnly} onPick={() => write('startedBy', 'person')}
              title="Only a person, from the Run button" sub="Everything else is refused, by the server:">
              <div className="mt-2 flex flex-wrap gap-1.5">
                {[[<KeyRound key="t" className="size-3" />, 'API tokens'], [<Bot key="a" className="size-3" />, 'Agents over MCP'], [<Sparkles key="s" className="size-3" />, 'The assistant'], [<Workflow key="w" className="size-3" />, 'Auto deploy'], [<CalendarClock key="c" className="size-3" />, 'Schedules']].map(([icon, label]) => (
                  <span key={String(label)} className={cx('inline-flex h-6 items-center gap-1.5 rounded-full border px-2.5 text-[12px]', person ? 'border-fail-line bg-fail-soft text-fail line-through' : 'border-line-2 text-fg-3')}>{icon}{label}</span>
                ))}
              </div>
            </Choice>
          </div>
        </div>
        <div>
          <div className="mb-2 font-mono text-[10.5px] uppercase tracking-[0.1em] text-fg-3">Before it starts, in this order</div>
          <div className="flex flex-col gap-2">
            <Check icon={<Smartphone className="size-4" />} tone="key" title="An authenticator code" sub="From the app of the person running it"
              on={sf.verify.includes('authenticator')} disabled={readOnly} onChange={(on) => verify('authenticator', on)} />
            <Check icon={<Fingerprint className="size-4" />} tone="key" title="A passkey" sub="Touch ID, Face ID or a security key"
              on={sf.verify.includes('passkey')} disabled={readOnly} onChange={(on) => verify('passkey', on)} />
            <Check icon={<TextCursorInput className="size-4" />} tone="warn" title="Type a phrase" sub="For pipelines that destroy something"
              on={!!sf.typeToConfirm} disabled={readOnly} onChange={(on) => { const p = phrase.trim() || s.appName; setPhrase(p); write('typeToConfirm', on ? p : undefined); }} />
            {!!sf.typeToConfirm && (
              <div className="grid grid-cols-[88px_minmax(0,1fr)] items-center gap-x-3 gap-y-1 pl-4">
                <span className="text-[13px] text-fg-2">Phrase</span>
                <Input mono value={phrase} disabled={readOnly} placeholder={s.appName}
                  onChange={(e) => setPhrase(e.target.value)}
                  onBlur={() => { const p = phrase.trim() || s.appName; setPhrase(p); write('typeToConfirm', p); }} />
                <span />
                <span className="text-[12px] text-fg-3">Left empty, the pipeline’s name. Capitals and spaces at the ends do not count.</span>
              </div>
            )}
            <Check icon={<CircleHelp className="size-4" />} tone="neutral" title="Ask “are you sure?”" sub="One more click, for a pipeline that changes production"
              on={s.requireConfirmation} disabled={readOnly} onChange={(on) => onChange(setRootField(text, 'requireConfirmation', on))} />
          </div>
        </div>
        <p className="text-[12px] leading-relaxed text-fg-3">
          What is checked counts for one run, for two minutes. Retry and Roll back ask again. Someone with no authenticator app or passkey yet adds one in Account › Sign-in before they can start it.
        </p>
      </div>
    </Modal>
  );
}

function Choice({ on, disabled, onPick, title, sub, children }: { on: boolean; disabled?: boolean; onPick: () => void; title: string; sub: string; children?: ReactNode }) {
  return (
    <button type="button" role="radio" aria-checked={on} disabled={disabled} onClick={onPick}
      className={cx('flex w-full items-start gap-3 rounded-box border px-3.5 py-3 text-left transition-colors disabled:cursor-not-allowed',
        on ? 'border-primary-line bg-primary-soft/40' : 'border-line bg-surface-2/60 hover:border-line-2', disabled && !on && 'opacity-60')}>
      <span className={cx('mt-0.5 grid size-4 shrink-0 place-items-center rounded-full border-[1.5px]', on ? 'border-primary' : 'border-line-3')}>
        {on && <span className="size-2 rounded-full bg-primary" />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[13.5px] font-medium text-fg">{title}</span>
        <span className="block text-[12.5px] text-fg-3">{sub}</span>
        {children}
      </span>
    </button>
  );
}

function Check({ icon, tone, title, sub, on, disabled, onChange }: { icon: ReactNode; tone: 'key' | 'warn' | 'neutral'; title: string; sub: string; on: boolean; disabled?: boolean; onChange: (on: boolean) => void }) {
  return (
    <div className="flex items-center gap-3 rounded-box border border-line bg-surface-2/60 px-3.5 py-2.5">
      <span className={cx('grid size-8 shrink-0 place-items-center rounded-[7px] border', tone === 'key'
        ? 'border-[color-mix(in_srgb,#a78bfa_42%,transparent)] bg-[color-mix(in_srgb,#a78bfa_13%,transparent)] text-[#c4b5fd]'
        : tone === 'warn' ? 'border-warn-line bg-warn-soft text-warn' : 'border-line-2 bg-surface-3 text-fg-2')}>{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block text-[13.5px] font-medium">{title}</span>
        <span className="block text-[12.5px] text-fg-3">{sub}</span>
      </span>
      <Switch checked={on} disabled={disabled} onChange={onChange} label={<span className="sr-only">{title}</span>} />
    </div>
  );
}
