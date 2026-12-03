// The link that opens the village on another screen (a phone, a tablet, a
// second computer) for watching only. The hub must be started with
// AGENTVILLE_LAN=1 for the link to work.
//
//   npm run view            print the link for each of this machine's addresses
//   npm run view -- --new   make a new view key first; screens that had the old one are locked out (restart the hub)
//
// The view key is not the pairing key: whoever has the link can watch your
// sessions, including what they are asked and what they say, but cannot
// answer, approve, type or change anything.

import { networkInterfaces } from "node:os";
import { HUB_PORT } from "../shared/events.ts";
import { loadViewKey, viewLinks, VIEW_KEY_FILE } from "../hub/access.ts";

const fresh = process.argv.includes("--new");
const key = loadViewKey(VIEW_KEY_FILE, fresh);
const addresses = Object.values(networkInterfaces()).flatMap((list) => (list ?? []).filter((entry) => !entry.internal && entry.family === "IPv4").map((entry) => entry.address));

if (addresses.length === 0) {
  console.log("This machine has no network address other than its own loopback, so no other screen can reach it.");
  process.exit(1);
}
if (fresh) console.log("Made a new view key. Restart the hub so it takes effect; screens with the old link can no longer watch.\n");
console.log("Open one of these on the other screen. Anyone with the link can watch your sessions, not answer them:\n");
for (const link of viewLinks(addresses, HUB_PORT, key)) console.log(`  ${link}`);
console.log("\nThe hub must be running with AGENTVILLE_LAN=1. The link sets a cookie and drops the key from the address bar.");
