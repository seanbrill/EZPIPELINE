/**
 * The price table the self-host wizard's estimates come from (design f193).
 *
 * On-demand list prices, in US dollars, for us-east-1. They change a few times a
 * year: update the numbers here and every estimate follows. An estimate is only
 * ever shown as an estimate; the cloud's own bill is the real number.
 *
 * Sources: aws.amazon.com/fargate/pricing, /elasticloadbalancing/pricing,
 * /vpc/pricing (public IPv4), /efs/pricing, /cloudwatch/pricing, /ecr/pricing,
 * /aws-cost-management/aws-budgets/pricing.
 */

export const PRICES_AS_OF = "2026-11";
export const HOURS_PER_MONTH = 730;
/** 730 hours a month over 168 a week. */
export const WEEKS_PER_MONTH = HOURS_PER_MONTH / 168;

export type Arch = "x86" | "arm";

export const AWS = {
  region: "us-east-1",
  /** Fargate, Linux, per vCPU-hour and per GB-hour: on x86, and on Arm (Graviton). */
  fargate: {
    x86: { vcpuHour: 0.04048, gbHour: 0.004445 },
    arm: { vcpuHour: 0.03238, gbHour: 0.00356 },
  } satisfies Record<Arch, { vcpuHour: number; gbHour: number }>,
  /** A network load balancer, per hour, plus one load balancer capacity unit (NLCU) per hour. */
  nlbHour: 0.0225,
  nlcuHour: 0.006,
  /** Every public IPv4 address, attached or not, per hour. */
  ipv4Hour: 0.005,
  /** EFS standard storage, per GB-month. */
  efsGbMonth: 0.30,
  /** CloudWatch Logs: about 2 GB of a server's own output a month while it runs, $0.50 a GB in, $0.03 a GB-month kept. */
  logsGbMonth: 2,
  logsIngestGb: 0.50,
  logsStoreGbMonth: 0.03,
  /** ECR storage, per GB-month, for one image of about 0.6 GB. */
  ecrGbMonth: 0.10,
  imageGb: 0.6,
};

/**
 * What Fargate runs together: for each vCPU, the memory it allows, in GB. Fewer than
 * 0.5 vCPU is not offered: EZPipeline and a build step do not fit in less.
 */
export const FARGATE: { vcpu: number; cpu: number; memory: number[] }[] = [
  { vcpu: 0.5, cpu: 512, memory: [1, 2, 3, 4] },
  { vcpu: 1, cpu: 1024, memory: range(2, 8, 1) },
  { vcpu: 2, cpu: 2048, memory: range(4, 16, 1) },
  { vcpu: 4, cpu: 4096, memory: range(8, 30, 1) },
  { vcpu: 8, cpu: 8192, memory: range(16, 60, 4) },
  { vcpu: 16, cpu: 16384, memory: range(32, 120, 8) },
];
function range(from: number, to: number, by: number) { const out: number[] = []; for (let n = from; n <= to; n += by) out.push(n); return out; }
export const fargateFits = (vcpu: number, gb: number) => !!FARGATE.find((f) => f.vcpu === vcpu)?.memory.includes(gb);

/** The sizes offered first: what a pipeline step can use, since steps run inside the container. */
export const SIZES = [
  { id: "0.5", name: "Small", vcpu: 0.5, gb: 1, cpu: 512, memory: 1024, fits: "A few small pipelines" },
  { id: "1", name: "Medium", vcpu: 1, gb: 2, cpu: 1024, memory: 2048, fits: "Most teams" },
  { id: "2", name: "Large", vcpu: 2, gb: 4, cpu: 2048, memory: 4096, fits: "Big builds, parallel runs" },
  { id: "4", name: "X-large", vcpu: 4, gb: 8, cpu: 4096, memory: 8192, fits: "Large monorepo builds" },
] as const;
export type SizeId = (typeof SIZES)[number]["id"];

/** When it runs: always, weekdays 7:00 to 19:00, or the days and hours you pick, in a time zone. */
export interface Hours { mode: "always" | "weekdays" | "custom"; days: number[]; from: number; to: number; tz: string }
export const ALWAYS: Hours = { mode: "always", days: [0, 1, 2, 3, 4, 5, 6], from: 0, to: 24, tz: "UTC" };
export const WEEKDAYS = { days: [1, 2, 3, 4, 5], from: 7, to: 19 };

/** The days and hours it is on: for "weekdays", always Monday to Friday, 7:00 to 19:00. */
export function onHours(h: Hours): { days: number[]; from: number; to: number } {
  if (h.mode === "always") return { days: ALWAYS.days, from: 0, to: 24 };
  if (h.mode === "weekdays") return WEEKDAYS;
  return { days: h.days, from: h.from, to: h.to };
}
export function hoursPerMonth(h: Hours): number {
  if (h.mode === "always") return HOURS_PER_MONTH;
  const o = onHours(h);
  return Math.min(HOURS_PER_MONTH, o.days.length * (o.to - o.from) * WEEKS_PER_MONTH);
}

const DAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
/** "Mon–Fri", "every day", "Mon, Wed, Fri". */
export function daysText(days: number[]): string {
  const d = [...new Set(days)].sort((a, b) => a - b);
  if (d.length === 7) return "every day";
  // Monday first, as a week reads; a run of 3 or more is a span.
  const week = [1, 2, 3, 4, 5, 6, 0].filter((x) => d.includes(x));
  const order = [1, 2, 3, 4, 5, 6, 0];
  const parts: string[] = [];
  for (let i = 0; i < week.length;) {
    let j = i;
    while (j + 1 < week.length && order.indexOf(week[j + 1]) === order.indexOf(week[j]) + 1) j++;
    parts.push(j - i >= 2 ? `${DAY[week[i]]}–${DAY[week[j]]}` : week.slice(i, j + 1).map((x) => DAY[x]).join(", "));
    i = j + 1;
  }
  return parts.join(", ");
}
export function hoursText(h: Hours): string {
  if (h.mode === "always") return "always on";
  const o = onHours(h);
  return `${h.mode === "weekdays" ? "weekdays" : daysText(o.days)} ${o.from}:00–${o.to}:00`;
}

/** What an estimate is worked out from: the draft's config. */
export interface Costed {
  region: string;
  vcpu: number;
  memoryGb: number;
  arch: Arch;
  hours: Hours;
  storageGb: number;
  logDays: number;
  address: "lb" | "domain";
  budget: { on: boolean; usd: number | null };
}

const round = (n: number) => Math.round(n * 100) / 100;

export function fargateMonthly(vcpu: number, gb: number, arch: Arch = "x86", hours = HOURS_PER_MONTH): number {
  const p = AWS.fargate[arch];
  return round((vcpu * p.vcpuHour + gb * p.gbHour) * hours);
}

export interface EstimateLine { label: string; monthly: number }
/** A cheaper choice and what it saves a month; `applied` when it is already chosen (what it saves, then). */
export interface Saving { id: "hours" | "memory" | "arm" | "logs"; label: string; saving: number; applied: boolean; patch: Record<string, unknown> }
export interface Estimate { lines: EstimateLine[]; total: number; yearly: number; note: string; savings: Saving[]; budgetSuggested: number }

function linesOf(c: Costed): EstimateLine[] {
  const on = hoursPerMonth(c.hours);
  const share = on / HOURS_PER_MONTH;
  const always = c.hours.mode === "always";
  const logsIn = AWS.logsGbMonth * share;
  const extras = [c.address === "domain" && "Certificate", c.budget.on && "Budget alert"].filter(Boolean).join(" · ");
  return [
    { label: `Fargate · ${c.vcpu} vCPU, ${c.memoryGb} GB, ${c.arch === "arm" ? "Arm" : "x86"}, ${hoursText(c.hours)}`, monthly: fargateMonthly(c.vcpu, c.memoryGb, c.arch, on) },
    // The load balancer and its two addresses are there whether the task runs or not.
    { label: "Load balancer", monthly: round((AWS.nlbHour + AWS.nlcuHour) * HOURS_PER_MONTH) },
    always
      ? { label: "Public IPv4 × 3", monthly: round(3 * AWS.ipv4Hour * HOURS_PER_MONTH) }
      : { label: "Public IPv4 × 2, and 1 while on", monthly: round(AWS.ipv4Hour * (2 * HOURS_PER_MONTH + on)) },
    { label: `EFS · ${c.storageGb} GB`, monthly: round(c.storageGb * AWS.efsGbMonth) },
    { label: `Logs · ${c.logDays} days`, monthly: round(logsIn * AWS.logsIngestGb + logsIn * (c.logDays / 30) * AWS.logsStoreGbMonth) },
    { label: "Image storage", monthly: round(AWS.imageGb * AWS.ecrGbMonth) },
    ...(extras ? [{ label: extras, monthly: 0 }] : []),
  ];
}
const totalOf = (c: Costed) => round(linesOf(c).reduce((a, l) => a + l.monthly, 0));

/**
 * What an AWS deploy costs a month, line by line, and the cheaper choices with what
 * each saves. Three public IPv4 addresses: the load balancer has one in each of its two
 * zones (an Elastic IP or one AWS assigns, priced the same), and the task has one while
 * it runs, so it can pull its image without a NAT gateway, which would cost more than all three.
 */
export function awsEstimate(c: Costed): Estimate {
  const lines = linesOf(c);
  const total = round(lines.reduce((a, l) => a + l.monthly, 0));
  const savings: Saving[] = [];
  const weekdays: Hours = { ...c.hours, mode: "weekdays", ...WEEKDAYS };
  if (c.hours.mode === "always") savings.push({ id: "hours", label: "Weekdays 7:00–19:00 only", saving: round(total - totalOf({ ...c, hours: weekdays })), applied: false, patch: { hours: { mode: "weekdays" } } });
  else savings.push({ id: "hours", label: `${c.hours.mode === "weekdays" ? "Weekdays 7:00–19:00" : `Your hours (${Math.round(hoursPerMonth(c.hours) / WEEKS_PER_MONTH)} a week)`} instead of always on`, saving: round(totalOf({ ...c, hours: ALWAYS }) - total), applied: true, patch: {} });
  const mem = FARGATE.find((f) => f.vcpu === c.vcpu)?.memory ?? [];
  const less = mem[mem.indexOf(c.memoryGb) - 1];
  if (less) savings.push({ id: "memory", label: `${less} GB of memory instead of ${c.memoryGb}`, saving: round(total - totalOf({ ...c, memoryGb: less })), applied: false, patch: { vcpu: c.vcpu, memoryGb: less } });
  if (c.arch === "x86") savings.push({ id: "arm", label: "Arm instead of x86", saving: round(total - totalOf({ ...c, arch: "arm" })), applied: false, patch: { arch: "arm" } });
  else savings.push({ id: "arm", label: "Arm instead of x86", saving: round(totalOf({ ...c, arch: "x86" }) - total), applied: true, patch: {} });
  if (c.logDays > 7) {
    const s = round(total - totalOf({ ...c, logDays: 7 }));
    if (s >= 0.5) savings.push({ id: "logs", label: `Logs kept 7 days instead of ${c.logDays}`, saving: s, applied: false, patch: { logDays: 7 } });
  }
  const note = `From AWS's public on-demand prices for ${AWS.region}, ${PRICES_AS_OF}${c.region === AWS.region ? "" : `; ${c.region} can differ by a few percent`}. Not included: data sent out past AWS's free 100 GB a month, and anything your pipelines create. AWS bills you directly, and that bill is the real number.`;
  // An alert a little above the estimate, to the next $10: a surprise, not the usual bill.
  const budgetSuggested = Math.max(10, Math.ceil((total * 1.25) / 10) * 10);
  return { lines, total, yearly: round(total * 12), note, savings: savings.filter((s) => s.saving > 0), budgetSuggested };
}

/** The cheapest a deploy can be: what Choose where says it starts from. */
export function awsFrom(): number {
  return awsEstimate({
    region: AWS.region, vcpu: 0.5, memoryGb: 1, arch: "arm", hours: { ...ALWAYS, mode: "weekdays", ...WEEKDAYS },
    storageGb: 1, logDays: 7, address: "lb", budget: { on: false, usd: null },
  }).total;
}
