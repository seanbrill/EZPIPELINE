/**
 * Every kind of step the editor adds (2.2.0, f188 ③): its mark, its colour, what it is called
 * and the line under it in the Add menu.
 */
import { Fingerprint, Layers, ListChecks, ShieldCheck, Smartphone, Split, SquareTerminal, TextCursorInput, Zap } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

export type KindId = 'step' | 'substep' | 'approval' | 'confirm' | 'choice' | 'mfa' | 'passkey' | 'switch' | 'action';
export type KindTone = 'neutral' | 'warn' | 'key' | 'run' | 'ok';

export interface Kind { id: KindId; Icon: LucideIcon; tone: KindTone; label: string; hint: string; group: string }

export const KINDS: Kind[] = [
  { id: 'step', Icon: SquareTerminal, tone: 'neutral', label: 'Step', hint: 'A command or a script', group: 'Run' },
  { id: 'substep', Icon: Layers, tone: 'neutral', label: 'Substep', hint: 'Inside the selected step', group: 'Run' },
  { id: 'approval', Icon: ShieldCheck, tone: 'warn', label: 'Approval gate', hint: 'Someone who may approve says yes', group: 'Ask a person' },
  { id: 'confirm', Icon: TextCursorInput, tone: 'warn', label: 'Confirmation', hint: 'Type a phrase to go on', group: 'Ask a person' },
  { id: 'choice', Icon: ListChecks, tone: 'warn', label: 'Choice', hint: 'Pick an option: it can stop the run or pick a path', group: 'Ask a person' },
  { id: 'mfa', Icon: Smartphone, tone: 'key', label: 'Authenticator code', hint: 'A code from their authenticator app', group: 'Verify who it is' },
  { id: 'passkey', Icon: Fingerprint, tone: 'key', label: 'Passkey', hint: 'Touch ID, Face ID or a security key', group: 'Verify who it is' },
  { id: 'switch', Icon: Split, tone: 'run', label: 'Switch', hint: 'Run one of several paths, on an answer or a variable', group: 'Decide' },
  { id: 'action', Icon: Zap, tone: 'ok', label: 'Action', hint: 'A button on the run, or done by itself: CI starting CD', group: 'Later' },
];

/** A step's kind from its `type`. A type the editor does not know reads as a step. */
export const kindOf = (type?: string): Kind => KINDS.find((k) => k.id === type && k.id !== 'step' && k.id !== 'substep') ?? KINDS[0];

export const TONE: Record<KindTone, string> = {
  neutral: 'border-line-2 bg-surface-3 text-fg-2',
  warn: 'border-warn-line bg-warn-soft text-warn',
  key: 'border-[color-mix(in_srgb,#a78bfa_42%,transparent)] bg-[color-mix(in_srgb,#a78bfa_13%,transparent)] text-[#c4b5fd]',
  run: 'border-run-line bg-run-soft text-run',
  ok: 'border-primary-line bg-primary-soft text-primary-hi',
};
