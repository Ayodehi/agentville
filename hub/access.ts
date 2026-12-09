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
import { chmodSync, linkSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

export const VIEW_KEY_FILE = fileURLToPath(new URL("../data/view-key", import.meta.url));
/** Cookies ignore ports, so two hubs on one machine would share a plain name and overwrite each other's key. */
export const viewCookieName = (port: number): string => `agentville-view-${port}`;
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

/** The key a file holds, if it holds a good one. */
function readViewKey(file: string): string | null {
  try {
    const kept = readFileSync(file, "utf8").trim();
    if (!/^[a-f0-9]{48}$/.test(kept)) return null;
    try {
      // A key written by hand, or by an older version, may be readable by others: it is made private again.
      chmodSync(file, 0o600);
    } catch {
      // A good key stays in use even where the mode cannot be changed (a file owned by someone else, a share).
    }
    return kept;
  } catch {
    return null; // none yet
  }
}

/**
 * Puts `key` in the file and returns the key the file ends up holding. Written beside it first, so a hub
 * starting at that moment never reads a half-written file; the new file's own mode applies even when an
 * older, looser one was there. Unless `replace`, a good key already there wins and is returned instead: the
 * hub and `npm run view` can both find none at once, and each must print the key the other will keep.
 */
export function publishViewKey(file: string, key: string, replace = false): string {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const next = `${file}.${process.pid}.tmp`;
  writeFileSync(next, `${key}\n`, { mode: 0o600 });
  try {
    chmodSync(next, 0o600);
    if (!replace) {
      try {
        // Fails when the file exists, where a rename would silently replace it.
        linkSync(next, file);
        return key;
      } catch {
        const winner = readViewKey(file);
        if (winner) return winner;
        // Something unusable is there: it is replaced below.
      }
    }
    renameSync(next, file);
    return key;
  } finally {
    rmSync(next, { force: true });
  }
}

/** The view key in a file, made on first use. `fresh` replaces it, which locks out every screen that had the old one. */
export function loadViewKey(file = VIEW_KEY_FILE, fresh = false): string {
  return (!fresh && readViewKey(file)) || publishViewKey(file, randomBytes(24).toString("hex"), fresh);
}

function same(given: string | null | undefined, key: string): boolean {
  if (typeof given !== "string") return false;
  // Compared as bytes: a string of the right length with a character outside ASCII is longer in bytes, and timingSafeEqual throws on that.
  const a = Buffer.from(given);
  const b = Buffer.from(key);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** The view key a request's cookies carry, if any. */
export function viewKeyOf(cookieHeader: string | undefined, port: number): string | null {
  const wanted = viewCookieName(port);
  for (const part of (cookieHeader ?? "").split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === wanted) return rest.join("=");
  }
  return null;
}

/** The cookie that lets a screen keep watching. Not readable by the page's scripts, and never sent by another site's page. */
// Lax, not Strict: Safari leaves Strict cookies off when a tab it unloaded is restored
// and on the hop from a link tapped in another app (WebKit bugs 200345, 232666), so a
// phone would be locked out. Lax is still never sent on another site's requests from
// inside its page, and nothing a view key reaches can change anything.
export const viewCookie = (key: string, port: number): string => `${viewCookieName(port)}=${key}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${VIEW_COOKIE_SECONDS}`;

/**
 * This machine's IPv4 addresses, the only ones the hub listens on (0.0.0.0). `family` is a number in some Node versions.
 */
export function ipv4Addresses(interfaces: Record<string, Array<{ address: string; family: string | number; internal: boolean }> | undefined>): string[] {
  return Object.values(interfaces).flatMap((list) => (list ?? []).filter((entry) => !entry.internal && (entry.family === "IPv4" || entry.family === 4)).map((entry) => entry.address.toLowerCase()));
}

/**
 * The folder names under which Vite serves a directory as /@fs/<root>. On Windows a path such as C:\repo\shared is
 * served as /@fs/C:/repo/shared, so backslashes become slashes and a drive letter gets the leading slash; the drive
 * letter is offered in both cases, since either may be what the page was given.
 */
export function fsRootsOf(directory: string): string[] {
  const slashed = directory.replace(/\\/g, "/").replace(/\/+$/, "");
  const rooted = slashed.startsWith("/") ? slashed : `/${slashed}`;
  const drive = rooted.match(/^\/([a-z]):/i);
  const forms = drive ? [rooted, `/${drive[1]!.toLowerCase()}${rooted.slice(2)}`, `/${drive[1]!.toUpperCase()}${rooted.slice(2)}`] : [rooted];
  return [...new Set(forms.map((form) => `${form}/`))];
}

/** The links that open the village on another screen, one per address of this machine. */
export const viewLinks = (addresses: string[], port: number, key: string): string[] => addresses.map((address) => `http://${address.includes(":") ? `[${address}]` : address}:${port}/view?key=${key}`);

/**
 * Reads a viewer may make. Everything else is refused: every POST (answering,
 * approving, messages, renames, settings, hook events) and the GETs that do
 * more than read (the wake-up hook's wait, the Settings panel, which can start
 * a tool search, and the tool servers).
 */
/** The hub's own answers. GET only: HEAD on these would fall through to the page instead. */
const VIEWER_API: RegExp[] = [/^\/state$/, /^\/health$/, /^\/agents\/[^/]+\/(details|conversation|history)$/];
/** The page and its files. */
const VIEWER_FILES: RegExp[] = [
  /^\/$/,
  /^\/(index|feed|sounds)\.html$/,
  // The page's own code and art, as Vite serves it.
  /^\/(src|village|@vite|@id|node_modules)\//,
  /^\/[a-z0-9-]+\.(png|svg|ico|webmanifest)$/,
];
/** Vite queries that hand over a file as text or a URL, rather than as the module the page imports. */
const VIEWER_REFUSED_QUERIES = ["raw", "url", "inline", "worker", "sharedworker", "worker_file", "direct", "html-proxy"];
const VIEWER_REFUSED_QUERY_TEXT = new RegExp(`(^|[?&])(${VIEWER_REFUSED_QUERIES.join("|")})\\b`, "i");
/** Every query a viewer's page sends, and nothing else: import, v=<hash> and t=<time>, in any order. */
const VIEWER_QUERY = /^(?:(?:import|v=[\w.-]{1,64}|t=\d{1,16})(?:&(?!$)|$))+$/;
/** The page's own addresses, and the plain options they take (letters, digits and = & . , - only). */
const VIEWER_PAGE = /^\/((index|feed|sounds)\.html)?$/;
const VIEWER_PAGE_QUERY = /^[\w.,=&-]{1,200}$/;

/**
 * Whether a viewer may read this path. `path` is exactly what will be served,
 * undecoded, so it is judged as it is: anything that could mean something else
 * once decoded or normalised (dot segments, encoded slashes, dots or
 * backslashes, a leading `//`) is refused. `/@fs/` is allowed only under the
 * folders the page imports from (`fsRoots`, absolute paths ending in `/`).
 */
export function viewerMayRead(method: string | undefined, path: string, query: URLSearchParams = new URLSearchParams(), fsRoots: string[] = [], rawQuery = ""): boolean {
  if (method !== "GET" && method !== "HEAD") return false;
  if (path.startsWith("//") || path.startsWith("/__") || path.includes("\\") || /%(2e|2f|5c)/i.test(path)) return false;
  // Control characters, encoded or not, and a % that starts no escape: nothing the page asks for has them, and
  // Vite would decode them into its own log (terminal escape sequences included).
  if (/[\x00-\x1f\x7f]|%(?:[01][0-9a-f]|7f)|%(?![0-9a-f]{2})/i.test(path)) return false;
  if (path.split("/").some((segment) => segment === "." || segment === "..")) return false;
  if (VIEWER_REFUSED_QUERIES.some((name) => query.has(name))) return false;
  // Vite looks for these anywhere in the query, after a second ? as well, so the raw text is checked the same way.
  // A viewer's page never sends a second ? or a #, so either is refused outright.
  if (/[?#]/.test(rawQuery) || VIEWER_REFUSED_QUERY_TEXT.test(rawQuery)) return false;
  // And beyond that, only the queries the page sends: its code files ask for ?import, Vite's ?v=<hash> and ?t=<time>;
  // the page itself takes plain options such as ?ambient&follow=off or ?demo=12, with no escapes in them.
  if (rawQuery && !(VIEWER_PAGE.test(path) ? VIEWER_PAGE_QUERY : VIEWER_QUERY).test(rawQuery)) return false;
  if (VIEWER_API.some((pattern) => pattern.test(path))) return method === "GET";
  if (path.startsWith("/@fs/")) {
    // The browser sends the folder's name percent-encoded (a space as %20); the roots are plain paths. Encoded dots,
    // slashes and backslashes were refused above, so decoding cannot make a new segment.
    let decoded: string;
    try {
      decoded = decodeURI(path.slice("/@fs".length));
    } catch {
      return false;
    }
    return fsRoots.some((root) => decoded.startsWith(root));
  }
  return VIEWER_FILES.some((pattern) => pattern.test(path));
}

/** A request's path and query as sent: nothing decoded or normalised, so the path is judged as it will be served. */
export function splitTarget(target: string | undefined): { path: string; query: URLSearchParams; rawQuery: string } {
  const raw = target ?? "/";
  const mark = raw.indexOf("?");
  if (mark === -1) return { path: raw, query: new URLSearchParams(), rawQuery: "" };
  const rawQuery = raw.slice(mark + 1);
  return { path: raw.slice(0, mark), query: new URLSearchParams(rawQuery), rawQuery };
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
  /** The path as sent, without the query: not decoded or normalised, since that is what gets served. */
  path: string;
  query: URLSearchParams;
  host: string | undefined;
  origin: string | undefined;
  cookie: string | undefined;
  /** True for a WebSocket upgrade. */
  upgrade?: boolean;
  /** The query as sent, undecoded. */
  rawQuery?: string;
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
export function viewerDecision(request: ViewerRequest, lan: LanView, viewKey: string, port: number, addresses: string[], wsPath: string, fsRoots: string[] = []): ViewerDecision {
  const deny = { kind: "deny" } as const;
  if (!lan.enabled) return deny;
  if (!viewerHostAllowed(request.host, port, addresses, lan.names)) return deny;
  // A browser names its origin on anything but a plain page load; it must be the village as this screen knows it.
  if (request.origin !== undefined && request.origin !== `http://${request.host!.toLowerCase()}`) return deny;
  if (request.path === "/view" && request.method === "GET" && !request.upgrade) {
    return same(request.query.get("key"), viewKey) ? { kind: "admit", cookie: viewCookie(viewKey, port) } : deny;
  }
  if (!same(viewKeyOf(request.cookie, port), viewKey)) return deny;
  // The live connection is asked for exactly as the page asks for it, with no query.
  if (request.upgrade) return request.method === "GET" && request.path === wsPath && !request.rawQuery ? { kind: "read" } : deny;
  return viewerMayRead(request.method, request.path, request.query, fsRoots, request.rawQuery ?? "") ? { kind: "read" } : deny;
}
