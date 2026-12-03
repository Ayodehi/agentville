// Made-up agents for `/?demo=N`: a way to see the roster, and with `&busy`
// the behaviour, without live sessions.

import type { Activity } from "../../../shared/activity.ts";
import type { Agent, AgentDetails, HubMessage } from "../../../shared/events.ts";

const HELPER_TYPES = ["Explore", "general-purpose", "workflow-subagent", "Plan", "general-purpose", "workflow-subagent"];
const STATUSES: Agent["status"][] = ["working", "idle", "working", "waiting", "working", "done"];

export function demoAgents(count: number): Agent[] {
  const agents: Agent[] = [];
  // Roughly two in five are main agents; the rest are their helpers.
  const mains = Math.max(1, Math.round(count * 0.4));
  const make = (index: number, parent: Agent | null): Agent => ({
    id: parent ? `${parent.id}:helper-${index}` : `demo-session-${index}`,
    sessionId: parent ? parent.sessionId : `demo-session-${index}`,
    kind: parent ? "subagent" : "main",
    agentType: parent ? HELPER_TYPES[index % HELPER_TYPES.length]! : "main",
    name: parent ? "" : `session ${index + 1}`,
    project: "demo",
    cwd: "/demo",
    parentId: parent ? parent.id : null,
    status: STATUSES[index % STATUSES.length]!,
    currentAction: null,
    environment: "demo",
    focus: null,
    nickname: parent ? null : ["Bram", "Isolde", "Tavi", "Orrin", "Maeve", "Corwin"][index % 6]!,
    statusLine: null,
    task: parent ? "Find where the hooks are installed" : "Make the village come alive",
    startedAt: Date.now() - (index + 1) * 95_000,
    lastEventAt: Date.now(),
    endedAt: null,
  });
  for (let i = 0; i < Math.min(mains, count); i++) agents.push(make(i, null));
  for (let i = mains; i < count; i++) agents.push(make(i, agents[i % mains]!));
  return agents;
}

/** Made-up status-window facts for a demo agent. */
export function demoDetails(agent: Agent | undefined): AgentDetails | null {
  if (!agent) return null;
  const seed = agent.id.length * 7919;
  return {
    model: agent.kind === "main" ? "claude-demo-large" : "claude-demo-small",
    contextTokens: 40_000 + (seed % 260_000),
    outputTokens: 5_000 + (seed % 90_000),
    lastMessage:
      agent.kind === "main"
        ? "The roads are mapped and the tests pass. Next I will teach the helpers to follow their summoner, then check the whole village in the browser."
        : "Found it: the hooks are installed from scripts/hooks.ts and forwarded by hooks/forward.sh.",
    lastMessageAt: Date.now(),
    lastPrompt: null,
  };
}

const WORK: Array<[tool: string, text: string, activity?: Activity]> = [
  ["Read", "Reading hub/state.ts"],
  ["Grep", 'Searching for "walkGrid"'],
  ["Edit", "Editing web/src/village/scene.ts"],
  ["Write", "Writing test/pathfind.test.ts"],
  ["Bash", "Running the tests", "test"],
  ["Bash", "Checking types", "test"],
  ["Bash", "Committing the change", "git"],
  ["Bash", "Pushing the branch", "git"],
  ["Bash", "Listing the deployed stacks", "cloud"],
  ["Bash", "Reading the pull request", "review"],
  ["Skill", "Reviewing the change", "review"],
  ["ExitPlanMode", "Presenting the plan", "plan"],
  ["Bash", "Listing the folder"],
  ["WebSearch", "Searching the web: phaser tweens"],
  ["WebFetch", "Fetching docs.phaser.io"],
  ["Agent", "Summoning Explore: find the hooks"],
];

/** Every so often, give one made-up agent something new to do, or a rest. */
export function startBusyDemo(agents: Agent[], send: (message: HubMessage) => void): void {
  let feedId = 1;
  const change = (): void => {
    const agent = agents[Math.floor(Math.random() * agents.length)]!;
    const roll = Math.random();
    const now = Date.now();
    agent.lastEventAt = now;
    if (roll < 0.62) {
      const [tool, text, activity = null] = WORK[Math.floor(Math.random() * WORK.length)]!;
      agent.status = "working";
      agent.currentAction = { tool, text, activity, startedAt: now };
      send({ type: "feed-item", item: { id: feedId++, ts: now, agentId: agent.id, agentName: agent.name, environment: agent.environment, kind: "tool", text } });
    } else if (roll < 0.76) {
      agent.status = "working"; // thinking
      agent.currentAction = null;
    } else if (roll < 0.84) {
      agent.status = "waiting";
      agent.currentAction = { tool: "Bash", text: "Needs permission: delete files", activity: null, startedAt: now };
    } else {
      agent.status = "idle";
      agent.currentAction = null;
      const kind = roll < 0.92 ? "finish" : "error";
      send({
        type: "feed-item",
        item: { id: feedId++, ts: now, agentId: agent.id, agentName: agent.name, environment: agent.environment, kind, text: kind === "finish" ? "Finished its turn" : "Failed: tests" },
      });
    }
    send({ type: "agent-upsert", agent: { ...agent } });
  };
  for (let i = 0; i < agents.length; i++) change();
  setInterval(change, 900);
}
