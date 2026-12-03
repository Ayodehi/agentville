// Pairing with the hub. Anyone who can reach the hub's port can watch the
// village; to answer, approve or change anything, a request must carry the key
// the hub keeps. `npm run pair` opens the page with the key after the "#",
// which never leaves the browser; it is kept here and taken out of the address.

const STORE = "agentville.key";
const HEADER = "x-agentville-key";

const fromLink = location.hash.match(/^#key=([a-f0-9]{48})$/);
if (fromLink) {
  localStorage.setItem(STORE, fromLink[1]!);
  history.replaceState(null, "", location.pathname + location.search);
}

/** Whether this page was opened on the machine running the hub. Another screen can only ever watch. */
export const ON_THIS_MACHINE = ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);

export const UNPAIRED = ON_THIS_MACHINE
  ? "This browser can watch but not answer. Run `npm run pair` in the Agentville folder."
  : "This screen can watch but not answer. Answering is only possible on the computer running the hub.";

/** `fetch` to the hub, carrying the key if this browser has one. */
export function hubFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const key = localStorage.getItem(STORE);
  return fetch(url, key ? { ...init, headers: { ...(init.headers as Record<string, string> | undefined), [HEADER]: key } } : init);
}

/** Whether the hub accepts this browser's key. Null if the hub could not be asked. */
export async function isPaired(): Promise<boolean | null> {
  try {
    const response = await hubFetch("/paired", { method: "POST" });
    return response.status === 204 ? true : response.status === 403 ? false : null;
  } catch {
    return null;
  }
}
