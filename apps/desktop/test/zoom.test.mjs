// Zoom from the keyboard on Windows and Linux (zoom.mjs, 2.4.5): Ctrl+= did nothing there,
// because the menu's Zoom In is Ctrl+Plus, which is Ctrl+Shift+= on a Windows keyboard.
import { test } from "node:test";
import assert from "node:assert/strict";
import { MAX, MIN, nextZoom, zoomKey } from "../electron/zoom.mjs";

const key = (k, more = {}) => ({ type: "keyDown", key: k, control: true, alt: false, meta: false, shift: false, ...more });

test("Ctrl+= zooms in, as in a browser, and so do Ctrl++ and the numpad's +", () => {
  assert.equal(zoomKey(key("=")), 1);
  assert.equal(zoomKey(key("+", { shift: true })), 1);
  assert.equal(zoomKey(key("+", { code: "NumpadAdd" })), 1);
});

test("Ctrl+- zooms out and Ctrl+0 goes back to 100%", () => {
  assert.equal(zoomKey(key("-")), -1);
  assert.equal(zoomKey(key("_", { shift: true })), -1);
  assert.equal(zoomKey(key("0")), 0);
});

test("nothing else is taken", () => {
  assert.equal(zoomKey(key("=", { control: false })), null, "= alone is typing");
  assert.equal(zoomKey(key("=", { type: "keyUp" })), null);
  assert.equal(zoomKey(key("=", { alt: true })), null);
  assert.equal(zoomKey(key("k")), null, "Ctrl+K is the palette's");
  assert.equal(zoomKey(undefined), null);
});

test("half a step at a time, held between the ends", () => {
  assert.equal(nextZoom(0, 1), 0.5);
  assert.equal(nextZoom(0.5, -1), 0);
  assert.equal(nextZoom(2, 0), 0);
  assert.equal(nextZoom(MAX, 1), MAX);
  assert.equal(nextZoom(MIN, -1), MIN);
  assert.equal(nextZoom(undefined, 1), 0.5);
});
