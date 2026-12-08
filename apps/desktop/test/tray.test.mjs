// The tray icon on Windows and Linux (f207, 2.4.6). They draw an icon as it is, so the Mac's
// black template ring was lost on a dark taskbar; there the tray is the green mark instead.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createTray } from "../electron/tray.mjs";

const icons = join(dirname(fileURLToPath(import.meta.url)), "../electron/icons");
const names = ["idle", "stopped", "wait", "fail", ...Array.from({ length: 9 }, (_, i) => `run-${i}`)];

/** The tray on `platform`, with a fake Electron that records each image it is given. */
function trayOn(platform) {
  const was = Object.getOwnPropertyDescriptor(process, "platform");
  Object.defineProperty(process, "platform", { value: platform });
  const loaded = [];
  const image = (path) => { const i = { path, template: false, setTemplateImage(t) { i.template = t; } }; loaded.push(i); return i; };
  class Tray { on() {} setImage() {} setToolTip() {} setContextMenu() {} destroy() {} constructor() {} }
  try {
    const t = createTray({
      app: { setBadgeCount() {}, dock: { setBadge() {} } },
      Tray,
      Menu: { buildFromTemplate: (x) => x },
      nativeImage: { createFromPath: image },
      Notification: { isSupported: () => false },
    }, { icons, where: () => "This computer", notify: { get: () => false }, loginItem: { get: () => false }, update: () => ({ phase: "idle" }) });
    t.start();
    return { t, loaded };
  } finally {
    Object.defineProperty(process, "platform", was);
  }
}

test("every state the tray can show is drawn for Windows and Linux, at each scale", () => {
  for (const n of names) {
    for (const s of ["", "@1.5x", "@2x"]) assert.ok(existsSync(join(icons, `tray-color-${n}${s}.png`)), `tray-color-${n}${s}.png`);
    assert.ok(existsSync(join(icons, `tray-${n}.png`)), `the Mac's tray-${n}.png`);
  }
});

test("on Windows the tray is the colour mark, not a template image", () => {
  const { t, loaded } = trayOn("win32");
  assert.ok(loaded.length > 0);
  for (const i of loaded) {
    assert.match(basename(i.path), /^tray-color-/);
    assert.equal(i.template, false);
  }
  t.destroy();
});

test("on Linux too", () => {
  const { t, loaded } = trayOn("linux");
  assert.ok(loaded.every((i) => basename(i.path).startsWith("tray-color-")));
  t.destroy();
});

test("a Mac keeps its template ring, tinted to the menu bar", () => {
  const { t, loaded } = trayOn("darwin");
  assert.equal(basename(loaded[0].path), "tray-idle.png");
  assert.equal(loaded[0].template, true);
  t.destroy();
});
