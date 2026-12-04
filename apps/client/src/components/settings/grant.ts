/** What a token may do: the shapes and the helpers the permissions picker and its pages share (2.0.5, f177). */
export type Access = 0 | 1 | 2;
export type Grant = Record<string, Access>;
export interface Area { id: string; label: string; short: string; desc: string; kind: 'see-change' | 'allow'; section: 'Pipelines' | 'You' | 'Admin' }
export interface Preset { id: 'read' | 'run' | 'full'; label: string; desc: string; grant: Grant }
export interface GrantData { areas: Area[]; presets: Preset[] }
export interface Tok { id: number; name: string; last4: string; grant: Grant; preset: Preset['id'] | null; createdAt: string; lastUsedAt: string | null; expiresAt: string | null }

const same = (a: Grant, b: Grant, areas: Area[]) => areas.every((x) => (a[x.id] ?? 0) === (b[x.id] ?? 0));
export const presetOf = (g: Grant, d: GrantData) => d.presets.find((p) => same(p.grant, g, d.areas)) ?? null;
export const granted = (g: Grant, d: GrantData) => d.areas.filter((a) => (g[a.id] ?? 0) > 0);

/** "Read only", or "Custom · 8 of 12 areas". */
export function grantSummary(g: Grant, d: GrantData): string {
  const p = presetOf(g, d);
  return p ? p.label : `Custom · ${granted(g, d).length} of ${d.areas.length} areas`;
}


export const EXPIRY = [['7', 'In 7 days'], ['30', 'In 30 days'], ['90', 'In 90 days'], ['365', 'In a year'], ['never', 'Never']] as const;
export const expiryLabel = (d: string) => (d === 'never' ? 'never expires' : `expires in ${d === '365' ? 'a year' : `${d} days`}`);
