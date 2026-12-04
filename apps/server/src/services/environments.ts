/**
 * Environments (2.1.0, design f180): one list for everywhere, kept by admins,
 * and what a group adds or colours differently for itself and the groups
 * inside it. The nearest group wins.
 *
 * A pipeline's YAML keeps the name (`environment: prod`); this only says which
 * names there are and how they look. A name no list has (from an import, or
 * typed into the YAML) still shows, grey, and can be added.
 *
 * Colours are one of PALETTE, or a #rrggbb.
 */
import fs from "fs";
import EZPipelineController from "../controllers/EZPipelineController.js";
import { DatabaseService } from "./Database.js";
import { SettingsService } from "./SettingsService.js";
import { safeEnvironment, withEnvironment } from "./setup.js";

export const PALETTE = ["emerald", "teal", "cyan", "blue", "violet", "pink", "rose", "orange", "amber", "slate"] as const;

export interface EnvRow { scope: string; name: string; color: string }
export interface EnvList {
  /** Everywhere's, with how many pipelines wear each. */
  everywhere: (EnvRow & { pipelines: number })[];
  /** Per group: what it adds and what it colours differently, nearest wins. */
  groups: Record<string, EnvRow[]>;
  /** Names pipelines wear that no list has, with how many wear each. */
  unlisted: { name: string; pipelines: number; groups: string[] }[];
  palette: readonly string[];
}

const err = (status: number, message: string) => Object.assign(new Error(message), { status });
const db = () => DatabaseService.getInstance().getDb();
const SEEDED = "environments.seeded";

export function safeColor(v: unknown): string {
  const c = String(v ?? "").trim().toLowerCase();
  if ((PALETTE as readonly string[]).includes(c) || /^#[0-9a-f]{6}$/.test(c)) return c;
  throw err(400, `A colour is one of ${PALETTE.join(", ")}, or a #rrggbb.`);
}

export function cleanScope(v: unknown): string {
  const parts = String(v ?? "").split(/[\\/]/).filter(Boolean);
  if (parts.some((p) => p === "." || p === ".." || p.startsWith("."))) throw err(400, "Bad group name.");
  return parts.join("/");
}

/** A first guess at a colour for a name, used once, when the list is first made. */
export function guessColor(name: string): string {
  const n = name.toLowerCase();
  if (/prod|live/.test(n)) return "amber";
  if (/stag|preprod/.test(n)) return "violet";
  if (/dev|local/.test(n)) return "blue";
  if (/qa|test|uat|preview/.test(n)) return "cyan";
  return "slate";
}

const groupOf = (g?: string) => (g ?? "").split(/[\\/]/).filter(Boolean).join("/");
const within = (g: string, scope: string) => !scope || g === scope || g.startsWith(`${scope}/`);
const ancestors = (scope: string) => {
  const parts = scope.split("/").filter(Boolean);
  return ["", ...parts.slice(0, -1).map((_, i) => parts.slice(0, i + 1).join("/"))];
};

function targets() {
  return EZPipelineController.instance?.targets ?? [];
}

/** The first time, the list is made from what the pipelines already wear (or dev, staging, prod). */
function seed(): void {
  const s = SettingsService.getInstance();
  if (s.get(SEEDED)) return;
  const have = db().prepare(`SELECT COUNT(*) AS n FROM environments`).get() as { n: number };
  if (have.n === 0) {
    const seen = new Map<string, string>();
    for (const t of targets()) {
      const e = String(t.environment ?? "").trim();
      if (e && !seen.has(e.toLowerCase())) {
        try { seen.set(e.toLowerCase(), safeEnvironment(e)!); } catch { /* not a name we can keep: it shows as unlisted */ }
      }
    }
    const names = seen.size ? [...seen.values()] : ["dev", "staging", "prod"];
    const add = db().prepare(`INSERT OR IGNORE INTO environments (scope, name, color) VALUES ('', ?, ?)`);
    db().transaction(() => { for (const n of names.sort()) add.run(n, guessColor(n)); })();
  }
  s.set(SEEDED, new Date().toISOString());
}

export function rows(): EnvRow[] {
  seed();
  return db().prepare(`SELECT scope, name, color FROM environments ORDER BY scope, name COLLATE NOCASE`).all() as EnvRow[];
}

export function list(): EnvList {
  const all = rows();
  const wear = new Map<string, { n: number; groups: Set<string> }>();
  for (const t of targets()) {
    const e = String(t.environment ?? "").trim();
    if (!e) continue;
    const k = e.toLowerCase();
    const w = wear.get(k) ?? { n: 0, groups: new Set<string>() };
    w.n++; w.groups.add(groupOf(t.group));
    wear.set(k, w);
  }
  const everywhere = all.filter((r) => !r.scope).map((r) => ({ ...r, pipelines: wear.get(r.name.toLowerCase())?.n ?? 0 }));
  const groups: Record<string, EnvRow[]> = {};
  for (const r of all) if (r.scope) (groups[r.scope] ??= []).push(r);
  const unlisted: EnvList["unlisted"] = [];
  for (const t of targets()) {
    const e = String(t.environment ?? "").trim();
    if (!e || unlisted.some((u) => u.name.toLowerCase() === e.toLowerCase())) continue;
    const g = groupOf(t.group);
    if (all.some((r) => r.name.toLowerCase() === e.toLowerCase() && within(g, r.scope))) continue;
    const w = wear.get(e.toLowerCase())!;
    unlisted.push({ name: e, pipelines: w.n, groups: [...w.groups].sort() });
  }
  return { everywhere, groups, unlisted, palette: PALETTE };
}

function find(scope: string, name: string): EnvRow | undefined {
  return db().prepare(`SELECT scope, name, color FROM environments WHERE scope = ? AND name = ?`).get(scope, name) as EnvRow | undefined;
}

/** Known for this group from further up (everywhere, or a group it is in)? */
function knownAbove(scope: string, name: string): boolean {
  return ancestors(scope).some((a) => !!find(a, name));
}

/** Pipelines inside `scope` (all of them for everywhere) that wear `name`. */
function wearers(scope: string, name: string) {
  const k = name.toLowerCase();
  return targets().filter((t) => String(t.environment ?? "").trim().toLowerCase() === k && within(groupOf(t.group), scope));
}

export function inUse(scope: string, name: string): number {
  return wearers(scope, name).length;
}

/** Add one, or colour one differently for a group. */
export function put(scope: string, name: string, color: string): EnvRow {
  seed();
  const n = safeEnvironment(name);
  if (!n) throw err(400, "Name it first.");
  const c = safeColor(color);
  const had = find(scope, n);
  if (had) db().prepare(`UPDATE environments SET color = ? WHERE scope = ? AND name = ?`).run(c, scope, n);
  else db().prepare(`INSERT INTO environments (scope, name, color) VALUES (?, ?, ?)`).run(scope, n, c);
  return find(scope, n)!;
}

/**
 * Rename one, here and in every group inside, and in every pipeline inside
 * that wears it (its YAML's `environment:` line). Returns how many pipelines
 * changed.
 */
export function rename(scope: string, name: string, to: string): { pipelines: number } {
  const from = find(scope, name);
  if (!from) throw err(404, `No environment called ${name} here.`);
  if (scope && knownAbove(scope, name)) throw err(400, `${name} comes from further up: rename it there.`);
  const next = safeEnvironment(to);
  if (!next) throw err(400, "Name it first.");
  if (next.toLowerCase() !== name.toLowerCase() && (find(scope, next) || knownAbove(scope, next))) throw err(409, `There is already an environment called ${next}.`);
  const changed = wearers(scope, name);
  db().transaction(() => {
    // Everywhere's renames every group's rows of that name; a group's, its own and those inside it.
    const rowsOf = db().prepare(`SELECT scope FROM environments WHERE name = ?`).all(name) as { scope: string }[];
    for (const r of rowsOf) {
      if (!within(r.scope, scope)) continue;
      if (r.scope !== scope && find(r.scope, next)) db().prepare(`DELETE FROM environments WHERE scope = ? AND name = ?`).run(r.scope, name);
      else db().prepare(`UPDATE environments SET name = ? WHERE scope = ? AND name = ?`).run(next, r.scope, name);
    }
  })();
  for (const t of changed) {
    const file = t.filePath;
    if (!file || !fs.existsSync(file)) continue;
    const text = fs.readFileSync(file, "utf8");
    const out = withEnvironment(text, next);
    if (out !== text) fs.writeFileSync(file, out);
  }
  if (changed.length) EZPipelineController.instance.refreshTargets();
  return { pipelines: changed.length };
}

/**
 * Take one out. A group's colour for a name known further up goes back to
 * that (Reset). Anything else goes only once no pipeline inside wears it.
 */
export function remove(scope: string, name: string): void {
  if (!find(scope, name)) throw err(404, `No environment called ${name} here.`);
  if (!(scope && knownAbove(scope, name))) {
    const n = inUse(scope, name);
    if (n) throw err(409, `${n} pipeline${n === 1 ? " wears" : "s wear"} ${name}. Give ${n === 1 ? "it" : "them"} another environment first.`);
  }
  db().prepare(`DELETE FROM environments WHERE scope = ? AND name = ?`).run(scope, name);
  // A name added by this group: the groups inside it lose their colours for it too.
  if (!knownAbove(scope, name)) {
    for (const r of db().prepare(`SELECT scope FROM environments WHERE name = ?`).all(name) as { scope: string }[]) {
      if (scope ? r.scope.startsWith(`${scope}/`) : false) db().prepare(`DELETE FROM environments WHERE scope = ? AND name = ?`).run(r.scope, name);
    }
  }
}

/** A group was renamed or moved: its rows (and those of the groups in it) follow. */
export function moveScope(from: string, to: string): void {
  if (!from || !to) return;
  db().prepare(`UPDATE OR REPLACE environments SET scope = ? || substr(scope, ?) WHERE scope = ? OR substr(scope, 1, ?) = ?`)
    .run(to, from.length + 1, from, from.length + 1, `${from}/`);
}

/** A group was deleted. */
export function dropScope(scope: string): void {
  if (!scope) return;
  db().prepare(`DELETE FROM environments WHERE scope = ? OR substr(scope, 1, ?) = ?`).run(scope, scope.length + 1, `${scope}/`);
}

/** For bundles: rows at a scope and inside it, with scope made relative to it. */
export function exportRows(scope: string): EnvRow[] {
  return rows().filter((r) => within(r.scope, scope)).map((r) => ({ ...r, scope: scope ? r.scope.slice(scope.length).replace(/^\//, "") : r.scope }));
}

/** For bundles: rows arrive under `base`; ones already here keep their colour. */
export function importRows(base: string, incoming: unknown): number {
  if (!Array.isArray(incoming)) return 0;
  seed();
  let n = 0;
  const add = db().prepare(`INSERT OR IGNORE INTO environments (scope, name, color) VALUES (?, ?, ?)`);
  db().transaction(() => {
    for (const r of incoming as Partial<EnvRow>[]) {
      try {
        const scope = cleanScope([base, r.scope ?? ""].filter(Boolean).join("/"));
        const name = safeEnvironment(r.name);
        if (!name) continue;
        n += add.run(scope, name, safeColor(r.color)).changes;
      } catch { /* one bad row does not stop the rest */ }
    }
  })();
  return n;
}
