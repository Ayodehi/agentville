// What kind of work an action is, beyond which tool it uses: running tests,
// shipping with git, digging in the cloud, reviewing, planning. The village
// sends agents to a different building for each. To teach it a new command,
// add the command's first word (or a pattern) to the lists below.

export type Activity = "plan" | "review" | "test" | "git" | "cloud";

/** Programs that mean a kind of work whatever their arguments. */
const PROGRAMS: Record<string, Activity> = {
  // tests, linters, type checks
  pytest: "test", jest: "test", vitest: "test", mocha: "test", rspec: "test", phpunit: "test", playwright: "test", cypress: "test",
  tsc: "test", eslint: "test", ruff: "test", mypy: "test", flake8: "test", pylint: "test", prettier: "test", biome: "test", tox: "test",
  // version control
  git: "git",
  // cloud, infrastructure and data
  aws: "cloud", kubectl: "cloud", k9s: "cloud", helm: "cloud", terraform: "cloud", tofu: "cloud", cdk: "cloud", sam: "cloud",
  docker: "cloud", "docker-compose": "cloud", podman: "cloud", gcloud: "cloud", az: "cloud", pulumi: "cloud", eksctl: "cloud",
  psql: "cloud", mysql: "cloud", sqlite3: "cloud", "redis-cli": "cloud", mongosh: "cloud",
};

/** Patterns tried, in order, against one command (after any `cd`, variables and wrappers are removed). */
const PATTERNS: Array<[RegExp, Activity]> = [
  [/^gh\s+pr\s+(view|diff|review|checks|comment|list|status)\b/, "review"],
  [/^gh\s+(pr|release|workflow|run)\b/, "git"],
  [/^(npm|pnpm|yarn|bun)\s+(run\s+)?(-\S+\s+)*(test|tests|lint|typecheck|type-check|check|tsc|e2e|coverage)\b/, "test"],
  [/^(npm|pnpm|yarn|bun)\s+(run\s+)?(-\S+\s+)*(deploy|release|publish)\b/, "git"],
  [/^(python3?|uv\s+run|poetry\s+run)\s+(-m\s+)?(pytest|unittest|mypy|ruff|tox)\b/, "test"],
  [/^(go|cargo|dotnet|swift|mix|deno|bun)\s+(test|vet|clippy|check)\b/, "test"],
  [/^(make|just|task)\s+(test|tests|lint|check|typecheck)\b/, "test"],
  [/^(\.\/)?(gradlew|mvnw?|gradle)\s+.*\b(test|check|verify)\b/, "test"],
  [/^(npx|pnpm\s+dlx|bunx)\s+(-\S+\s+)*(tsc|eslint|jest|vitest|playwright|prettier|biome)\b/, "test"],
  [/^(npx|pnpm\s+dlx|bunx)\s+(-\S+\s+)*(cdk|sst|serverless|wrangler)\b/, "cloud"],
];

/** Words in front of the real command that say nothing about what it is. */
const WRAPPERS = /^(sudo|time|command|exec|nohup|env)\s+/;

function oneCommand(segment: string): Activity | null {
  let text = segment.trim();
  // Drop leading VAR=value assignments and wrappers.
  for (let before = ""; before !== text; ) {
    before = text;
    text = text.replace(/^[A-Za-z_][A-Za-z0-9_]*=("[^"]*"|'[^']*'|\S*)\s+/, "").replace(WRAPPERS, "");
  }
  if (!text || /^cd(\s|$)/.test(text)) return null;
  for (const [pattern, activity] of PATTERNS) if (pattern.test(text)) return activity;
  const program = text.split(/\s+/)[0]!.split("/").pop()!;
  return PROGRAMS[program] ?? null;
}

/** The kind of work a shell command line is, judged by its first telling command. */
export function commandActivity(command: string): Activity | null {
  for (const segment of command.split(/&&|\|\||[;|\n]/)) {
    const activity = oneCommand(segment);
    if (activity) return activity;
  }
  return null;
}

const isReview = (text: unknown): boolean => typeof text === "string" && /review/i.test(text);

/** The kind of work a tool call is, or null when the tool alone says enough. */
export function actionActivity(tool: string, input: unknown): Activity | null {
  const args = (input ?? {}) as Record<string, unknown>;
  if (tool === "Bash" && typeof args.command === "string") return commandActivity(args.command);
  if (tool === "EnterPlanMode" || tool === "ExitPlanMode") return "plan";
  if (tool === "Skill" && isReview(args.skill)) return "review";
  if (tool === "ReportFindings") return "review";
  return null;
}

/** A prompt that starts a review: /code-review, /security-review, /review and the like. */
export function promptStartsReview(prompt: string): boolean {
  return /^\s*\/[\w:-]*review\b/i.test(prompt);
}

/** The kind of work a helper does all the time, from its agent type. */
export function helperFocus(agentType: string): Activity | null {
  if (agentType === "Plan") return "plan";
  if (isReview(agentType)) return "review";
  return null;
}
