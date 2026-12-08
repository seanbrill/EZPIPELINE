/**
 * Zoom from the keyboard on Windows and Linux (2.4.5).
 *
 * The View menu's Zoom In is Electron's role, whose shortcut is Ctrl+Plus: on
 * Windows that is Ctrl+Shift+=, so Ctrl+= (what every browser takes) did
 * nothing. On a Mac the menu takes ⌘= already and this is not used. Here the
 * window reads the keys itself, before the page and the menu: Ctrl+= or
 * Ctrl++ (the numpad's too) in, Ctrl+- out, Ctrl+0 back to 100%, in the same
 * half-steps as the menu.
 */
export const STEP = 0.5;
export const MIN = -3;
export const MAX = 5;

/** What a key does to the zoom: +1 in, -1 out, 0 back to 100%, null not a zoom key. */
export function zoomKey(input) {
  if (!input || input.type !== "keyDown" || !input.control || input.alt || input.meta) return null;
  if (input.key === "=" || input.key === "+") return 1;
  if (input.key === "-" || input.key === "_") return -1;
  if (input.key === "0" || input.code === "Numpad0") return 0;
  return null;
}

/** The zoom level after a key: half a step each way, held between MIN and MAX. */
export function nextZoom(level, key) {
  if (key === 0) return 0;
  return Math.min(MAX, Math.max(MIN, (Number(level) || 0) + key * STEP));
}
