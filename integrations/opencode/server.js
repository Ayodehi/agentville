// Agentville's OpenCode plugin: sends what OpenCode's sessions are doing to
// the village. Watch-only: it reads OpenCode's events and changes nothing.
//
// Add this folder to OpenCode's "plugins" list (an absolute path), with the id
// of the agentville.local.json environment that has "engine": "opencode":
//
//   "plugins": [{ "package": "/path/to/agentville/integrations/opencode",
//                "options": { "environment": "opencode" } }]
//
// Options: "environment" (default "opencode"), "port" (default
// $AGENTVILLE_PORT or 4747). The hub only takes events on 127.0.0.1. If it is
// not running, events are dropped: OpenCode is never held up by the village.
//
// Plain JavaScript with no imports, so it loads as it is.

// Kept in step with OPENCODE_EVENT_TYPES in hub/engines/opencode.ts.
const TYPES = [
  "session.created",
  "session.deleted",
  "session.archived",
  "session.model.selected",
  "session.inbox.enqueued",
  "session.execution.started",
  "session.execution.succeeded",
  "session.execution.failed",
  "session.execution.interrupted",
  "session.status",
  "session.step.started",
  "session.step.ended",
  "session.text.ended",
  "session.tool.input.started",
  "session.tool.called",
  "session.tool.success",
  "session.tool.failed",
  "permission.asked",
  "permission.replied",
  "form.created",
  "form.replied",
  "form.cancelled",
];

const MAX_QUEUE = 500;

const text = (value, max = 300) => (typeof value === "string" ? value.slice(0, max) : undefined);
const number = (value) => (typeof value === "number" && Number.isFinite(value) ? value : undefined);
const record = (value) => (value && typeof value === "object" && !Array.isArray(value) ? value : {});
const pick = (source, fields) => {
  const out = {};
  for (const [key, read] of Object.entries(fields)) {
    const value = read(source[key]);
    if (value !== undefined) out[key] = value;
  }
  return out;
};
const model = (value) => (record(value).id === undefined ? undefined : { id: text(record(value).id, 128) });
const names = (value) => (Array.isArray(value) ? value.filter((item) => typeof item === "string").slice(0, 3).map((item) => item.slice(0, 300)) : undefined);
// A patch body is only ever read for the first file it touches.
const patchHeader = (value) => (typeof value === "string" ? /^\*\*\* (?:Update|Add|Delete) File: .+$/m.exec(value)?.[0].slice(0, 300) : undefined);

// A tool call's input: what the village names the work by, never what is written.
// Contents, edit strings and a subagent's prompt are not in the list.
const input = (value) => {
  const source = record(value);
  return {
    ...pick(source, { command: text, description: (v) => text(v, 120), path: text, filePath: text, pattern: text, query: text, url: text }),
    ...(patchHeader(source.patchText) ?? patchHeader(source.patch) ? { patchText: patchHeader(source.patchText) ?? patchHeader(source.patch) } : {}),
  };
};

const session = { sessionID: text };
// What each event type keeps. A type not listed here keeps its session id and nothing else.
const KEEP = {
  "session.created": { ...session, parentID: text, title: (v) => text(v, 200), agent: text, model },
  "session.model.selected": { ...session, model },
  "session.step.started": { ...session, model },
  "session.status": { ...session, status: (v) => ({ type: text(record(v).type, 32) }) },
  "session.step.ended": {
    ...session,
    tokens: (v) => {
      const tokens = record(v);
      const cache = record(tokens.cache);
      return { input: number(tokens.input), output: number(tokens.output), reasoning: number(tokens.reasoning), cache: { read: number(cache.read), write: number(cache.write) } };
    },
  },
  "session.text.ended": { ...session, text: (v) => text(v, 2000) },
  "session.tool.input.started": { ...session, id: text, name: text },
  "session.tool.called": { ...session, id: text, name: text, input },
  "session.tool.success": { ...session, id: text },
  "session.tool.failed": { ...session, id: text, error: (v) => ({ message: text(record(v).message, 200) }) },
  "permission.asked": { ...session, id: text, action: text, resources: names, message: (v) => text(v, 200) },
  "permission.replied": { ...session, id: text, requestID: text },
  "form.replied": { ...session, id: text },
  "form.cancelled": { ...session, id: text },
  "session.inbox.enqueued": {
    ...session,
    // A queued message: only a user's text, never its files.
    item: (v) => {
      const item = record(v);
      return item.type === "user" ? { type: "user", delivery: text(item.delivery, 16), payload: { text: text(record(item.payload).text, 4000) } } : { type: text(item.type, 32) };
    },
  },
  "form.created": { form: (v) => pick(record(v), { id: text, sessionID: text, title: (t) => text(t, 200) }) },
};

/** The event with only what the village reads, chosen per event type. */
export function slim(event) {
  const type = typeof event.type === "string" ? event.type : "";
  const data = pick(record(event.data), KEEP[type] ?? session);
  return { type, data, ...(text(record(event.location).directory, 1000) ? { location: { directory: text(record(event.location).directory, 1000) } } : {}) };
}

export default {
  id: "agentville",
  setup(ctx) {
    const options = ctx.options ?? {};
    const wanted = options.environment ?? "opencode";
    if (typeof wanted !== "string" || !/^[a-z0-9-]+$/.test(wanted)) {
      // Sending to a different environment than the one named would be worse than sending nothing.
      console.warn(`agentville: options.environment must be lowercase letters, digits and dashes (got ${JSON.stringify(wanted)}); the plugin is off`);
      return () => {};
    }
    const environment = wanted;
    const port = Number(options.port ?? process.env.AGENTVILLE_PORT ?? 4747);
    const url = `http://127.0.0.1:${Number.isInteger(port) && port > 0 && port < 65536 ? port : 4747}/engines/${environment}`;
    const abort = new AbortController();
    let queue = [];
    let sending = false;

    async function flush() {
      if (sending || queue.length === 0) return;
      sending = true;
      const batch = queue;
      queue = [];
      try {
        await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(batch), signal: AbortSignal.timeout(2000) });
      } catch {
        // The village is not running: nothing to do.
      } finally {
        sending = false;
        if (queue.length > 0) setTimeout(flush, 0);
      }
    }

    (async () => {
      try {
        for await (const event of ctx.event.subscribe({ types: TYPES, signal: abort.signal })) {
          if (queue.length >= MAX_QUEUE) queue.shift();
          queue.push(slim(event));
          setTimeout(flush, 50);
        }
      } catch {
        // Unloaded, or OpenCode closed the stream.
      }
    })();

    return () => abort.abort();
  },
};
