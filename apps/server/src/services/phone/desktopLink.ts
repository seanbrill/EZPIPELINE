/**
 * Between this server and the desktop app that started it (2.1.0, design f186), for phones.
 *
 * The app tells the server (POST /desktop/report) what it knows that the server cannot: whether
 * it answers phones on the Wi-Fi, at which addresses, and how its update stands. The server
 * tells the app (in GET /desktop/state, read every few seconds) what people asked for from a
 * page, a phone's included: answer phones on the Wi-Fi, or update now.
 *
 * Kept in memory: the app reports again whenever it starts the server.
 */
import crypto from "crypto";
import type { Request } from "express";
import { SettingsService } from "../SettingsService.js";

const TOKEN = () => process.env.EZP_DESKTOP_TOKEN ?? "";

/** Whether the desktop app started this server (it passes a token only it knows). */
export const startedByDesktop = () => TOKEN().length >= 32;

export interface LanState {
  on: boolean;
  port: number | null;
  /** This computer's names on the network: LocalHostName.local first. */
  names: string[];
  /** Its IPv4 addresses on the network, the likeliest first. */
  addresses: string[];
  error?: string | null;
}
export interface UpdateReport {
  phase: string; current: string; version?: string; notes?: string | null;
  size?: number | null; got?: number; total?: number; message?: string; waiting?: boolean;
  /** The computer it runs on (process.platform), to call it a Mac or a PC. */
  os?: string;
}

let lan: LanState | null = null;
let update: UpdateReport | null = null;
let origin: string | null = null;
let updateAsked = false;

export const desktopLink = {
  get lan(): LanState | null { return lan; },
  get update(): UpdateReport | null { return update; },
  /** Where the app's window opens this server on this computer, such as http://localhost:65260 (2.2.0, f192). */
  get origin(): string | null { return origin; },
  report(r: { lan?: LanState | null; update?: UpdateReport | null; origin?: string | null }) {
    if (r.lan !== undefined) lan = r.lan;
    if (r.update !== undefined) update = r.update;
    if (r.origin !== undefined) origin = typeof r.origin === "string" && /^https?:\/\/[^\s/]+$/.test(r.origin) ? r.origin : null;
  },
  /** People want phones on the Wi-Fi to reach this (Settings › Your phone, step 1). Kept with the data. */
  get lanWanted(): boolean { return SettingsService.getInstance().get("phone.lan") === "1"; },
  set lanWanted(on: boolean) { SettingsService.getInstance().set("phone.lan", on ? "1" : "0"); },
  askUpdate() { updateAsked = true; },
  /** What the app is asked to do, read by it every few seconds; an update is asked once. */
  requests(): { lan: boolean; update: boolean } {
    const r = { lan: desktopLink.lanWanted, update: updateAsked };
    updateAsked = false;
    return r;
  },
};

/**
 * A request the app's Wi-Fi listener passed on from a phone (electron/lan.mjs). It says where
 * from in x-ezp-lan-ip, vouched for by x-ezp-lan-key: only the app knows the key, as it knows
 * the desktop token it comes from. Anything else claiming to be from a phone is not believed.
 */
export const lanKey = () => crypto.createHash("sha256").update(`lan:${TOKEN()}`).digest("hex");
export function viaLan(req: Request): boolean {
  if (!startedByDesktop()) return false;
  const got = req.get("x-ezp-lan-key") ?? "";
  const want = lanKey();
  return got.length === want.length && crypto.timingSafeEqual(Buffer.from(got), Buffer.from(want));
}
/** Who is asking: the phone's address when the app passed it on, else the connection's. */
export function clientIp(req: Request): string {
  if (viaLan(req)) {
    const ip = (req.get("x-ezp-lan-ip") ?? "").trim();
    if (/^[0-9a-fA-F:.]{2,45}$/.test(ip)) return ip;
  }
  return req.ip ?? "unknown";
}
