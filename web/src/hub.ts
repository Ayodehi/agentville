// One WebSocket connection to the hub, shared by every page. Reconnects by itself.

import { WS_PATH, type HubMessage } from "../../shared/events.ts";

export function connectHub(
  onMessage: (message: HubMessage) => void,
  onStatus: (connected: boolean) => void,
): void {
  const ws = new WebSocket(`ws://${location.host}${WS_PATH}`);
  ws.addEventListener("open", () => onStatus(true));
  ws.addEventListener("message", (event) => onMessage(JSON.parse(String(event.data)) as HubMessage));
  ws.addEventListener("close", () => {
    onStatus(false);
    setTimeout(() => connectHub(onMessage, onStatus), 1500);
  });
}
