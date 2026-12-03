import assert from "node:assert/strict";
import { test } from "node:test";
import { applyEvent, createState } from "../hub/state.ts";
import { actionActivity, commandActivity, helperFocus, promptStartsReview } from "../shared/activity.ts";

test("shell commands are recognised as tests, git, cloud or review", () => {
  const cases: Array<[string, string | null]> = [
    ["npm test", "test"],
    ["npm run -s typecheck && npm test 2>&1 | grep pass", "test"],
    ["cd /repo && pnpm lint", "test"],
    ["python -m pytest tests/ -k login", "test"],
    ["npx tsc --noEmit", "test"],
    ["CI=1 go test ./...", "test"],
    ["./gradlew :app:test", "test"],
    ["git status --short", "git"],
    ["cd /repo && git add -A && git commit -m 'x'", "git"],
    ["gh pr create --fill", "git"],
    ["npm run deploy", "git"],
    ["gh pr view 932 --json files", "review"],
    ["gh pr diff 12", "review"],
    ["aws s3 ls --profile example", "cloud"],
    ["AWS_PROFILE=example kubectl get pods -n prod", "cloud"],
    ["terraform plan", "cloud"],
    ["npx cdk synth", "cloud"],
    ["docker compose up -d", "cloud"],
    ["psql -c 'select 1'", "cloud"],
    ["sudo /usr/local/bin/kubectl logs x", "cloud"],
    ["ls -la", null],
    ["cat package.json | grep test", null],
    ["echo git is great", null],
    ["npm install", null],
    ["npm run build", null],
    ["", null],
  ];
  for (const [command, expected] of cases) assert.equal(commandActivity(command), expected, command);
});

test("tools, prompts and helper types are recognised", () => {
  assert.equal(actionActivity("Bash", { command: "npm test" }), "test");
  assert.equal(actionActivity("Bash", {}), null);
  assert.equal(actionActivity("ExitPlanMode", {}), "plan");
  assert.equal(actionActivity("Skill", { skill: "code-review" }), "review");
  assert.equal(actionActivity("Skill", { skill: "dataviz" }), null);
  assert.equal(actionActivity("Read", { file_path: "review.md" }), null);
  assert.equal(promptStartsReview("/code-review high 123"), true);
  assert.equal(promptStartsReview("  /security-review"), true);
  assert.equal(promptStartsReview("/engineering:code-review"), true);
  assert.equal(promptStartsReview("please review this"), false);
  assert.equal(promptStartsReview("/compact"), false);
  assert.equal(helperFocus("Plan"), "plan");
  assert.equal(helperFocus("code-reviewer"), "review");
  assert.equal(helperFocus("Explore"), null);
});

test("the hub records an action's kind of work and a session's focus", () => {
  const state = createState();
  const ev = (name: string, extra = {}) => ({ hook_event_name: name, session_id: "s1", cwd: "/p/demo", ...extra });
  const main = () => state.agents.get("s1")!;

  applyEvent(state, ev("UserPromptSubmit", { prompt: "fix it", permission_mode: "default" }), 1000);
  applyEvent(state, ev("PreToolUse", { tool_name: "Bash", tool_input: { command: "git push" }, tool_use_id: "t1", permission_mode: "default" }), 1001);
  assert.equal(main().currentAction?.activity, "git");
  assert.equal(main().focus, null);

  // Plan mode colours everything until it is left.
  applyEvent(state, ev("PreToolUse", { tool_name: "Read", tool_input: { file_path: "a.ts" }, tool_use_id: "t2", permission_mode: "plan" }), 1002);
  assert.equal(main().focus, "plan");
  applyEvent(state, ev("PostToolUse", { tool_name: "Read", tool_use_id: "t2", permission_mode: "default" }), 1003);
  assert.equal(main().focus, null);

  // A review command lasts for the turn, then ends with it.
  applyEvent(state, ev("UserPromptSubmit", { prompt: "/code-review", permission_mode: "default" }), 2000);
  assert.equal(main().focus, "review");
  applyEvent(state, ev("PreToolUse", { tool_name: "Read", tool_input: { file_path: "a.ts" }, tool_use_id: "t3", permission_mode: "default" }), 2001);
  assert.equal(main().focus, "review");
  applyEvent(state, ev("Stop", { permission_mode: "default" }), 2002);
  assert.equal(main().focus, null);

  applyEvent(state, ev("SubagentStart", { agent_id: "P", agent_type: "Plan" }), 3000);
  assert.equal(state.agents.get("s1:P")!.focus, "plan");
});
