import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { beat } from "../hub/heartbeat.ts";
import { fsRootsOf, ipv4Addresses, isLoopback, lanSetting, loadViewKey, publishViewKey, splitTarget, viewCookie, viewerDecision, viewerHostAllowed, viewerMayRead, viewKeyOf, viewLinks, type LanView, type ViewerRequest } from "../hub/access.ts";

const KEY = "a".repeat(48);
const PAGE_KEY = "b".repeat(48);
const PORT = 4747;
const ADDRESSES = ["192.168.1.20", "fe80::1"];
const LAN: LanView = { enabled: true, address: "0.0.0.0", names: ["macbook.local"] };

/** A request from a phone that has the view key, unless told otherwise. */
// Split as the hub does: the path as sent, never normalised, so these tests see what the hub sees.
function request(method: string, url: string, extra: Partial<ViewerRequest> = {}): ViewerRequest {
  const { path, query, rawQuery } = splitTarget(url);
  return { method, path, query, rawQuery, host: "192.168.1.20:4747", origin: undefined, cookie: `agentville-view-${PORT}=${KEY}`, ...extra };
}
const FS_ROOTS = ["/repo/shared/", "/repo/node_modules/"];
const decide = (req: ViewerRequest, lan = LAN): string => viewerDecision(req, lan, KEY, PORT, ADDRESSES, "/ws", FS_ROOTS).kind;

/** Every route in hub/index.ts that answers, approves, sends, changes or does more than read. */
const MUTATING: Array<[string, string]> = [
  ["POST", "/hooks"],
  ["POST", "/asks"],
  ["POST", "/asks/0123456789abcdef"],
  ["POST", "/paired"],
  ["POST", "/agents/s1/project"],
  ["POST", "/agents/s1/name"],
  ["POST", "/agents/s1/messages"],
  ["POST", "/agents/s1/notes"],
  ["POST", "/agents/messenger:work/connections/slack"],
  ["POST", "/agents/messenger:work/outbox/dabc-1"],
  ["POST", "/agents/mayor:work/relays/rabc-1"],
  ["POST", "/agents/tinker:work/issues/i1"],
  ["POST", "/environments/default/settings"],
  ["GET", "/environments/default/settings"],
  ["POST", "/mcp/default"],
  ["GET", "/mcp/default"],
  ["POST", "/mcp-resident/default/0f0f0f0f-0000-0000-0000-000000000000/gate"],
  ["GET", "/mcp-resident/default/0f0f0f0f-0000-0000-0000-000000000000"],
  ["GET", "/mail/wait?session=s1"],
  ["GET", "/__open-in-editor?file=/etc/passwd"],
  ["PUT", "/state"],
  ["DELETE", "/agents/s1/details"],
  ["PATCH", "/"],
  ["OPTIONS", "/asks/0123456789abcdef"],
];

test("a screen with the view key is refused on every route that answers, approves or changes something", () => {
  for (const [method, path] of MUTATING) {
    assert.equal(decide(request(method, path)), "deny", `${method} ${path}`);
    // Carrying the pairing key as well makes no difference: it is not checked for viewers at all.
    assert.equal(decide(request(method, path, { origin: "http://192.168.1.20:4747" })), "deny", `${method} ${path} from the page`);
  }
});

test("a route nobody has listed is refused: the viewer rules are a list of reads", () => {
  for (const path of ["/new-thing", "/agents/s1/something-new", "/data/page-key", "/view-key", "/.env", "/src/../data/page-key"]) {
    assert.equal(decide(request("GET", path)), "deny", path);
  }
});

test("a screen with the view key may read the page and the village", () => {
  for (const path of ["/", "/index.html", "/feed.html", "/state", "/health", "/agents/s1/details", "/agents/s1%3Aa1/conversation", "/agents/s1/history", "/src/villagePage.ts", "/@vite/client", "/village/map.png", "/manifest.webmanifest"]) {
    assert.equal(decide(request("GET", path)), "read", path);
  }
  assert.equal(decide(request("HEAD", "/")), "read");
  assert.equal(decide(request("GET", "/ws", { upgrade: true, origin: "http://192.168.1.20:4747" })), "read");
});

test("without the view key, or with the wrong one, nothing is shown", () => {
  assert.equal(decide(request("GET", "/state", { cookie: undefined })), "deny");
  assert.equal(decide(request("GET", "/", { cookie: `agentville-view-${PORT}=${"c".repeat(48)}` })), "deny");
  assert.equal(decide(request("GET", "/state", { cookie: `agentville-view-${PORT}=${KEY.slice(1)}` })), "deny");
  // The pairing key is not a view key.
  assert.equal(decide(request("GET", "/state", { cookie: `agentville-view-${PORT}=${PAGE_KEY}` })), "deny");
  assert.equal(decide(request("GET", "/ws", { upgrade: true, cookie: undefined, origin: "http://192.168.1.20:4747" })), "deny");
});

test("the view link admits a screen once, with a cookie its scripts cannot read", () => {
  const admitted = viewerDecision(request("GET", `/view?key=${KEY}`, { cookie: undefined }), LAN, KEY, PORT, ADDRESSES, "/ws");
  assert.equal(admitted.kind, "admit");
  const cookie = (admitted as { cookie: string }).cookie;
  assert.match(cookie, /HttpOnly/);
  // Lax: Safari drops Strict cookies on restored tabs and on links tapped in other apps.
  assert.match(cookie, /SameSite=Lax/);
  assert.equal(viewKeyOf(cookie.split(";")[0], PORT), KEY);
  assert.equal(decide(request("GET", "/view?key=nope", { cookie: undefined })), "deny");
  assert.equal(decide(request("GET", `/view?key=${PAGE_KEY}`, { cookie: undefined })), "deny");
  assert.equal(decide(request("POST", `/view?key=${KEY}`, { cookie: undefined })), "deny");
});

test("with LAN view off, every request from another machine is refused", () => {
  const off = lanSetting({});
  assert.equal(off.enabled, false);
  assert.equal(off.address, "127.0.0.1");
  for (const path of ["/", "/state", `/view?key=${KEY}`]) assert.equal(decide(request("GET", path), off), "deny");
});

test("a viewer must address this machine by one of its own names (no DNS rebinding)", () => {
  assert.equal(decide(request("GET", "/state", { host: "evil.example:4747" })), "deny");
  assert.equal(decide(request("GET", "/state", { host: "192.168.1.99:4747" })), "deny");
  assert.equal(decide(request("GET", "/state", { host: "192.168.1.20:8080" })), "deny");
  assert.equal(decide(request("GET", "/state", { host: undefined })), "deny");
  assert.equal(decide(request("GET", "/state", { host: "macbook.local:4747" })), "read");
  assert.equal(decide(request("GET", "/state", { host: "[fe80::1]:4747" })), "read");
  // A page on another site is turned away even with the cookie.
  assert.equal(decide(request("GET", "/state", { origin: "http://evil.example" })), "deny");
  assert.equal(decide(request("GET", "/ws", { upgrade: true, origin: "http://evil.example" })), "deny");
  assert.equal(viewerHostAllowed("MacBook.Local:4747", PORT, ADDRESSES, ["macbook.local"]), true);
});

test("LAN view is switched on only by AGENTVILLE_LAN=1, and odd names are dropped", () => {
  assert.equal(lanSetting({ AGENTVILLE_LAN: "true" }).enabled, false);
  assert.equal(lanSetting({ AGENTVILLE_LAN: "0" }).enabled, false);
  const on = lanSetting({ AGENTVILLE_LAN: "1", AGENTVILLE_LAN_NAMES: "MacBook.local, bad name,,x:1" });
  assert.deepEqual(on, { enabled: true, address: "0.0.0.0", names: ["macbook.local"] });
});

test("loopback is told from the network", () => {
  for (const address of ["127.0.0.1", "127.5.0.9", "::1", "::ffff:127.0.0.1"]) assert.equal(isLoopback(address), true, address);
  for (const address of [undefined, "", "192.168.1.20", "::ffff:10.0.0.2", "fe80::1", "1127.0.0.1"]) assert.equal(isLoopback(address), false, String(address));
});

test("only GET and HEAD can ever be reads", () => {
  for (const method of ["POST", "PUT", "DELETE", "PATCH", "OPTIONS", undefined]) assert.equal(viewerMayRead(method, "/state"), false, String(method));
});

test("the view key is kept private, and --new replaces it", () => {
  const file = join(mkdtempSync(join(tmpdir(), "agentville-view-")), "data", "view-key");
  const first = loadViewKey(file);
  assert.match(first, /^[a-f0-9]{48}$/);
  assert.equal(loadViewKey(file), first);
  assert.equal(statSync(file).mode & 0o777, 0o600);
  const second = loadViewKey(file, true);
  assert.notEqual(second, first);
  assert.equal(readFileSync(file, "utf8").trim(), second);
  assert.deepEqual(viewLinks(["192.168.1.20", "fe80::1"], 4747, second), [`http://192.168.1.20:4747/view?key=${second}`, `http://[fe80::1]:4747/view?key=${second}`]);
  assert.match(viewCookie(second, 4747), /^agentville-view-4747=[a-f0-9]{48}; Path=\/;/);
});

test("two first uses at once end up with one key: the one already published wins", () => {
  const file = join(mkdtempSync(join(tmpdir(), "agentville-view-")), "data", "view-key");
  const hub = "c".repeat(48);
  const script = "d".repeat(48);
  assert.equal(publishViewKey(file, hub), hub);
  assert.equal(publishViewKey(file, script), hub);
  assert.equal(readFileSync(file, "utf8").trim(), hub);
  assert.equal(publishViewKey(file, script, true), script);
  assert.equal(loadViewKey(file), script);
  writeFileSync(file, "junk\n");
  assert.equal(publishViewKey(file, hub), hub);
});

test("a path is judged as it will be served: encoded and dot segments, backslashes and a leading // are refused", () => {
  for (const path of [
    "/src/../data/page-key",
    "/src/%2e%2e%2f%2e%2e%2fdata/page-key",
    "/src/%2E%2E/data/page-key",
    "/src/..%2fdata/page-key",
    "/src/..%5cdata",
    "/src/..\\data",
    "/src/./villagePage.ts",
    "//x/state",
    "//",
  ]) {
    assert.equal(decide(request("GET", path)), "deny", path);
  }
});

test("a target that would not parse as a URL is refused, not thrown on", () => {
  for (const target of ["//", "//:", "http://[", "/%", "/state?%zz"]) {
    assert.doesNotThrow(() => decide(request("GET", target)), target);
    assert.equal(decide(request("GET", target, { upgrade: true })), "deny", target);
  }
});

test("a key of the right length with a character outside ASCII is refused, not thrown on", () => {
  const odd = `${"a".repeat(47)}\u00e9`;
  assert.equal(odd.length, KEY.length);
  assert.doesNotThrow(() => decide(request("GET", "/state", { cookie: `agentville-view-${PORT}=${odd}` })));
  assert.equal(decide(request("GET", "/state", { cookie: `agentville-view-${PORT}=${odd}` })), "deny");
  assert.equal(decide(request("GET", "/ws", { cookie: `agentville-view-${PORT}=${odd}`, upgrade: true })), "deny");
  assert.equal(decide(request("GET", `/view?key=${encodeURIComponent(odd)}`, { cookie: undefined })), "deny");
});

test("/@fs/ is open only under the folders the page imports from", () => {
  assert.equal(decide(request("GET", "/@fs/repo/shared/events.ts")), "read");
  assert.equal(decide(request("GET", "/@fs/repo/node_modules/phaser/dist/phaser.js")), "read");
  // A folder with a space comes percent-encoded from the browser.
  assert.equal(viewerDecision(request("GET", "/@fs/My%20Projects/repo/shared/events.ts"), LAN, KEY, PORT, ADDRESSES, "/ws", ["/My Projects/repo/shared/"]).kind, "read");
  assert.equal(viewerDecision(request("GET", "/@fs/My%20Projects/repo/data/page-key"), LAN, KEY, PORT, ADDRESSES, "/ws", ["/My Projects/repo/shared/"]).kind, "deny");
  assert.equal(decide(request("GET", "/@fs/repo/shared/%E0%A4%A")), "deny");
  for (const path of ["/@fs/repo/data/page-key", "/@fs/etc/passwd", "/@fs/repo/sharedfoo/x.ts", "/@fs/repo/hub/index.ts"]) {
    assert.equal(decide(request("GET", path)), "deny", path);
  }
});

test("Vite queries that hand a file over as text or a URL are refused", () => {
  for (const query of ["raw", "url", "inline", "worker", "sharedworker", "worker_file&type=module", "direct", "html-proxy", "import&raw"]) {
    assert.equal(decide(request("GET", `/src/villagePage.ts?${query}`)), "deny", query);
    assert.equal(decide(request("GET", `/@fs/repo/shared/events.ts?${query}`)), "deny", query);
  }
  assert.equal(decide(request("GET", "/src/villagePage.ts?import")), "read");
  assert.equal(decide(request("GET", "/node_modules/.vite/deps/phaser.js?v=1234abcd")), "read");
});

test("the hub's own answers are GET only: HEAD would fall through to the page", () => {
  for (const path of ["/state", "/health", "/agents/s1/details", "/agents/s1/conversation", "/agents/s1/history"]) {
    assert.equal(decide(request("HEAD", path)), "deny", path);
    assert.equal(decide(request("GET", path)), "read", path);
  }
  assert.equal(decide(request("HEAD", "/index.html")), "read");
});

test("Vite's query words are refused wherever they sit, and a viewer target has no second ? or #", () => {
  for (const target of ["/src/key.ts?x?raw", "/src/key.ts?x?url", "/src/key.ts?import&x?inline", "/src/key.ts?a=1#raw", "/src/key.ts?x?y", "/src/key.ts?RAW"]) {
    assert.equal(decide(request("GET", target)), "deny", target);
  }
  assert.equal(decide(request("GET", "/src/key.ts?import&t=123")), "read");
  // Not a Vite word, but not a query the page sends either.
  assert.equal(decide(request("GET", "/src/key.ts?rawish=1")), "deny");
});

test("the live connection takes no query", () => {
  assert.equal(decide(request("GET", "/ws?x=1", { upgrade: true })), "deny");
  assert.equal(decide(request("GET", "/ws", { upgrade: true })), "read");
});

test("a viewer's query is only one the page sends: import, v=<hash>, t=<time>", () => {
  for (const ok of ["/src/villagePage.ts?import", "/node_modules/.vite/deps/phaser.js?v=1a2b3c4d", "/src/villagePage.ts?t=1796340000000", "/src/x.ts?import&t=1796340000000"]) {
    assert.equal(decide(request("GET", ok)), "read", ok);
  }
  for (const bad of ["/src/villagePage.ts?a=%1b%5b1A%1b%5b2KFAKE%20LINE.x", "/src/x.ts?raw.x", "/src/x.ts?inline.x", "/src/x.ts?worker_file.x&type=module", "/src/x.ts?import&raw.x", "/src/x.ts?a.x", "/src/x.ts?import&", "/src/x.ts?v=", "/src/x.ts?lang.ts"]) {
    assert.equal(decide(request("GET", bad)), "deny", bad);
  }
});

test("control characters and stray % in a viewer's path are refused", () => {
  for (const bad of ["/src/%1bx.ts", "/src/%7fx.ts", "/src/%0ax.ts", "/src/%zz.ts", "/src/a%.ts"]) assert.equal(decide(request("GET", bad)), "deny", bad);
  assert.equal(decide(request("GET", "/agents/s1%3Aa1/details")), "read");
});

test("the page itself takes its plain options, still with no escapes", () => {
  for (const ok of ["/?ambient", "/?ambient&follow=off&quiet=22-6&dwell=30", "/?demo=12&busy", "/feed.html?x=1"]) assert.equal(decide(request("GET", ok)), "read", ok);
  for (const bad of ["/?a=%1b%5b2K", "/?raw", "/?ambient#x", "/?a?b", "/?" + "a".repeat(201)]) assert.equal(decide(request("GET", bad)), "deny", bad);
});


test("the cookie is named for the hub's port, so two hubs on one machine do not share it", () => {
  assert.equal(viewKeyOf(`agentville-view-4747=${KEY}`, 4748), null);
  assert.equal(viewKeyOf(`agentville-view-4748=${PAGE_KEY}; agentville-view-4747=${KEY}`, 4747), KEY);
  assert.equal(viewKeyOf(`agentville-view=${KEY}`, 4747), null);
  assert.equal(decide(request("GET", "/state", { cookie: `agentville-view=${KEY}` })), "deny");
  assert.match(viewCookie(KEY, 4748), /^agentville-view-4748=/);
});

test("a key file whose mode cannot be changed is still used", () => {
  const dir = mkdtempSync(join(tmpdir(), "agentville-view-"));
  const file = join(dir, "view-key");
  writeFileSync(file, `${KEY}\n`, { mode: 0o600 });
  chmodSync(dir, 0o500);
  try {
    // Only meaningful where the file's owner may not chmod it; as root chmod succeeds and the key is simply read.
    assert.equal(loadViewKey(file), KEY);
  } finally {
    chmodSync(dir, 0o700);
  }
  writeFileSync(file, `${KEY}\n`, { mode: 0o644 });
  assert.equal(loadViewKey(file), KEY);
  assert.equal(statSync(file).mode & 0o777, 0o600);
});

test("only IPv4 addresses are offered, since the hub listens on 0.0.0.0", () => {
  const interfaces = {
    en0: [
      { address: "192.168.1.20", family: "IPv4", internal: false },
      { address: "FE80::1", family: "IPv6", internal: false },
    ],
    old: [{ address: "10.0.0.5", family: 4, internal: false }],
    lo0: [{ address: "127.0.0.1", family: "IPv4", internal: true }],
    down: undefined,
  };
  assert.deepEqual(ipv4Addresses(interfaces), ["192.168.1.20", "10.0.0.5"]);
});

test("folders are named as Vite serves them under /@fs/, on Windows too", () => {
  assert.deepEqual(fsRootsOf("/repo/shared"), ["/repo/shared/"]);
  assert.deepEqual(fsRootsOf("/repo/shared/"), ["/repo/shared/"]);
  assert.deepEqual(fsRootsOf("C:\\Users\\me\\agentville\\shared"), ["/C:/Users/me/agentville/shared/", "/c:/Users/me/agentville/shared/"]);
  const roots = fsRootsOf("C:\\Users\\me\\agentville\\node_modules");
  assert.equal(viewerMayRead("GET", "/@fs/C:/Users/me/agentville/node_modules/three/build/three.module.js", new URLSearchParams(), roots), true);
  assert.equal(viewerMayRead("GET", "/@fs/C:/Users/me/secret.txt", new URLSearchParams(), roots), false);
});

test("the sounds page keeps its script in a file, which a viewer may fetch", () => {
  assert.equal(viewerMayRead("GET", "/sounds.html", new URLSearchParams(), FS_ROOTS), true);
  assert.equal(viewerMayRead("GET", "/src/soundsPage.ts", new URLSearchParams("t=1"), FS_ROOTS, "t=1"), true);
  assert.doesNotMatch(readFileSync(new URL("../web/sounds.html", import.meta.url), "utf8"), /<script(?![^>]*\bsrc=)[^>]*>\s*\S/, "no inline script: Vite would serve it as ?html-proxy, which viewers are refused");
});

test("a viewer that misses a pong is dropped on the next beat", () => {
  const log: string[] = [];
  const socket = (name: string) => ({ ping: () => log.push(`ping ${name}`), terminate: () => log.push(`terminate ${name}`) });
  const alive = socket("alive");
  const gone = socket("gone");
  const waiting = new Set<ReturnType<typeof socket>>();
  beat([alive, gone], waiting);
  waiting.delete(alive); // its pong arrived
  beat([alive, gone], waiting);
  assert.deepEqual(log, ["ping alive", "ping gone", "ping alive", "terminate gone"]);
  assert.equal(waiting.has(gone), false);
});
