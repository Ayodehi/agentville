// Who may do what when the village is shown on another screen.
//
// By default the hub listens on 127.0.0.1 and nothing here comes into play.
// With AGENTVILLE_LAN=1 it listens on every interface, so a phone or a second
// computer on the same network can watch the village. Such a request is a
// "viewer": it may read the page and the village's state, and nothing else.
// Everything a viewer asks for is checked here against a short list of reads;
// anything not on the list is refused, whatever key or token it carries.
//
// A viewer proves itself with the view key (data/view-key), which is not the
// pairing key: having it lets a screen watch, never answer. It reaches the
// screen once, in the link `npm run view` prints, and is then kept as a
// cookie the page's scripts cannot read.
//
// All of this is pure so it can be tested without starting the hub.

import { randomBytes, timingSafeEqual } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

export const VIEW_KEY_FILE = fileURLToPath(new URL("../data/view-key", import.meta.url));
export const VIEW_COOKIE = "agentville-view";
/** How long a screen stays able to watch before it needs the link again. */
const VIEW_COOKIE_SECONDS = 30 * 24 * 3600;

export interface LanView {
  /** False: loopback only, as before. */
  enabled: boolean;
  /** Where the hub listens. */
  address: string;
  /** Names besides this machine's own addresses that a viewer may use for it, such as "macbook.local". */
  names: string[];
}

/** What AGENTVILLE_LAN and AGENTVILLE_LAN_NAMES ask for. Anything but "1" leaves the hub local-only. */
export function lanSetting(env: Record<string, string | undefined>): LanView {
  const enabled = env.AGENTVILLE_LAN === "1";
  const names = (env.AGENTVILLE_LAN_NAMES ?? "")
    .split(",")
    .map((name) => name.trim().toLowerCase())
    .filter((name) => /^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?$/.test(name));
  return { enabled, address: enabled ? "0.0.0.0" : "127.0.0.1", names: enabled ? names : [] };
}

/** Whether a connection comes from this machine. */
export function isLoopback(address: string | undefined): boolean {
  if (!address) return false;
  const plain = address.startsWith("::ffff:") ? address.slice(7) : address;
  return plain === "::1" || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(plain);
}

/** The view key in a file, made on first use. `fresh` replaces it, which locks out every screen that had the old one. */
export function loadViewKey(file = VIEW_KEY_FILE, fresh = false): string {
  if (!fresh) {
    try {
      const kept = readFileSync(file, "utf8").trim();
      if (/^[a-f0-9]{48}$/.test(kept)) return kept;
    } catch {
      // none yet
    }
  }
  const key = randomBytes(24).toString("hex");
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  writeFileSync(file, `${key}\n`, { mode: 0o600 });
  return key;
}

function same(given: string | null | undefined, key: string): boolean {
  if (typeof given !== "string" || given.length !== key.length) return false;
  return timingSafeEqual(Buffer.from(given), Buffer.from(key));
}

/** The view key a request's cookies carry, if any. */
export function viewKeyOf(cookieHeader: string | undefined): string | null {
  for (const part of (cookieHeader ?? "").split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === VIEW_COOKIE) return rest.join("=");
  }
  return null;
}

/** The cookie that lets a screen keep watching. Not readable by the page's scripts, and never sent by another site's page. */
// Lax, not Strict: Safari leaves Strict cookies off when a tab it unloaded is restored
// and on the hop from a link tapped in another app (WebKit bugs 200345, 232666), so a
// phone would be locked out. Lax is still never sent on another site's requests from
// inside its page, and nothing a view key reaches can change anything.
export const viewCookie = (key: string): string => `${VIEW_COOKIE}=${key}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${VIEW_COOKIE_SECONDS}`;

/** The links that open the village on another screen, one per address of this machine. */
export const viewLinks = (addresses: string[], port: number, key: string): string[] => addresses.map((address) => `http://${address.includes(":") ? `[${address}]` : address}:${port}/view?key=${key}`);

/**
 * Reads a viewer may make. Everything else is refused: every POST (answering,
 * approving, messages, renames, settings, hook events) and the GETs that do
 * more than read (the wake-up hook's wait, the Settings panel, which can start
 * a tool search, and the tool servers).
 */
const VIEWER_READS: RegExp[] = [
  /^\/$/,
  /^\/(index|feed|sounds)\.html$/,
  /^\/state$/,
  /^\/health$/,
  /^\/agents\/[^/]+\/(details|conversation|history)$/,
  // The page's own code and art, as Vite serves it; its file-system rules still apply.
  /^\/(src|village|@vite|@fs|@id|node_modules)\//,
  /^\/[a-z0-9-]+\.(png|svg|ico|webmanifest)$/,
];

export function viewerMayRead(method: string | undefined, path: string): boolean {
  if (method !== "GET" && method !== "HEAD") return false;
  if (path.includes("..") || path.startsWith("/__")) return false;
  return VIEWER_READS.some((pattern) => pattern.test(path));
}

/** Whether a viewer addressed this machine by one of its own names: anything else may be a DNS-rebinding page. */
export function viewerHostAllowed(host: string | undefined, port: number, addresses: string[], names: string[]): boolean {
  if (!host) return false;
  const match = host.toLowerCase().match(/^(\[[0-9a-f:.]+\]|[^:]+):(\d+)$/);
  if (!match || Number(match[2]) !== port) return false;
  const name = match[1]!.replace(/^\[|\]$/g, "");
  return addresses.includes(name) || names.includes(name);
}

export interface ViewerRequest {
  method: string | undefined;
  /** The path, without the query. */
  path: string;
  query: URLSearchParams;
  host: string | undefined;
  origin: string | undefined;
  cookie: string | undefined;
  /** True for a WebSocket upgrade. */
  upgrade?: boolean;
}

export type ViewerDecision =
  /** Refused. */
  | { kind: "deny" }
  /** The view link: set the cookie and send the screen to the village. */
  | { kind: "admit"; cookie: string }
  /** A read the viewer may make. */
  | { kind: "read" };

/**
 * What to do with a request that did not come from this machine. Refuses
 * unless LAN view is on, the machine was addressed by its own name, the request
 * did not come from another site, it carries the view key, and it is a read.
 */
export function viewerDecision(request: ViewerRequest, lan: LanView, viewKey: string, port: number, addresses: string[], wsPath: string): ViewerDecision {
  const deny = { kind: "deny" } as const;
  if (!lan.enabled) return deny;
  if (!viewerHostAllowed(request.host, port, addresses, lan.names)) return deny;
  // A browser names its origin on anything but a plain page load; it must be the village as this screen knows it.
  if (request.origin !== undefined && request.origin !== `http://${request.host!.toLowerCase()}`) return deny;
  if (request.path === "/view" && request.method === "GET" && !request.upgrade) {
    return same(request.query.get("key"), viewKey) ? { kind: "admit", cookie: viewCookie(viewKey) } : deny;
  }
  if (!same(viewKeyOf(request.cookie), viewKey)) return deny;
  if (request.upgrade) return request.method === "GET" && request.path === wsPath ? { kind: "read" } : deny;
  return viewerMayRead(request.method, request.path) ? { kind: "read" } : deny;
}
