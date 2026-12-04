// The self-host wizard's AWS pieces: prices, answers, Terraform, the deploy pipeline,
// the permission check, and the hand-over envelope.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { parse, parseDocument } from "yaml";
import { awsEstimate, awsFrom, daysText, fargateMonthly, hoursPerMonth, ALWAYS } from "../src/services/selfhost/prices.ts";
import { patch, missing, upgrade, type Draft } from "../src/services/selfhost/store.ts";
import { DEPLOY_STEPS, deployYaml, permissionGroups, pipelineVars, policyStatement, removeYaml, resourceList, scheduleCrons, terraform } from "../src/services/selfhost/aws.ts";
import { awsMessage, checkPermissions, type Run } from "../src/services/selfhost/connect.ts";
import { open, seal } from "../src/services/selfhost/transfer.ts";
import { checkPipelineYaml } from "../src/services/substeps.ts";

const draft = (over: Partial<Draft["config"]> = {}): Draft => ({
  id: "0123456789ab", cloud: "aws", step: 1, by: { id: 1, username: "admin" },
  connect: { mode: "profile", profile: "default", accessKeyId: "", secretAccessKey: "", identity: { arn: "arn:aws:iam::123456789012:user/ezp-deployer", account: "123456789012", name: "ezp-deployer" }, checked: null },
  config: {
    name: "ezpipeline", region: "us-east-1", adminEmail: "", size: "1", vcpu: 1, memoryGb: 2, arch: "x86", hours: { ...ALWAYS },
    storageGb: 20, logDays: 30, budget: { on: false, usd: null }, address: "lb", domain: "", staticIp: false, ...over,
  },
  data: { mode: "move", bundleFile: "", bundlePass: "", history: "last50", pauseHere: true },
  deploy: null, createdAt: "", updatedAt: "",
});
const enc = (s: string) => `enc(${s})`;

describe("prices", () => {
  test("Fargate sizes match the published hourly prices over 730 hours, x86 and Arm", () => {
    assert.deepEqual([[0.5, 1], [1, 2], [2, 4], [4, 8]].map(([v, g]) => fargateMonthly(v, g)), [18.02, 36.04, 72.08, 144.16]);
    assert.equal(fargateMonthly(1, 2, "arm"), 28.84, "Graviton: $0.03238 a vCPU-hour, $0.00356 a GB-hour");
    assert.equal(fargateMonthly(1, 2, "x86", 365), 18.02, "half the hours, half the price");
  });
  test("the estimate adds up, and says it is one", () => {
    const e = awsEstimate(draft().config);
    assert.equal(e.total, Math.round(e.lines.reduce((a, l) => a + l.monthly, 0) * 100) / 100);
    assert.equal(e.yearly, Math.round(e.total * 12 * 100) / 100);
    assert.equal(e.lines.find((l) => l.label === "Load balancer")!.monthly, 20.81);
    assert.equal(e.lines.find((l) => l.label.startsWith("EFS"))!.monthly, 6);
    assert.equal(e.lines.find((l) => l.label.startsWith("Public IPv4"))!.monthly, 10.95);
    assert.match(e.note, /public on-demand prices/);
    assert.match(e.note, /Not included/);
    assert.match(awsEstimate(draft({ region: "eu-west-1" }).config).note, /eu-west-1 can differ/);
  });
  test("hours: weekdays are 60 a week; the load balancer stays, the task and its address do not", () => {
    const always = awsEstimate(draft().config);
    const weekdays = awsEstimate(draft({ hours: { ...ALWAYS, mode: "weekdays" } }).config);
    assert.equal(Math.round(hoursPerMonth({ ...ALWAYS, mode: "weekdays" })), 261, "60 a week, 730/168 weeks a month");
    assert.equal(weekdays.lines.find((l) => l.label === "Load balancer")!.monthly, 20.81);
    assert.equal(weekdays.lines[0].monthly, fargateMonthly(1, 2, "x86", hoursPerMonth({ ...ALWAYS, mode: "weekdays" })));
    assert.match(weekdays.lines[0].label, /weekdays 7:00–19:00/);
    assert.match(weekdays.lines[2].label, /2, and 1 while on/);
    const s = always.savings.find((x) => x.id === "hours")!;
    assert.equal(s.saving, Math.round((always.total - weekdays.total) * 100) / 100);
    assert.equal(s.applied, false);
    assert.equal(weekdays.savings.find((x) => x.id === "hours")!.applied, true, "a cheaper choice made says what it saves");
    assert.equal(daysText([1, 2, 3, 4, 5]), "Mon–Fri");
    assert.equal(daysText([0, 6]), "Sat, Sun");
    assert.equal(daysText([1, 3, 5]), "Mon, Wed, Fri");
  });
  test("ways to spend less: memory one step down, Arm, shorter logs; and the budget a little above", () => {
    const e = awsEstimate(draft({ size: "custom", vcpu: 1, memoryGb: 3, logDays: 90 }).config);
    assert.deepEqual(e.savings.find((x) => x.id === "memory")!.patch, { vcpu: 1, memoryGb: 2 });
    assert.deepEqual(e.savings.find((x) => x.id === "arm")!.patch, { arch: "arm" });
    assert.ok(!awsEstimate(draft({ vcpu: 0.5, memoryGb: 1 }).config).savings.some((x) => x.id === "memory"), "nothing below the least");
    assert.equal(e.budgetSuggested % 10, 0);
    assert.ok(e.budgetSuggested > e.total && e.budgetSuggested < e.total * 1.5);
    assert.ok(awsFrom() < 40 && awsFrom() > 28, "the load balancer and its two addresses are most of it: "+`from ≈ $${awsFrom()}`);
  });
});

describe("answers", () => {
  test("bad names, regions, domains and keys are refused", () => {
    for (const body of [
      { config: { name: "Bad Name" } }, { config: { name: "x" } }, { config: { region: "mars-1" } },
      { config: { domain: "https://ci.example.com/path" } }, { config: { storageGb: 0 } }, { config: { adminEmail: "nope" } },
      { connect: { accessKeyId: "nope" } }, { connect: { profile: "a b" } },
    ]) assert.throws(() => patch(draft(), body, enc), (e: any) => e.status === 400, JSON.stringify(body));
  });
  test("a domain is cleaned, and a key's secret is stored encrypted", () => {
    const d = patch(draft(), { config: { domain: "https://CI.Example.com/" }, connect: { mode: "keys", accessKeyId: "AKIAABCDEFGHIJKLMNOP", secretAccessKey: "a".repeat(40) } }, enc);
    assert.equal(d.config.domain, "ci.example.com");
    assert.equal(d.connect.secretAccessKey, `enc(${"a".repeat(40)})`);
    assert.equal(d.connect.identity, null, "a new sign-in is checked again");
  });
  test("name and region are fixed once deployed", () => {
    const d = draft();
    d.deploy = {} as any;
    patch(d, { config: { name: "other", region: "eu-west-1" } }, enc);
    assert.equal(d.config.name, "ezpipeline");
    assert.equal(d.config.region, "us-east-1");
  });
  test("size: a preset, or what Fargate allows together; Arm; logs; the budget", () => {
    const d = patch(draft(), { config: { size: "2" } }, enc);
    assert.deepEqual([d.config.size, d.config.vcpu, d.config.memoryGb], ["2", 2, 4]);
    patch(d, { config: { size: "custom", vcpu: 1, memoryGb: 3, arch: "arm", logDays: 90, budget: { on: true, usd: 90 } } }, enc);
    assert.deepEqual([d.config.size, d.config.vcpu, d.config.memoryGb, d.config.arch, d.config.logDays, d.config.budget.usd], ["custom", 1, 3, "arm", 90, 90]);
    patch(d, { config: { vcpu: 4, memoryGb: 8 } }, enc);
    assert.equal(d.config.size, "4", "a custom size that is a preset reads as the preset");
    for (const config of [{ vcpu: 3, memoryGb: 6 }, { vcpu: 1, memoryGb: 12 }, { vcpu: 8, memoryGb: 18 }, { arch: "sparc" as any, logDays: 14 }, { budget: { usd: 1.5 } }])
      assert.throws(() => patch(draft(), { config }, enc), (e: any) => e.status === 400, JSON.stringify(config));
    assert.throws(() => patch(draft(), { config: { vcpu: 1, memoryGb: 12 } }, enc), /2 to 8 GB/);
  });
  test("hours: weekdays, or days and hours of your own in a time zone; nonsense refused", () => {
    const d = patch(draft(), { config: { hours: { mode: "weekdays", tz: "Europe/London" } } }, enc);
    assert.deepEqual(d.config.hours, { mode: "weekdays", days: [1, 2, 3, 4, 5], from: 7, to: 19, tz: "Europe/London" });
    patch(d, { config: { hours: { mode: "custom", days: [6, 0, 0], from: 9, to: 24 } } }, enc);
    assert.deepEqual(d.config.hours, { mode: "custom", days: [0, 6], from: 9, to: 24, tz: "Europe/London" });
    for (const hours of [{ mode: "custom", days: [] }, { mode: "custom", from: 10, to: 9 }, { mode: "custom", to: 25 }, { mode: "never" }, { mode: "weekdays", tz: "Mars/Olympus" }, { mode: "weekdays", tz: "x; rm" }])
      assert.throws(() => patch(draft(), { config: { hours } }, enc), (e: any) => e.status === 400, JSON.stringify(hours));
  });
  test("a draft from before keeps what it deployed: x86, always on, 30 days, no budget", () => {
    const old = draft();
    const c = old.config as any;
    for (const k of ["vcpu", "memoryGb", "arch", "hours", "logDays", "budget"]) delete c[k];
    c.size = "2";
    const u = upgrade(old).config;
    assert.deepEqual([u.vcpu, u.memoryGb, u.arch, u.hours.mode, u.logDays, u.budget.on], [2, 4, "x86", "always", 30, false]);
  });
  test("what is missing is said in words", () => {
    assert.match(missing(draft({ budget: { on: true, usd: null } })).join(" "), /admin email/);
    const d = draft({ address: "domain" });
    assert.match(missing(d).join(" "), /custom domain/);
    d.connect.identity = null;
    assert.match(missing(d).join(" "), /Connect an AWS account/);
  });
});

describe("terraform", () => {
  const tf = (d: Draft) => terraform({ draft: d, account: "123456789012", version: "2.0.0", statePath: "/data/selfhost/x/tf/terraform.tfstate" });
  test("single node: one task, never two at once", () => {
    const t = tf(draft());
    assert.match(t, /desired_count\s+= 1/);
    assert.match(t, /deployment_minimum_healthy_percent = 0/);
    assert.match(t, /deployment_maximum_percent\s+= 100/);
    assert.match(t, /encrypted\s+= true/);
    assert.match(t, /123456789012\.dkr\.ecr\.us-east-1\.amazonaws\.com\/ezpipeline:2\.0\.0/);
  });
  test("size, domain and static addresses reach the file", () => {
    const t = tf(draft({ size: "2", vcpu: 2, memoryGb: 4, address: "domain", domain: "ci.example.com", staticIp: true }));
    assert.match(t, /cpu\s+= 2048/);
    assert.match(t, /memory\s+= 4096/);
    assert.match(t, /domain\s+= "ci\.example\.com"/);
    assert.match(t, /static\s+= true/);
  });
  test("Arm, a custom size, logs kept and the budget reach the file", () => {
    const t = tf(draft({ size: "custom", vcpu: 4, memoryGb: 30, arch: "arm", logDays: 7, adminEmail: "ops@example.com", budget: { on: true, usd: 250 } }));
    assert.match(t, /cpu\s+= 4096/);
    assert.match(t, /memory\s+= 30720/);
    assert.match(t, /cpu_architecture\s+= "ARM64"/);
    assert.match(t, /retention_in_days = 7/);
    assert.match(t, /resource "aws_budgets_budget"[\s\S]*limit_amount = "250"[\s\S]*"ops@example\.com"/);
    assert.doesNotMatch(tf(draft()), /aws_budgets_budget|aws_appautoscaling/, "neither unless asked for");
    assert.doesNotMatch(tf(draft({ budget: { on: true, usd: null } })), /aws_budgets_budget/, "no budget without an email to send to");
    assert.equal(pipelineVars(draft({ arch: "arm" }), { dir: "/d", local: "http://x", version: "2.2.0", account: "1" }).EZP_SH_PLATFORM, "linux/arm64");
    assert.equal(pipelineVars(draft(), { dir: "/d", local: "http://x", version: "2.2.0", account: "1" }).EZP_SH_PLATFORM, "linux/amd64");
  });
  test("on a schedule: on and off in its time zone; midnight is the next day's", () => {
    assert.equal(scheduleCrons(draft().config.hours), null);
    assert.deepEqual(scheduleCrons({ mode: "weekdays", days: [], from: 0, to: 0, tz: "UTC" }), { on: "cron(0 7 ? * MON,TUE,WED,THU,FRI *)", off: "cron(0 19 ? * MON,TUE,WED,THU,FRI *)" });
    assert.deepEqual(scheduleCrons({ mode: "custom", days: [5, 6], from: 18, to: 24, tz: "UTC" }), { on: "cron(0 18 ? * FRI,SAT *)", off: "cron(0 0 ? * SAT,SUN *)" });
    const t = tf(draft({ hours: { mode: "weekdays", days: [1, 2, 3, 4, 5], from: 7, to: 19, tz: "Europe/London" } }));
    assert.match(t, /resource "aws_appautoscaling_target" "ezpipeline"[\s\S]*min_capacity\s+= 0/);
    assert.match(t, /schedule\s+= "cron\(0 7 \? \* MON,TUE,WED,THU,FRI \*\)"\n\s+timezone\s+= "Europe\/London"/);
    assert.match(t, /ignore_changes = \[desired_count\]/);
    assert.match(t, /resource_id\s+= "service\/\$\{aws_ecs_cluster/, "Terraform's own reference, not the wizard's");
  });
  test("braces in a path cannot become Terraform interpolation", () => {
    const t = terraform({ draft: draft(), account: "1", version: "2.0.0", statePath: "/x/${evil}/state" });
    assert.match(t, /"\/x\/\$\$\{evil\}\/state"/);
  });
  test("the resource list follows the answers", () => {
    const plain = resourceList(draft()).map((r) => r.label);
    assert.ok(!plain.includes("ACM certificate") && !plain.includes("Elastic IPs"));
    const all = resourceList(draft({ address: "domain", domain: "ci.example.com", staticIp: true })).map((r) => r.label);
    assert.ok(all.includes("ACM certificate") && all.includes("Elastic IPs"));
  });
});

describe("the deploy pipeline", () => {
  for (const d of [draft(), draft({ address: "domain", domain: "ci.example.com", staticIp: true })]) {
    test(`is a valid pipeline with the steps the wizard shows (${d.config.address})`, () => {
      const y = deployYaml(d, "11111111-2222-3333-4444-555555555555");
      assert.deepEqual(checkPipelineYaml(y, parseDocument), []);
      const doc = parse(y);
      assert.deepEqual(doc.steps.map((s: any) => s.name), [...DEPLOY_STEPS]);
      assert.equal(doc.id, "11111111-2222-3333-4444-555555555555");
      // ${NAME} is replaced by the runner, which quotes values with spaces: the scripts use bare $NAME.
      for (const s of doc.steps) assert.doesNotMatch(s.run, /\$\{(EZP_|AWS_)/, s.name);
    });
  }
  test("the remove pipeline destroys, and says so", () => {
    const y = removeYaml(draft(), "x-1");
    assert.deepEqual(checkPipelineYaml(y, parseDocument), []);
    assert.match(parse(y).steps[0].run, /terraform|tf destroy/);
  });
});

describe("permission check", () => {
  const fake = (results: Record<string, string>, fail?: string): Run => async (args) => {
    if (fail) return { ok: false, out: "", err: fail };
    if (args[1] === "simulate-principal-policy") {
      const names = args.slice(args.indexOf("--action-names") + 1);
      return { ok: true, out: JSON.stringify({ EvaluationResults: names.map((n) => ({ EvalActionName: n, EvalDecision: results[n] ?? "allowed" })) }), err: "" };
    }
    if (args[1] === "get-role") return { ok: true, out: JSON.stringify({ Role: { Arn: "arn:aws:iam::1:role/path/Deployer" } }), err: "" };
    return { ok: false, out: "", err: "unexpected" };
  };
  const who = { arn: "arn:aws:iam::123456789012:user/ezp-deployer", account: "123456789012", name: "ezp-deployer", expires: null };

  test("a denied action marks its group, and the statement grants exactly what is missing", async () => {
    const c = await checkPermissions(draft(), who, fake({ "elasticfilesystem:CreateFileSystem": "implicitDeny" }));
    const efs = c.groups.find((g) => g.id === "efs")!;
    assert.deepEqual(efs.denied, ["elasticfilesystem:CreateFileSystem"]);
    assert.ok(c.groups.filter((g) => g.id !== "efs").every((g) => !g.denied.length));
    assert.deepEqual(JSON.parse(policyStatement(efs.denied)).Action, ["elasticfilesystem:CreateFileSystem"]);
  });
  test("an assumed role is checked as the role", async () => {
    let asked = "";
    const run: Run = async (args, env) => { if (args[1] === "simulate-principal-policy") asked = args[args.indexOf("--policy-source-arn") + 1]; return fake({})(args, env); };
    await checkPermissions(draft(), { ...who, arn: "arn:aws:sts::1:assumed-role/Deployer/session" }, run);
    assert.equal(asked, "arn:aws:iam::1:role/path/Deployer");
  });
  test("the root user may do everything, and is told so", async () => {
    const c = await checkPermissions(draft(), { ...who, arn: "arn:aws:iam::1:root" }, fake({}, "never called"));
    assert.ok(c.groups.every((g) => !g.denied.length));
    assert.match(c.note!, /root user/);
  });
  test("no permission to simulate is said plainly, and does not block", async () => {
    const c = await checkPermissions(draft(), who, fake({}, "An error occurred (AccessDenied) when calling the SimulatePrincipalPolicy operation: User is not authorized"));
    assert.match(c.error!, /iam:SimulatePrincipalPolicy/);
  });
  test("Elastic IPs and certificates are only needed when asked for", () => {
    assert.ok(!permissionGroups(draft()).find((g) => g.id === "eip")!.needed);
    assert.ok(permissionGroups(draft({ staticIp: true })).find((g) => g.id === "eip")!.needed);
    assert.ok(permissionGroups(draft({ address: "domain", domain: "a.b.co" })).find((g) => g.id === "acm")!.needed);
    assert.ok(!permissionGroups(draft()).find((g) => g.id === "hours")!.needed);
    assert.ok(permissionGroups(draft({ hours: { ...ALWAYS, mode: "weekdays" } })).find((g) => g.id === "hours")!.needed);
    assert.ok(permissionGroups(draft({ budget: { on: true, usd: 50 } })).find((g) => g.id === "budget")!.needed);
  });
  test("AWS's message is kept, without the CLI's preamble", () => {
    assert.equal(awsMessage("\nAn error occurred (ExpiredToken) when calling the GetCallerIdentity operation: The security token included in the request is expired\n"), "The security token included in the request is expired (ExpiredToken)");
  });
});

describe("hand-over envelope", () => {
  test("opens with the same token only", () => {
    const e = seal("token-a", Buffer.from("hello"));
    assert.equal(open("token-a", e)!.toString(), "hello");
    assert.equal(open("token-b", e), null);
  });
  test("a changed byte is refused", () => {
    const e = seal("t", Buffer.from("hello"));
    e[e.length - 1] ^= 1;
    assert.equal(open("t", e), null);
    assert.equal(open("t", Buffer.from("not an envelope at all, but long enough to read the header")), null);
  });
});
