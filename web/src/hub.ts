// One WebSocket connection to the hub, shared by every page. Reconnects by itself.

import { WS_PATH, type HubMessage, type NotifierMessage } from "../../shared/events.ts";

/** Connect, and keep connected. Returns a way to say something to the hub; it is dropped while the hub is away. */
export function connectHub(
  onMessage: (message: HubMessage) => void,
  onStatus: (connected: boolean) => void,
): (message: NotifierMessage) => void {
  let current: WebSocket | null = null;
  const connect = (): void => {
    const ws = new WebSocket(`ws://${location.host}${WS_PATH}`);
    current = ws;
    ws.addEventListener("open", () => onStatus(true));
    ws.addEventListener("message", (event) => onMessage(JSON.parse(String(event.data)) as HubMessage));
    ws.addEventListener("close", () => {
      onStatus(false);
      setTimeout(connect, 1500);
    });
  };
  connect();
  return (message) => {
    if (current?.readyState === WebSocket.OPEN) current.send(JSON.stringify(message));
  };
}
