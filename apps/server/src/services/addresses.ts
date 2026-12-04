/**
 * Where this instance answers (2.2.0, design f192 U2), for Settings › General's Public URL, so
 * the address saved there is one that works.
 *
 * A server in a container, or started by the desktop app, cannot see the addresses people use
 * to reach it: the app reports its window's address and its Wi-Fi listener (POST /desktop/report).
 * A hosted server knows no more than the browser does, so the page adds its own address.
 *
 * The probe tells this instance from anything else at an address: Settings › General asks for
 * one, then fetches <address>/api/instance/probe?n=… from the browser; only this server knows it.
 */
import crypto from "crypto";
import { desktopLink, startedByDesktop } from "./phone/desktopLink.js";

export interface Address {
  url: string;
  /** computer: only this computer reaches it; wifi: phones and computers on the same network. */
  where: "computer" | "wifi";
}

export function addresses(): Address[] {
  const out: Address[] = [];
  if (!startedByDesktop()) return out;
  if (desktopLink.origin) out.push({ url: desktopLink.origin, where: "computer" });
  const lan = desktopLink.lan;
  if (lan?.on && lan.port) {
    // The .local name first: it stays when the network gives the computer another address.
    for (const host of [lan.names[0], lan.addresses[0]]) if (host) out.push({ url: `https://${host}:${lan.port}`, where: "wifi" });
  }
  return out;
}

const PROBE_LIFE = 5 * 60_000;
const probes = new Map<string, number>();

function prune() {
  const now = Date.now();
  for (const [n, until] of probes) if (until < now) probes.delete(n);
  // Only admins ask for them; a cap keeps a loop from growing the map anyway.
  while (probes.size > 100) probes.delete(probes.keys().next().value as string);
}

export function newProbe(): string {
  prune();
  const n = crypto.randomBytes(18).toString("base64url");
  probes.set(n, Date.now() + PROBE_LIFE);
  return n;
}

export function isProbe(n: unknown): boolean {
  prune();
  return typeof n === "string" && probes.has(n);
}
