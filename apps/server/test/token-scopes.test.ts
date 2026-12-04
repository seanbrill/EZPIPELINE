// What an API token may do, area by area (2.0.5, f177).
//
// THE CATALOG IS THE CHECK. A request a token makes is allowed only when its
// endpoint is in ENDPOINTS and the token's grant covers that endpoint's area;
// anything not in the catalog is refused. So the catalog must hold every route
// the code has, and nothing the code does not: the first test reads the route
// files and compares. Add a route without a catalog entry and it fails here,
// rather than every token being quietly refused it (or, as in 2.0.4, a full
// token quietly allowed it).

import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { AREAS, ENDPOINTS, endpointFor, endpointsFor, grantAllows, legacyGrant, NO_GRANT, parseGrant, presetOf, PRESETS, type Grant } from "../src/services/tokenScopes.js";

const ROUTES = new URL("../src/routes/", import.meta.url);
// Routers mounted under a prefix (routes/index.ts and server.ts).
const PREFIX: Record<string, string> = { "globalEnv.ts": "/global-env", "groupEnv.ts": "/group-env", "gitCredentials.ts": "/git-credentials", "agent.ts": "/agent", "ai.ts": "/ai", "terminal.ts": "/terminal" };
const norm = (p: string) => p.replace(/:[a-zA-Z]+/g, ":p").replace(/\/$/, "");

function routesInCode(): string[] {
  const out: string[] = [];
  for (const f of readdirSync(ROUTES).filter((f) => f.endsWith(".ts"))) {
    const src = readFileSync(new URL(f, ROUTES), "utf8");
    for (const m of src.matchAll(/router\.(get|post|put|patch|delete)\(\s*["']([^"']+)["']/g)) {
      out.push(`${m[1].toUpperCase()} ${norm((PREFIX[f] ?? "") + m[2])}`);
    }
  }
  return out;
}

const grant = (over: Partial<Grant>): Grant => ({ ...NO_GRANT, ...over });

describe("the catalog matches the code", () => {
  test("every route in the code has an entry", () => {
    const listed = new Set(ENDPOINTS.map((e) => `${e.method} ${norm(e.path)}`));
    const missing = routesInCode().filter((r) => !listed.has(r));
    assert.deepEqual(missing, [], `add these to ENDPOINTS in services/tokenScopes.ts: ${missing.join(", ")}`);
  });

  test("every entry is a route in the code", () => {
    const code = new Set(routesInCode());
    const stale = ENDPOINTS.map((e) => `${e.method} ${norm(e.path)}`).filter((r) => !code.has(r));
    assert.deepEqual(stale, [], `these are in ENDPOINTS but no route has them: ${stale.join(", ")}`);
  });

  test("a literal path wins over a parameter in the same place", () => {
    assert.equal(endpointFor("DELETE", "/api/builds/history")?.desc, "Delete run history");
    assert.equal(endpointFor("GET", "/api/users/me")?.area, "always");
    assert.equal(endpointFor("POST", "/api/git-credentials/Acme/generate")?.desc.startsWith("Make a new deploy key"), true);
  });
});

describe("a request is allowed when its area is granted enough", () => {
  test("see reads, change writes", () => {
    const g = grant({ automation: 1 });
    assert.equal(grantAllows(g, "GET", "/api/git-watches").ok, true);
    assert.equal(grantAllows(g, "PATCH", "/api/git-watches/3").ok, false);
    assert.equal(grantAllows(grant({ automation: 2 }), "PATCH", "/api/git-watches/3").ok, true);
  });

  test("the refusal names what it would need", () => {
    const r = grantAllows(grant({ automation: 1 }), "PATCH", "/api/git-watches/3");
    assert.equal(r.ok, false);
    assert.match((r as { why: string }).why, /Auto deploy and schedules: change/);
  });

  test("a path parameter with an encoded slash still matches", () => {
    assert.equal(grantAllows(grant({ variables: 1 }), "GET", "/api/group-env/Clients%2FAcme/keys").ok, true);
  });

  test("HEAD is a GET, and a trailing slash does not matter", () => {
    assert.equal(grantAllows(grant({ pipelines: 1 }), "HEAD", "/api/targets").ok, true);
    assert.equal(grantAllows(grant({ pipelines: 1 }), "GET", "/api/targets/").ok, true);
  });

  test("an endpoint that is not in the catalog is refused, whatever the grant", () => {
    const all = PRESETS.find((p) => p.id === "full")!.grant;
    assert.equal(grantAllows(all, "POST", "/api/not-a-thing").ok, false);
  });

  test("never is never, even for everything", () => {
    const all = PRESETS.find((p) => p.id === "full")!.grant;
    for (const [m, p] of [["POST", "/api/me/tokens"], ["POST", "/api/change-password"], ["POST", "/api/users/2/password"], ["POST", "/api/terminal/create"], ["POST", "/api/ai/action"], ["PATCH", "/api/me/tokens/4"]] as const) {
      assert.equal(grantAllows(all, m, p).ok, false, `${m} ${p}`);
    }
  });

  test("who am I and the MCP endpoint take any token", () => {
    assert.equal(grantAllows(NO_GRANT, "GET", "/api/users/me").ok, true);
    assert.equal(grantAllows(NO_GRANT, "POST", "/api/mcp").ok, true);
  });

  test("approving is its own permission, apart from running", () => {
    assert.equal(grantAllows(grant({ runs: 2 }), "POST", "/api/builds/abc/approve").ok, false);
    assert.equal(grantAllows(grant({ runs: 2 }), "POST", "/api/builds/abc/abort").ok, true);
    assert.equal(grantAllows(grant({ approvals: 2 }), "POST", "/api/builds/abc/approve").ok, true);
  });

  test("secret values are their own permission, apart from variables", () => {
    assert.equal(grantAllows(grant({ variables: 2 }), "POST", "/api/env/reveal").ok, false);
    assert.equal(grantAllows(grant({ variables: 2 }), "GET", "/api/global-env/keys-with-values").ok, false);
    assert.equal(grantAllows(grant({ secrets: 2 }), "POST", "/api/env/reveal").ok, true);
  });
});

describe("tokens from before 2.0.5 keep what their level allowed, and no more", () => {
  test("read sees, and reaches no secrets, approvals or people", () => {
    const g = legacyGrant("read");
    assert.equal(g.pipelines, 1);
    assert.equal(g.runs, 1);
    assert.equal(g.secrets, 0);
    assert.equal(g.approvals, 0);
    assert.equal(g.users, 0);
  });
  test("run also starts, stops and approves runs", () => {
    const g = legacyGrant("run");
    assert.equal(g.runs, 2);
    assert.equal(g.approvals, 2);
    assert.equal(g.pipelines, 1);
  });
  test("full changes everything except people, which no level could", () => {
    const g = legacyGrant("full");
    for (const a of AREAS) assert.equal(g[a.id], a.id === "users" ? 0 : 2, a.id);
  });
});

describe("a grant from a request", () => {
  test("takes every area, each a valid value", () => {
    const g = parseGrant({ pipelines: 2, runs: 1 }, { admin: true });
    assert.equal(g.pipelines, 2);
    assert.equal(g.runs, 1);
    assert.equal(g.users, 0);
  });
  test("refuses see on an allow-only area, and values out of range", () => {
    assert.throws(() => parseGrant({ approvals: 1 }, { admin: true }), /Approval gates/);
    assert.throws(() => parseGrant({ runs: 3 }, { admin: true }), /Runs/);
  });
  test("refuses a grant of nothing", () => {
    assert.throws(() => parseGrant({}, { admin: true }), /at least one area/);
  });
  test("drops admin areas for someone who is not an admin", () => {
    const g = parseGrant({ pipelines: 1, instance: 2, users: 2 }, { admin: false });
    assert.equal(g.instance, 0);
    assert.equal(g.users, 0);
  });
});

describe("presets", () => {
  test("a preset's grant reads as that preset; a changed one does not", () => {
    for (const p of PRESETS) assert.equal(presetOf(p.grant, true), p.id);
    assert.equal(presetOf({ ...PRESETS[0].grant, automation: 2 }, true), null);
  });
  test("read only can call no endpoint that changes anything", () => {
    const changing = endpointsFor(PRESETS.find((p) => p.id === "read")!.grant).filter((e) => e.area !== "always" && e.need === 2);
    assert.deepEqual(changing, []);
  });
});
