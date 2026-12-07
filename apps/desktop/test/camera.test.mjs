// What a page may ask the app for (camera.mjs, 2.4.4, f204): the camera for a profile picture,
// video alone and only for EZPipeline's own pages; macOS asked once; nothing else new.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cameraSettingsUrl, createPermissions } from "../electron/camera.mjs";

const OURS = "http://127.0.0.1:61234/settings/account";
const ask = (opts, permission, details) => new Promise((resolve) => createPermissions({
  mac: true, trustedUrl: (u) => u.startsWith("http://127.0.0.1:61234/"), cameraStatus: () => "granted", askCamera: async () => true, ...opts,
})(null, permission, resolve, details));

test("the camera alone, for one of EZPipeline's pages", async () => {
  assert.equal(await ask({}, "media", { mediaTypes: ["video"], requestingUrl: OURS }), true);
  assert.equal(await ask({}, "media", { mediaTypes: ["video", "audio"], requestingUrl: OURS }), false, "never with the microphone");
  assert.equal(await ask({}, "media", { mediaTypes: ["audio"], requestingUrl: OURS }), false);
  assert.equal(await ask({}, "media", { mediaTypes: [], requestingUrl: OURS }), false);
  assert.equal(await ask({}, "media", { mediaTypes: ["video"], requestingUrl: "https://elsewhere.test/" }), false, "not for another site");
});

test("on a Mac, macOS is asked the first time, and a refusal there stays a refusal", async () => {
  let asked = 0;
  const askCamera = async () => { asked++; return true; };
  assert.equal(await ask({ cameraStatus: () => "not-determined", askCamera }, "media", { mediaTypes: ["video"], requestingUrl: OURS }), true);
  assert.equal(asked, 1);
  assert.equal(await ask({ cameraStatus: () => "not-determined", askCamera: async () => false }, "media", { mediaTypes: ["video"], requestingUrl: OURS }), false);
  assert.equal(await ask({ cameraStatus: () => "not-determined", askCamera: async () => { throw new Error("no"); } }, "media", { mediaTypes: ["video"], requestingUrl: OURS }), false);
  for (const s of ["denied", "restricted"]) {
    assert.equal(await ask({ cameraStatus: () => s, askCamera }, "media", { mediaTypes: ["video"], requestingUrl: OURS }), false, s);
  }
  assert.equal(asked, 1, "not asked again once it has answered");
  assert.equal(await ask({ mac: false, cameraStatus: () => { throw new Error("not on a Mac"); } }, "media", { mediaTypes: ["video"], requestingUrl: OURS }), true);
});

test("everything else is as it was", async () => {
  for (const p of ["clipboard-sanitized-write", "fullscreen", "notifications"]) assert.equal(await ask({}, p, {}), true, p);
  for (const p of ["geolocation", "midi", "openExternal", "pointerLock"]) assert.equal(await ask({}, p, { requestingUrl: OURS }), false, p);
});

test("where the camera switch is", () => {
  assert.match(cameraSettingsUrl("darwin"), /^x-apple\.systempreferences:.*Privacy_Camera$/);
  assert.equal(cameraSettingsUrl("win32"), "ms-settings:privacy-webcam");
  assert.equal(cameraSettingsUrl("linux"), null);
});
