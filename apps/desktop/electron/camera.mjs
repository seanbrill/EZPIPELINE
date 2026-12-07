/**
 * What a page may ask the app for (2.4.4, f204). Nothing needs a microphone or a location; the
 * camera is for taking a profile picture, so a page gets it only for video alone, never with the
 * microphone, and only a page of EZPipeline's own. On a Mac, macOS is asked the first time
 * (electron-builder.yml says why, as NSCameraUsageDescription); once it was refused there, the
 * page is told no and says where to turn it on.
 */
export const PLAIN = ["clipboard-sanitized-write", "fullscreen", "notifications"];

/** For session.setPermissionRequestHandler. */
export function createPermissions({ mac, trustedUrl, cameraStatus, askCamera }) {
  return (_wc, permission, cb, details = {}) => {
    if (permission !== "media") { cb(PLAIN.includes(permission)); return; }
    const types = details.mediaTypes ?? [];
    if (!types.length || types.some((t) => t !== "video") || !trustedUrl(String(details.requestingUrl ?? ""))) { cb(false); return; }
    if (!mac) { cb(true); return; }
    const status = cameraStatus();
    if (status === "granted") { cb(true); return; }
    if (status !== "not-determined") { cb(false); return; }
    Promise.resolve().then(askCamera).then((ok) => cb(ok === true), () => cb(false));
  };
}

/** Where the system's camera switch for apps is, to open from the page; null where there is none. */
export function cameraSettingsUrl(platform) {
  if (platform === "darwin") return "x-apple.systempreferences:com.apple.preference.security?Privacy_Camera";
  if (platform === "win32") return "ms-settings:privacy-webcam";
  return null;
}
