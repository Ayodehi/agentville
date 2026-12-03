// Pairs a browser with the hub: opens the village with the key that lets the
// page answer, approve and change things. The key is not printed, so it does
// not end up in a terminal's scrollback or a pasted log.
//
//   npm run pair

import { execFileSync } from "node:child_process";
import { HUB_PORT } from "../shared/events.ts";
import { loadKey, pairingLink } from "../hub/pageKey.ts";

execFileSync("open", [pairingLink(HUB_PORT, loadKey())]);
console.log("Opened the village in your default browser. That browser can now answer and approve.");
