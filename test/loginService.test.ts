import assert from "node:assert/strict";
import { resolve } from "node:path";
import { test } from "node:test";
import { carriedSettings, servicePath, stableNode, systemdWord, unitFile, unitPath } from "../hub/loginService.ts";
import { type ServiceHost, installService, uninstallService } from "../hub/serviceActions.ts";

test("on NixOS the unit runs node through a profile's link, not a store path that garbage collection removes", () => {
  const store = "/nix/store/abc-nodejs-22.23.5/bin/node";
  const links: Record<string, string> = {
    [store]: store,
    "/run/current-system/sw/bin/node": store,
    "/etc/profiles/per-user/ana/bin/node": "/nix/store/old-nodejs-20/bin/node",
  };
  const realpath = (file: string): string | null => links[file] ?? null;
  const path = "/nix/store/abc-nodejs-22.23.5/bin:/etc/profiles/per-user/ana/bin:/run/current-system/sw/bin";
  assert.deepEqual(stableNode(store, path, realpath), { node: "/run/current-system/sw/bin/node", transient: false });
  // Only in nix-shell: nothing outside the store is this node, so it is used, and flagged.
  assert.deepEqual(stableNode(store, "/nix/store/abc-nodejs-22.23.5/bin:/run/wrappers/bin", realpath), { node: store, transient: true });
  // Anywhere else the running node's path is kept as it is.
  assert.deepEqual(stableNode("/opt/node/bin/node", path, realpath), { node: "/opt/node/bin/node", transient: false });
});

test("the unit goes in the user's systemd folder, honouring an absolute XDG_CONFIG_HOME", () => {
  assert.equal(unitPath({}, "/home/ana"), "/home/ana/.config/systemd/user/agentville.service");
  assert.equal(unitPath({ XDG_CONFIG_HOME: "/data/cfg" }, "/home/ana"), "/data/cfg/systemd/user/agentville.service");
  // The spec says a relative XDG_CONFIG_HOME is to be ignored.
  assert.equal(unitPath({ XDG_CONFIG_HOME: "cfg" }, "/home/ana"), "/home/ana/.config/systemd/user/agentville.service");
});

test("the hub's PATH starts with node's folder and leaves out what npm added for the script", () => {
  const npmPath = [
    "/home/ana/agentville/node_modules/.bin",
    "/home/ana/node_modules/.bin",
    "/nix/store/abc-nodejs-22/lib/node_modules/npm/node_modules/@npmcli/run-script/lib/node-gyp-bin",
    "/run/current-system/sw/bin",
    "/home/ana/.local/bin",
    "/nix/store/abc-nodejs-22/bin",
  ].join(":");
  assert.equal(servicePath(npmPath, "/nix/store/abc-nodejs-22/bin"), "/nix/store/abc-nodejs-22/bin:/run/current-system/sw/bin:/home/ana/.local/bin");
  assert.equal(servicePath(undefined, "/opt/node/bin"), "/opt/node/bin");
});

test("store folders from nix-shell are left out of the hub's PATH, profile folders kept", () => {
  const shell = ["/nix/store/x-bash-interactive-5.3/bin", "/nix/store/y-coreutils-9.11/bin", "/run/wrappers/bin", "/home/ana/.nix-profile/bin", "/etc/profiles/per-user/ana/bin", "/run/current-system/sw/bin", "relative/bin"].join(":");
  assert.equal(servicePath(shell, "/home/ana/.nix-profile/bin"), "/home/ana/.nix-profile/bin:/run/wrappers/bin:/etc/profiles/per-user/ana/bin:/run/current-system/sw/bin");
});

test("words in the unit are quoted, with % doubled, and control characters refused", () => {
  assert.equal(systemdWord("/home/ana/my agents/100%"), '"/home/ana/my agents/100%%"');
  assert.equal(systemdWord('a"b\\c'), '"a\\"b\\\\c"');
  assert.throws(() => systemdWord("a\nb"));
});

test("the unit runs the hub with the node found at install time, from full paths only", () => {
  const text = unitFile({ node: "/nix/store/abc-nodejs-22/bin/node", repoRoot: "/home/ana/agentville", path: "/nix/store/abc-nodejs-22/bin:/run/current-system/sw/bin", port: "4800" });
  assert.match(text, /^ExecStart="\/nix\/store\/abc-nodejs-22\/bin\/node" --import tsx "\/home\/ana\/agentville\/hub\/index\.ts"$/m);
  // systemd refuses a quoted WorkingDirectory ("path is not absolute"), so it is written bare.
  assert.match(text, /^WorkingDirectory=\/home\/ana\/agentville$/m);
  assert.match(unitFile({ node: "/n/node", repoRoot: "/home/ana/my 100% agents", path: "/n" }), /^WorkingDirectory=\/home\/ana\/my 100%% agents$/m);
  assert.match(text, /^Environment="PATH=\/nix\/store\/abc-nodejs-22\/bin:\/run\/current-system\/sw\/bin"$/m);
  assert.match(text, /^Environment="AGENTVILLE_PORT=4800"$/m);
  assert.match(text, /^WantedBy=default\.target$/m);
  assert.doesNotMatch(text, /\/usr\/bin/);
  assert.doesNotMatch(unitFile({ node: "/opt/node/bin/node", repoRoot: "/r", path: "/opt/node/bin" }), /AGENTVILLE_PORT/);
  assert.throws(() => unitFile({ node: "node", repoRoot: "/r", path: "" }));
});

test("the unit carries the settings the hub reads from its environment, so a service watches the same config folder as `npm start`", () => {
  const settings = carriedSettings({ CLAUDE_CONFIG_DIR: "/home/ana/.claude-work", AGENTVILLE_NOTIFY: "0", AGENTVILLE_LOG_EVENTS: "", HOME: "/home/ana" });
  assert.deepEqual(settings, { CLAUDE_CONFIG_DIR: "/home/ana/.claude-work", AGENTVILLE_NOTIFY: "0" });
  const text = unitFile({ node: "/opt/node/bin/node", repoRoot: "/r", path: "/opt/node/bin", settings });
  assert.match(text, /^Environment="CLAUDE_CONFIG_DIR=\/home\/ana\/.claude-work"$/m);
  assert.match(text, /^Environment="AGENTVILLE_NOTIFY=0"$/m);
  assert.doesNotMatch(text, /AGENTVILLE_LOG_EVENTS|HOME=/);
  assert.doesNotMatch(unitFile({ node: "/opt/node/bin/node", repoRoot: "/r", path: "/opt/node/bin" }), /CLAUDE_CONFIG_DIR/);
});

test("$ in an ExecStart word is doubled so systemd does not expand it, and left alone in Environment=", () => {
  const text = unitFile({ node: "/opt/node/bin/node", repoRoot: "/home/ana/$HOME/agents", path: "/p", settings: { CLAUDE_CONFIG_DIR: "/home/ana/$x" } });
  assert.match(text, /^ExecStart="\/opt\/node\/bin\/node" --import tsx "\/home\/ana\/\$\$HOME\/agents\/hub\/index\.ts"$/m);
  assert.match(text, /^Environment="CLAUDE_CONFIG_DIR=\/home\/ana\/\$x"$/m);
});

test("a relative CLAUDE_CONFIG_DIR is made absolute for the unit, and the display variables are carried", () => {
  const settings = carriedSettings({ CLAUDE_CONFIG_DIR: "rel/cfg", DISPLAY: ":0", WAYLAND_DISPLAY: "wayland-1" });
  assert.equal(settings.CLAUDE_CONFIG_DIR, resolve("rel/cfg"));
  assert.equal(settings.DISPLAY, ":0");
  assert.equal(settings.WAYLAND_DISPLAY, "wayland-1");
});

function fakeHost(answers: Record<string, { ok: boolean; out?: string }> = {}) {
  const calls: string[] = [];
  const lines: string[] = [];
  let exists = true;
  const host: ServiceHost = {
    systemctl(args) {
      calls.push(args.join(" "));
      const answer = answers[args[0] ?? ""] ?? { ok: true };
      return { ok: answer.ok, out: answer.out ?? "" };
    },
    writeUnit: () => calls.push("write"),
    removeUnit: () => {
      calls.push("remove");
    },
    unitExists: () => exists,
    sleep: (ms) => calls.push(`sleep ${ms}`),
    log: (line) => lines.push(line),
    warn: (line) => lines.push(`WARN ${line}`),
  };
  return { host, calls, lines, setExists: (value: boolean) => (exists = value) };
}

test("install checks the hub is still running after a short wait, and says so when it is not", () => {
  const up = fakeHost({ "is-active": { ok: true, out: "active" } });
  assert.equal(installService(up.host, "unit", "/f"), 0);
  assert.ok(up.calls.indexOf("sleep 3000") < up.calls.indexOf("is-active agentville.service"));
  assert.ok(up.lines.some((line) => line.startsWith("Enabled and started")));

  const looping = fakeHost({ "is-active": { ok: false, out: "activating" } });
  assert.equal(installService(looping.host, "unit", "/f"), 1);
  assert.ok(looping.lines.some((line) => line.startsWith("WARN") && line.includes("activating")));
  assert.ok(!looping.lines.some((line) => line.startsWith("Enabled and started")));
});

test("install stops when systemd does not answer or the start fails", () => {
  assert.equal(installService(fakeHost({ "daemon-reload": { ok: false } }).host, "unit", "/f"), 1);
  const noStart = fakeHost({ restart: { ok: false } });
  assert.equal(installService(noStart.host, "unit", "/f"), 1);
  assert.ok(!noStart.calls.includes("is-active agentville.service"));
});

test("uninstall still disables and stops when the unit file is already gone", () => {
  const gone = fakeHost();
  gone.setExists(false);
  assert.equal(uninstallService(gone.host, "/f"), 0);
  assert.ok(gone.calls.includes("disable --now agentville.service"));
  assert.ok(!gone.calls.includes("remove"));
});

test("uninstall keeps the unit when disable --now fails, so it can be retried", () => {
  const failing = fakeHost({ disable: { ok: false } });
  assert.equal(uninstallService(failing.host, "/f"), 1);
  assert.ok(!failing.calls.includes("remove"));
  const fine = fakeHost();
  assert.equal(uninstallService(fine.host, "/f"), 0);
  assert.ok(fine.calls.includes("remove"));
});
