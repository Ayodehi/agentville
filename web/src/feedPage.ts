import { connectHub } from "./hub.ts";
import { addFeedItem, removeAgent, setOnline, setSnapshot, upsertAgent } from "./feed.ts";

const statusEl = document.getElementById("status")!;
// The feed shows the environment chosen in the village (all of them if none was chosen).
let environment: string | null = null;
const shown = (item: { environment: string }): boolean => environment === null || item.environment === environment;

connectHub(
  (message) => {
    switch (message.type) {
      case "hello":
        statusEl.textContent = `Hub connected · v${message.hubVersion}`;
        break;
      case "snapshot":
        environment = localStorage.getItem("agentville.environment");
        if (!message.environments.some((candidate) => candidate.id === environment)) environment = null;
        setSnapshot(message.agents.filter(shown), message.feed.filter(shown));
        setOnline(true);
        break;
      case "agent-upsert":
        if (shown(message.agent)) upsertAgent(message.agent);
        break;
      case "agent-remove":
        removeAgent(message.id);
        break;
      case "feed-item":
        if (shown(message.item)) addFeedItem(message.item);
        break;
      case "heartbeat":
        break;
    }
  },
  (connected) => {
    statusEl.className = connected ? "up" : "down";
    if (!connected) {
      statusEl.textContent = "Hub disconnected. Retrying...";
      setOnline(false);
    }
  },
);
