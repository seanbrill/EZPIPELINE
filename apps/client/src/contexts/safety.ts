/**
 * Checks before a run starts (2.2.0, f190): the Run dialog's stepper, asked for from anywhere a
 * run is started (Run, Retry, Roll back). It resolves with the proofs the server gave, or null
 * when the person cancelled.
 */
import { createContext, useContext } from 'react';
import type { PipelineInfo } from '../types/build';

export type Check = 'mfa' | 'passkey' | 'phrase';
export type Checked = Pick<PipelineInfo, 'id' | 'appName' | 'safety' | 'environment'> & Partial<Pick<PipelineInfo, 'requireConfirmation' | 'confirmMessage'>>;

/** What "are you sure?" says (f194): the pipeline's own words, or a line that claims nothing about what it does. */
export const ASKS_FIRST = 'It asks to be confirmed before each run.';
export const confirmWords = (p: Partial<Pick<PipelineInfo, 'confirmMessage'>>) => p.confirmMessage?.trim() || ASKS_FIRST;

/** In the order they are asked: the code, the passkey, the phrase. */
export function checksOf(p: Pick<PipelineInfo, 'safety'> | undefined): Check[] {
  const s = p?.safety;
  if (!s) return [];
  return [...(s.verify?.includes('authenticator') ? ['mfa' as const] : []), ...(s.verify?.includes('passkey') ? ['passkey' as const] : []), ...(s.typeToConfirm ? ['phrase' as const] : [])];
}

export interface SafetyApi {
  /** `what` names the run: "Run", "Retry from Build", "Roll back to #12". `only`: the checks the server asked for. */
  check: (p: Checked, what: string, only?: Check[]) => Promise<string[] | null>;
}

export const SafetyContext = createContext<SafetyApi | null>(null);

export function useSafety(): SafetyApi {
  const c = useContext(SafetyContext);
  if (!c) throw new Error('useSafety needs a SafetyProvider');
  return c;
}
