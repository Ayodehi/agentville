import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { findResident, handleMcp, SAY_LIMIT, villageCall } from "../hub/villageTools.ts";
import type { Agent } from "../shared/events.ts";

function agent(name: string, extra: Partial<Agent> = {}): Agent {
  return {
    id: `id-${name}`,
    sessionId: `id-${name}`,
    kind: "main",
    agentType: "main",
    name,
    project: "demo",
    cwd: "/p/demo",
    parentId: null,
    status: "working",
    currentAction: null,
    environment: "work",
    focus: null,
    nickname: null,
    statusLine: null,
    task: null,
    startedAt: 0,
    lastEventAt: 0,
    endedAt: null,
    ...extra,
  };
}

test("a hook event's tool call is recognised as a village tool", () => {
  assert.deepEqual(villageCall("mcp__agentville__village_say", { text: " hello " }), { tool: "say", text: "hello" });
  assert.deepEqual(villageCall("mcp__agentville__village_status", { text: "" }), { tool: "status", text: "" });
  assert.deepEqual(villageCall("mcp__agentville__village_send", { to: "api", text: "hi" }), { tool: "send", to: "api", text: "hi" });
  assert.equal(villageCall("mcp__agentville__village_say", { text: "x".repeat(1000) })?.tool === "say" && true, true);
  assert.equal((villageCall("mcp__agentville__village_say", { text: "x".repeat(1000) }) as { text: string }).text.length, SAY_LIMIT);
  assert.equal(villageCall("mcp__agentville__village_residents", {}), null, "listing residents needs no action");
  assert.equal(villageCall("mcp__agentville__village_send", { text: "no recipient" }), null);
  assert.equal(villageCall("mcp__other__village_say", { text: "hi" }), null);
  assert.equal(villageCall("Bash", { command: "ls" }), null);
  assert.equal(villageCall(undefined, undefined), null);
});

test("a resident is found by name or project, within one environment only", () => {
  const agents = [
    agent("api-work", { project: "api" }),
    agent("web-work", { project: "web" }),
    agent("elsewhere", { environment: "home" }),
    agent("helper", { kind: "subagent" }),
    agent("twin-a", { project: "twins" }),
    agent("twin-b", { project: "twins" }),
  ];
  const found = (name: string): string => {
    const result = findResident(agents, "work", name);
    return "agent" in result ? result.agent.name : result.error;
  };
  assert.equal(found("API-Work"), "api-work");
  assert.equal(found("web"), "web-work");
  assert.equal(found("id-web-work"), "web-work");
  assert.match(found("elsewhere"), /No resident/);
  assert.match(found("helper"), /No resident/);
  assert.match(found("twins"), /More than one/);
});

test("the MCP endpoint lists the tools and only shows residents of its own environment", async () => {
  const agents = [agent("api-work", { statusLine: "fixing login" }), agent("secret", { environment: "home" })];
  const server = createServer((req, res) => void handleMcp(req, res, "work", () => agents));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  const call = async (method: string, params: unknown): Promise<{ result?: Record<string, unknown> }> => {
    const response = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    return (await response.json()) as { result?: Record<string, unknown> };
  };
  try {
    const hello = await call("initialize", { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "test", version: "0" } });
    assert.match(String(hello.result?.instructions), /Agentville/);

    const tools = ((await call("tools/list", {})).result?.tools as Array<{ name: string }>).map((tool) => tool.name).sort();
    assert.deepEqual(tools, ["village_residents", "village_say", "village_send", "village_status"]);

    const residents = JSON.stringify((await call("tools/call", { name: "village_residents", arguments: {} })).result);
    assert.match(residents, /api-work/);
    assert.match(residents, /fixing login/);
    assert.doesNotMatch(residents, /secret/);

    const refused = JSON.stringify((await call("tools/call", { name: "village_send", arguments: { to: "secret", text: "hi" } })).result);
    assert.match(refused, /No resident/);
  } finally {
    server.close();
  }
});
