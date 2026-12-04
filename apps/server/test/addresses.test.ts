// Where this instance answers (2.2.0, f192 U2): what Settings › General lists beside the Public
// URL, from what the desktop app reports; and the probe that tells this instance from another.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import os from "os";
import path from "path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ezp-addresses-"));
process.env.EZP_DATA_DIR = tmp;

const { addresses, isProbe, newProbe } = await import("../src/services/addresses.js");
const { desktopLink } = await import("../src/services/phone/desktopLink.js");

test("not started by the desktop app: the server knows no address, the page adds its own", () => {
  delete process.env.EZP_DESKTOP_TOKEN;
  desktopLink.report({ origin: "http://localhost:65260" });
  assert.deepEqual(addresses(), []);
});

test("the desktop app's window, then its Wi-Fi name and address when phones are on", () => {
  process.env.EZP_DESKTOP_TOKEN = "t".repeat(64);
  try {
    desktopLink.report({ origin: "http://localhost:65260", lan: { on: false, port: 52144, names: ["my-mac.local"], addresses: ["192.168.1.23"] } });
    assert.deepEqual(addresses(), [{ url: "http://localhost:65260", where: "computer" }]);
    desktopLink.report({ lan: { on: true, port: 52144, names: ["my-mac.local"], addresses: ["192.168.1.23", "10.0.0.7"] } });
    assert.deepEqual(addresses(), [
      { url: "http://localhost:65260", where: "computer" },
      { url: "https://my-mac.local:52144", where: "wifi" },
      { url: "https://192.168.1.23:52144", where: "wifi" },
    ]);
    // Only an origin: nothing with a path, a space or a script in it is kept.
    desktopLink.report({ origin: "javascript:alert(1)" });
    assert.equal(desktopLink.origin, null);
    desktopLink.report({ origin: "http://localhost:1/x" });
    assert.equal(desktopLink.origin, null);
  } finally {
    delete process.env.EZP_DESKTOP_TOKEN;
    desktopLink.report({ origin: null, lan: null });
  }
});

test("a probe is this server's own until it runs out, and nothing else is", () => {
  const n = newProbe();
  assert.equal(isProbe(n), true);
  assert.equal(isProbe("x" + n), false);
  assert.equal(isProbe(undefined), false);
  assert.equal(isProbe(["a"]), false);
  // Many asked for: the oldest go, the newest stay.
  const many = Array.from({ length: 150 }, () => newProbe());
  assert.equal(isProbe(many[0]), false);
  assert.equal(isProbe(many[149]), true);
});

test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
