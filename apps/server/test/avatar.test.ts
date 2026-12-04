// Profile pictures (Phase 14): only a small picture that is what it says it is.
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkAvatar } from "../src/services/avatar.js";

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40, 1)]);
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(40, 1)]);
const WEBP = Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WEBP"), Buffer.alloc(40, 1)]);
const url = (type: string, b: Buffer) => `data:${type};base64,${b.toString("base64")}`;

test("PNG, JPEG and WebP pictures pass", () => {
  for (const [t, b] of [["image/png", PNG], ["image/jpeg", JPEG], ["image/webp", WEBP]] as const) assert.equal(checkAvatar(url(t, b)), url(t, b));
});

test("anything else is refused", () => {
  const bad = [
    undefined, "", "hello", url("image/svg+xml", Buffer.from("<svg onload=alert(1)>")), url("text/html", Buffer.from("<script>")),
    url("image/png", JPEG), url("image/jpeg", Buffer.from("<script>alert(1)</script>")),
    `data:image/png;base64,${PNG.toString("base64")}"><img src=x>`, "javascript:alert(1)",
    url("image/png", Buffer.concat([PNG, Buffer.alloc(70 * 1024)])),
  ];
  for (const b of bad) assert.throws(() => checkAvatar(b), (e: any) => e.status === 400 || e.status === 413, String(b).slice(0, 40));
});
