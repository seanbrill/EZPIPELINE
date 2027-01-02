export type CodeEdit = 'type' | 'paste' | 'clear-here' | 'clear-previous';

export const CODE_LENGTH = 6;

/** Six slots, '' for an empty box, from a string of digits. */
export function toSlots(value: string): string[] {
  return Array.from({ length: CODE_LENGTH }, (_, i) => value[i] ?? '');
}

/** Typing in box `index` replaces its digit; a non-digit clears it. */
export function typeDigit(slots: readonly string[], index: number, raw: string): string[] {
  const digit = raw.replace(/\D/g, '').slice(-1);
  return slots.map((s, i) => (i === index ? digit : s));
}

export function clearSlot(slots: readonly string[], index: number): string[] {
  return slots.map((s, i) => (i === index ? '' : s));
}

/**
 * Which of the six boxes gets focus after an edit.
 * 'clear-here': a filled box was emptied, so the person retypes in it.
 * 'clear-previous': Backspace in an empty box emptied the box before it.
 * 'type': the next empty box after the one typed in, else the last box.
 * 'paste': the first empty box, else the last box.
 */
export function nextCodeFocus(edit: CodeEdit, index: number, slots: readonly string[]): number {
  const last = CODE_LENGTH - 1;
  if (edit === 'clear-here') return index;
  if (edit === 'clear-previous') return Math.max(index - 1, 0);
  const from = edit === 'type' ? index + 1 : 0;
  for (let i = from; i <= last; i++) if (!slots[i]) return i;
  return last;
}
