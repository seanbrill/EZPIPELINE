/**
 * The Run dialog's checks (2.2.0, f190 ②): an authenticator code, a passkey, the phrase, in that
 * order, before a run of a pipeline that asks for them. Each is checked by the server as it is
 * done (POST /pipelines/:id/proof), which gives a proof back: this person, this pipeline, one run,
 * two minutes. Run sends them; the server refuses a run without them.
 */
import { useCallback, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { Check as Tick, Fingerprint, Play, Smartphone, TextCursorInput } from 'lucide-react';
import { format } from 'date-fns';
import { api } from '../../lib/api';
import { SafetyContext } from '../../contexts/safety';
import type { Check, Checked } from '../../contexts/safety';
import { checksOf, confirmWords } from '../../contexts/safety';
import { Button } from '../ui/Button';
import { Input } from '../ui/Field';
import { Modal } from '../ui/Modal';
import { cx } from '../ui/cx';
import { CodeEntry, KeyEntry } from '../verify/Verify';
import { useSignInInfo } from '../verify/useSignInInfo';

const NAME: Record<Check, string> = { mfa: 'Code', passkey: 'Passkey', phrase: 'Type' };
const norm = (s: string) => s.trim().replace(/\s+/g, ' ').toLocaleLowerCase();

interface Ask { p: Checked; what: string; checks: Check[]; resolve: (proofs: string[] | null) => void }

export function SafetyProvider({ children }: { children: ReactNode }) {
  const [ask, setAsk] = useState<Ask | null>(null);
  const check = useCallback((p: Checked, what: string, only?: Check[]) => {
    const checks = only?.length ? checksOf(p).filter((c) => only.includes(c)).concat(only.filter((c) => !checksOf(p).includes(c))) : checksOf(p);
    if (!checks.length) return Promise.resolve([] as string[]);
    return new Promise<string[] | null>((resolve) => setAsk({ p, what, checks, resolve }));
  }, []);
  const value = useMemo(() => ({ check }), [check]);
  return (
    <SafetyContext.Provider value={value}>
      {children}
      {ask && <RunChecks key={`${ask.p.id}-${ask.what}`} ask={ask} onDone={(proofs) => { ask.resolve(proofs); setAsk(null); }} />}
    </SafetyContext.Provider>
  );
}

function RunChecks({ ask, onDone }: { ask: Ask; onDone: (proofs: string[] | null) => void }) {
  const { p, what, checks } = ask;
  const info = useSignInInfo();
  const [proofs, setProofs] = useState<Partial<Record<Check, { proof: string; at: number }>>>({});
  const [phrase, setPhrase] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const at = checks.findIndex((c) => !proofs[c]);
  const current = at < 0 ? null : checks[at];
  const done = at < 0;
  const want = p.safety?.typeToConfirm ?? p.appName;

  /** Ask the server; it checks, and gives a proof back. Throws (for the code boxes) when it is not right. */
  const prove = async (c: Check, body: Record<string, unknown>) => {
    setError(null);
    try {
      const r = await api<{ proof: string }>(`/pipelines/${encodeURIComponent(p.id)}/proof`, { body: { check: c, ...body } });
      setProofs((x) => ({ ...x, [c]: { proof: r.proof, at: Date.now() } }));
    } catch (e) {
      if (c === 'phrase') setError((e as Error).message);
      throw e;
    }
  };
  const run = () => onDone(checks.map((c) => proofs[c]!.proof));
  const last = checks.filter((c) => proofs[c]).at(-1);

  return (
    <Modal open onClose={() => onDone(null)} size="md" title={`${what} ${p.appName}`}
      description={p.requireConfirmation ? confirmWords(p) : undefined}
      onSubmit={done ? run : undefined}
      footerStart={<Button variant="ghost" onClick={() => onDone(null)}>Cancel</Button>}
      footer={<Button variant={p.environment ? 'danger-solid' : 'primary'} icon={<Play className="size-4" />} disabled={!done} onClick={run}>{what}</Button>}>
      <ol className="mb-5 flex items-center gap-2" aria-label="Checks">
        {checks.map((c, i) => (
          <li key={c} className="flex min-w-0 flex-1 items-center gap-2 last:flex-none">
            <span className={cx('grid size-5 shrink-0 place-items-center rounded-full border text-[11px] font-semibold',
              proofs[c] ? 'border-primary bg-primary text-primary-ink' : c === current ? 'border-fg text-fg' : 'border-line-3 text-fg-3')}>
              {proofs[c] ? <Tick className="size-3" strokeWidth={3} /> : i + 1}
            </span>
            <span className={cx('shrink-0 text-[13px]', proofs[c] ? 'text-primary-hi' : c === current ? 'text-fg' : 'text-fg-3')}>{NAME[c]}</span>
            {i < checks.length - 1 && <span className={cx('h-px min-w-4 flex-1', proofs[c] ? 'bg-primary' : 'bg-line-2')} />}
          </li>
        ))}
      </ol>

      {current === 'mfa' && (
        <Stage icon={<Smartphone className="size-6" />} title="Your authenticator code" text={`${p.appName} asks for a code from your authenticator app before it starts.`}>
          <div className="flex justify-center"><CodeEntry info={info} busy={busy} onSubmit={async (a) => { setBusy(true); try { await prove('mfa', a); } finally { setBusy(false); } }} /></div>
        </Stage>
      )}
      {current === 'passkey' && (
        <Stage icon={<Fingerprint className="size-6" />} title={info?.touchId.on ? 'Verify with Touch ID' : 'Your passkey'} text={`${p.appName} asks for a passkey before it starts.`}>
          <KeyEntry info={info} busy={busy} reason={`start ${p.appName}`} onSubmit={async (a) => { setBusy(true); try { await prove('passkey', a); } finally { setBusy(false); } }} />
        </Stage>
      )}
      {current === 'phrase' && (
        <Stage icon={<TextCursorInput className="size-6" />} title={<>Type <code className="rounded-[5px] border border-line-2 bg-bg-2 px-1.5 font-mono text-[15px]">{want}</code></>} text="So nobody starts it by a slip of the hand.">
          <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (norm(phrase) === norm(want)) { setBusy(true); void prove('phrase', { phrase }).catch(() => undefined).finally(() => setBusy(false)); } }}>
            <Input mono autoFocus value={phrase} placeholder={want} aria-label={`Type ${want}`} spellCheck={false} autoComplete="off"
              onChange={(e) => { setPhrase(e.target.value); setError(null); }} className="flex-1" />
            <Button type="submit" variant="primary" loading={busy} disabled={norm(phrase) !== norm(want)}>Continue</Button>
          </form>
          {error && <p role="alert" className="mt-2 text-[12.5px] text-fail">{error}</p>}
        </Stage>
      )}
      {done && (
        <Stage icon={<Tick className="size-6" />} tone="ok" title="Checked" text={`Run starts ${p.appName} now.`} />
      )}

      <p className="mt-5 border-t border-line pt-3 text-[12px] text-fg-3">
        {last && proofs[last] ? `${NAME[last] === 'Type' ? 'Phrase' : NAME[last]} checked · ${format(proofs[last]!.at, 'HH:mm')}. ` : ''}
        What is checked counts for this one run, for two minutes. Retry and Run again ask again.
      </p>
    </Modal>
  );
}

function Stage({ icon, title, text, tone, children }: { icon: ReactNode; title: ReactNode; text: string; tone?: 'ok'; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-3 text-center">
      <span className={cx('grid size-14 place-items-center rounded-full border', tone === 'ok'
        ? 'border-primary-line bg-primary-soft text-primary-hi'
        : 'border-[color-mix(in_srgb,#a78bfa_42%,transparent)] bg-[color-mix(in_srgb,#a78bfa_13%,transparent)] text-[#c4b5fd]')}>{icon}</span>
      <h3 className="text-[17px] font-semibold">{title}</h3>
      <p className="max-w-[420px] text-[13.5px] text-fg-2">{text}</p>
      {children && <div className="mt-1 w-full text-left">{children}</div>}
    </div>
  );
}
