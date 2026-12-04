/**
 * Profile pictures (Phase 14, f174). The browser crops and scales the picture
 * to a 256px square before it is sent; this checks that what arrives is that:
 * a PNG, JPEG or WebP data URL whose bytes really are that kind of image, and
 * small. Anything else is refused, so nothing but a picture is ever stored or
 * handed to another person's browser.
 */
// Under the JSON body limit (100 KB) once base64 grows it by a third; a 256px picture is 10–40 KB.
export const AVATAR_MAX_BYTES = 64 * 1024;

const MAGIC: Record<string, (b: Buffer) => boolean> = {
  "image/png": (b) => b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  "image/jpeg": (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  "image/webp": (b) => b.length > 12 && b.subarray(0, 4).toString("ascii") === "RIFF" && b.subarray(8, 12).toString("ascii") === "WEBP",
};

export function checkAvatar(dataUrl: unknown): string {
  const s = typeof dataUrl === "string" ? dataUrl : "";
  const m = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(s);
  if (!m) throw Object.assign(new Error("Send a PNG, JPEG or WebP picture."), { status: 400 });
  const bytes = Buffer.from(m[2], "base64");
  if (bytes.length > AVATAR_MAX_BYTES) throw Object.assign(new Error("That picture is too big: 64 KB at most."), { status: 413 });
  if (!MAGIC[m[1]](bytes)) throw Object.assign(new Error("That is not the picture it says it is."), { status: 400 });
  return `data:${m[1]};base64,${bytes.toString("base64")}`;
}
