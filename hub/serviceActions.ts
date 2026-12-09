// The steps of installing and removing the login service, behind a host
// object so they can be tested without systemd. scripts/service.ts supplies
// the real host.

import { SERVICE_NAME } from "./loginService.ts";

export interface ServiceHost {
  /** `systemctl --user ...`: whether it succeeded, and what it printed. */
  systemctl(args: string[], quiet?: boolean): { ok: boolean; out: string };
  /** Writes the unit so a failure never leaves a half-written file. */
  writeUnit(text: string): void;
  removeUnit(): void;
  unitExists(): boolean;
  sleep(ms: number): void;
  log(line: string): void;
  warn(line: string): void;
}

/** How long to let the hub run before asking whether it is still up. A failed start restarts after 5 seconds, so this must be shorter. */
export const SETTLE_MS = 3000;

/** Returns the exit code. */
export function installService(host: ServiceHost, unitText: string, file: string): number {
  host.writeUnit(unitText);
  host.log(`Wrote ${file}`);
  if (!host.systemctl(["daemon-reload"]).ok) {
    host.warn("systemctl --user did not answer. Is there a systemd user session (are you logged in, not in a container)?");
    return 1;
  }
  // restart rather than start, so installing again picks up the new unit.
  if (!host.systemctl(["enable", SERVICE_NAME]).ok || !host.systemctl(["restart", SERVICE_NAME]).ok) {
    host.warn(`The hub did not start. See: systemctl --user status ${SERVICE_NAME}`);
    return 1;
  }
  // restart returns as soon as the process is forked, so a hub that exits at once (port taken, tsx missing) still "succeeds".
  host.sleep(SETTLE_MS);
  const state = host.systemctl(["is-active", SERVICE_NAME], true).out || "unknown";
  if (state !== "active") {
    host.warn(`The unit is installed and enabled, but the hub is ${state} rather than running.`);
    host.warn("Another hub may already be running (for example `npm start` in a terminal): stop it, then run install again.");
    host.warn(`Otherwise see: journalctl --user -u ${SERVICE_NAME} -e`);
    return 1;
  }
  host.log(`Enabled and started ${SERVICE_NAME}: the hub now starts when you log in.`);
  host.log("Logs: journalctl --user -u agentville -f");
  return 0;
}

/** Returns the exit code. Always asks systemd to disable and stop, so a unit whose file was deleted by hand is still cleaned up. */
export function uninstallService(host: ServiceHost, file: string): number {
  const existed = host.unitExists();
  const disabled = host.systemctl(["disable", "--now", SERVICE_NAME], true);
  if (!disabled.ok && existed) {
    host.warn(`systemctl --user disable --now ${SERVICE_NAME} failed; the unit is left in place so it can be retried.`);
    host.warn(`See: systemctl --user status ${SERVICE_NAME}`);
    return 1;
  }
  if (existed) host.removeUnit();
  host.systemctl(["daemon-reload"], true);
  host.log(existed ? `Stopped and removed ${SERVICE_NAME} (${file})` : `Nothing to remove: ${file} does not exist`);
  return 0;
}
