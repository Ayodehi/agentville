// Lets the Mayor's "continue" count as yours, or takes that back.
//
//   npm run manage -- on     --env <id> | --scope user | --file <path to a CLAUDE.md>
//   npm run manage -- off    --env <id> | --scope user | --file <path to a CLAUDE.md>
//   npm run manage -- status
//
// It adds one marked paragraph to a CLAUDE.md, in your voice, saying that a
// message from the village's Mayor to keep work moving is your standing
// instruction. Nothing else in the file is changed, and `off` removes exactly
// what `on` added.
//
// --env   the CLAUDE.md of an environment in agentville.local.json (all its sessions)
// --scope user   the CLAUDE.md of your Claude config directory (all its sessions)
// --file  one CLAUDE.md, for example a single project's

import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { loadEnvironments } from "../hub/environments.ts";
import { STANDING_NOTE, setStanding, standingFile, standingIn } from "../hub/standing.ts";

const [action, ...rest] = process.argv.slice(2);
const valueOf = (flag: string): string | undefined => {
  const at = rest.indexOf(flag);
  return at >= 0 ? rest[at + 1] : undefined;
};

function usage(): never {
  console.error(
    "Usage: npm run manage -- on|off --env <id from agentville.local.json>\n" +
      "       npm run manage -- on|off --scope user\n" +
      "       npm run manage -- on|off --file <path to a CLAUDE.md>\n" +
      "       npm run manage -- status",
  );
  process.exit(1);
}

function target(): string {
  const env = valueOf("--env");
  const file = valueOf("--file");
  if (env) {
    const environment = loadEnvironments().find((candidate) => candidate.id === env);
    if (!environment) {
      console.error(`No environment "${env}" in agentville.local.json. Try: npm run manage -- status`);
      process.exit(1);
    }
    return standingFile(environment.configDir);
  }
  if (file) return resolve(file);
  if (valueOf("--scope") === "user") return standingFile(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude"));
  return usage();
}

if (action === "status") {
  const user = standingFile(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude"));
  const environments = loadEnvironments();
  if (!environments.some((environment) => standingFile(environment.configDir) === user)) console.log(`user             ${standingIn(user) ? "on " : "off"}  (${user})`);
  for (const environment of environments) {
    const path = standingFile(environment.configDir);
    console.log(`env ${environment.id.padEnd(12)} ${standingIn(path) ? "on " : "off"}  (${path})`);
  }
} else if (action === "on") {
  const path = target();
  const changed = setStanding(path, true);
  console.log(changed ? `Added to ${path}:\n` : `Already in ${path}:\n`);
  console.log(STANDING_NOTE.replace(/^/gm, "  "));
  console.log(
    "\nWhat this does: a session you have let the Mayor manage will now take his\n" +
      '"continue" as yours when it stops between steps. Without this paragraph Claude\n' +
      "Code treats his message as automated and the session waits for you.\n" +
      "Sessions read CLAUDE.md when they start, so ones already running need restarting.\n" +
      'Switch the offers on in the village: Settings, Mayor, "Offer to manage villagers".\n' +
      "To take it back: npm run manage -- off (with the same --env, --scope or --file).",
  );
} else if (action === "off") {
  const path = target();
  console.log(setStanding(path, false) ? `Removed from ${path}. Running sessions keep it until they restart.` : `Not in ${path}: nothing to remove`);
} else {
  usage();
}
