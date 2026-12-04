// Turns what a hook reports into the Chronicle's facts. This is the one place
// where the raw tool name is still known, so it is where work is sorted by
// the building it is done at.

import { actionActivity } from "../shared/activity.ts";
import { launched } from "../shared/background.ts";
import { placeOf } from "../shared/places.ts";
import type { Fact } from "../shared/stats.ts";
import type { HookEvent } from "./state.ts";

/** What Claude Code sends as a prompt by itself: a background task's report, a reminder, another agent's message. */
const NOT_TYPED = /^\s*<(task-notification|system-reminder|agent-message)\b/;

/**
 * The facts one hook event amounts to. `project` is the folder the session
 * works in. Helpers' tool calls and failures count for their session.
 */
export function factsOf(event: HookEvent, project: string, now: number): Fact[] {
  const from = { sessionId: event.session_id, project };
  const helper = !!event.agent_id;
  switch (event.hook_event_name) {
    case "SessionStart":
      // A compaction or a cleared conversation is the same visit going on.
      if (event.source !== "startup" && event.source !== "resume") return [];
      return [{ kind: "session-start", ...from, fresh: event.source === "startup" }];
    case "SessionEnd":
      return [{ kind: "session-end", sessionId: event.session_id }];
    case "UserPromptSubmit":
      if (helper || typeof event.prompt !== "string" || !event.prompt.trim()) return [];
      return [{ kind: "prompt", ...from, typed: !NOT_TYPED.test(event.prompt) }];
    case "PreToolUse": {
      const tool = event.tool_name ?? "";
      if (!tool) return [];
      const activity = actionActivity(tool, event.tool_input);
      return [{ kind: "tool", ...from, place: placeOf(tool, activity), test: activity === "test" }];
    }
    case "PostToolUse":
      return launched(event.tool_name ?? "", event.tool_input, event.tool_response, now) ? [{ kind: "background", ...from }] : [];
    case "PostToolUseFailure":
      return [{ kind: "failure", ...from }];
    case "SubagentStop":
      return helper ? [{ kind: "helper", ...from }] : [];
    case "Stop":
      return helper ? [] : [{ kind: "turn", ...from }];
    default:
      return [];
  }
}
