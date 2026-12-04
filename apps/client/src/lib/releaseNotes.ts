/**
 * A release's notes (2.1.0, design f182): NOTES.md, which the release script writes from the
 * version commit's message (scripts/release-notes.mjs) and the app's updater reads:
 *
 *   # EZPipeline 2.1.0
 *   _2026-12-04_
 *   A summary line
 *   New:
 *   - **In a container, or natively.** Choose how it runs…
 *   Better:
 *   - Pipelines are one row each.
 *
 * What's new shows New, Better and Fixed when the notes have them (anything else is for
 * whoever reads the commit), and every bullet when they have none.
 */

export interface NoteItem { lead: string | null; text: string }
export interface NoteSection { title: string | null; items: NoteItem[] }
export interface ReleaseNotes { version: string | null; date: string | null; summary: string | null; sections: NoteSection[] }

const SHOWN = /^(new|better|improved|changed|fixed|fixes)$/i;
const HEADING = /^(?:#{2,3}\s+(.+?)|([A-Z][A-Za-z ]{1,30})):?\s*$/;
const NAMES: Record<string, string> = { new: 'New', better: 'Better', improved: 'Better', changed: 'Better', fixed: 'Fixed', fixes: 'Fixed' };

export function parseNotes(md: string | null | undefined): ReleaseNotes | null {
  if (!md || !md.trim()) return null;
  const out: ReleaseNotes = { version: null, date: null, summary: null, sections: [] };
  let section: NoteSection | null = null;
  let item: NoteItem | null = null;
  let inSummary = false;
  for (const raw of md.replace(/\r\n/g, '\n').split('\n')) {
    const t = raw.trim();
    if (!t) { item = null; inSummary = false; continue; }
    const h1 = /^#\s+(.+)$/.exec(t);
    if (h1 && !out.version && !section) { out.version = h1[1].replace(/^EZPipeline\s+/i, '').trim(); continue; }
    const date = /^_(\d{4}-\d{2}-\d{2})_$/.exec(t);
    if (date && !out.date) { out.date = date[1]; continue; }
    const bullet = /^[-*]\s+(.+)$/.exec(t);
    if (bullet) {
      if (!section) out.sections.push(section = { title: null, items: [] });
      section.items.push(item = { lead: null, text: bullet[1] });
      inSummary = false;
      continue;
    }
    if (item && /^\s/.test(raw)) { item.text += ` ${t}`; continue; }
    const h = !raw.startsWith(' ') && (t.endsWith(':') || t.startsWith('#')) ? HEADING.exec(t) : null;
    if (h) {
      const name = (h[1] ?? h[2]).trim();
      out.sections.push(section = { title: NAMES[name.toLowerCase()] ?? name, items: [] });
      item = null;
      inSummary = false;
      continue;
    }
    // A paragraph: the first one, before any section, is the summary; the rest are for the commit.
    if (inSummary) out.summary += ` ${t}`;
    else if (!out.summary && !section) { out.summary = t; inSummary = true; }
  }
  for (const s of out.sections) for (const it of s.items) {
    const m = /^\*\*(.+?)\*\*\s*(.*)$/.exec(it.text);
    if (m) { it.lead = m[1].trim(); it.text = m[2].trim(); }
  }
  out.sections = out.sections.filter((s) => s.items.length);
  return out;
}

/** The sections What's new shows: New, Better and Fixed when there are any, else all. */
export function shownSections(n: ReleaseNotes | null): NoteSection[] {
  if (!n) return [];
  const known = n.sections.filter((s) => s.title && SHOWN.test(s.title));
  return known.length ? known : n.sections;
}

const plain = (s: string) => s.replace(/\*\*(.+?)\*\*/g, '$1').replace(/`([^`]+)`/g, '$1');

/** The card's lines: the first `count` notes, each its bold lead or its first sentence. */
export function headlines(n: ReleaseNotes | null, count = 3): string[] {
  const items = shownSections(n).flatMap((s) => s.items);
  const lines = items.slice(0, count).map((it) => plain(it.lead ?? it.text).replace(/(?:[.:;]\s|\s\().*$/, '').replace(/[.:;]$/, '').trim());
  if (!lines.length && n?.summary) return [plain(n.summary)];
  return lines.filter(Boolean);
}
