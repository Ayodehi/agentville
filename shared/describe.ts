// Turns a tool call into a short human-readable line, e.g. "Reading hub/index.ts".
// Used by the live feed now and by speech bubbles later.

type Input = Record<string, unknown>;

const MAX = 90;

function clip(text: string, max = MAX): string {
  const oneLine = text.replace(/\s+/g, " ").trim();
  // UTF-16 length is never below the code point count, so a short string needs no counting.
  if (oneLine.length <= max) return oneLine;
  const points: string[] = [];
  for (const point of oneLine) if (points.push(point) > max) break;
  return points.length > max ? `${points.slice(0, max - 1).join("")}…` : oneLine;
}

function str(input: Input, key: string): string | undefined {
  const value = input[key];
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

/** Path relative to the working directory when inside it, otherwise the last two segments. */
function shortPath(path: string | undefined, cwd: string | undefined): string {
  if (!path) return "a file";
  if (cwd && path.startsWith(`${cwd}/`)) return path.slice(cwd.length + 1);
  return path.split("/").filter(Boolean).slice(-2).join("/");
}

function host(url: string | undefined): string {
  if (!url) return "a page";
  try {
    return new URL(url).host;
  } catch {
    return clip(url, 40);
  }
}

/** Tools whose call starts other agents. */
export function isSpawnTool(toolName: string): boolean {
  return toolName === "Agent" || toolName === "Task" || toolName === "Workflow";
}

export function describeTool(toolName: string, toolInput: unknown, cwd?: string): string {
  const input: Input =
    toolInput && typeof toolInput === "object" ? (toolInput as Input) : {};

  switch (toolName) {
    case "Read":
      return `Reading ${shortPath(str(input, "file_path"), cwd)}`;
    case "Edit":
    case "NotebookEdit":
      return `Editing ${shortPath(str(input, "file_path") ?? str(input, "notebook_path"), cwd)}`;
    case "Write":
      return `Writing ${shortPath(str(input, "file_path"), cwd)}`;
    case "Bash": {
      const description = str(input, "description");
      if (description) return clip(description);
      return clip(`Running: ${str(input, "command") ?? "a command"}`);
    }
    case "Grep":
      return clip(`Searching for "${str(input, "pattern") ?? "?"}"`);
    case "Glob":
      return clip(`Finding files: ${str(input, "pattern") ?? "?"}`);
    case "WebSearch":
      return clip(`Searching the web: ${str(input, "query") ?? "?"}`);
    case "WebFetch":
      return `Fetching ${host(str(input, "url"))}`;
    case "Agent":
    case "Task": {
      const type = str(input, "subagent_type") ?? "agent";
      const description = str(input, "description");
      return clip(description ? `Summoning ${type}: ${description}` : `Summoning ${type}`);
    }
    case "Workflow":
      return clip(`Running workflow${str(input, "name") ? `: ${str(input, "name")}` : ""}`);
    case "Skill":
      return clip(`Using skill: ${str(input, "skill") ?? "?"}`);
    case "SendMessage":
      return clip(`Messaging ${str(input, "to") ?? "another agent"}`);
    case "AskUserQuestion":
      return "Asking the user a question";
    case "ToolSearch":
      return "Looking up tools";
    case "SubagentHandback":
      return "Reporting back";
    case "ExitPlanMode":
      return "Presenting a plan";
  }

  // MCP tools are named mcp__<server>__<tool>.
  const mcp = /^mcp__(.+?)__(.+)$/.exec(toolName);
  if (mcp) return clip(`Using ${mcp[1]}: ${mcp[2]!.replace(/_/g, " ")}`);

  return `Using ${toolName}`;
}

export { clip };
