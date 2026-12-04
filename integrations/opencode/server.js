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

// What a tool returned, its live metadata and the provider's raw output stay in OpenCode.
const DROPPED = new Set(["content", "metadata", "native", "instructions", "instructionEntries", "permissions", "snapshot", "files", "save", "source"]);
const MAX_QUEUE = 500;

/** The event with only what the village reads. */
export function slim(event) {
  const data = {};
  for (const [key, value] of Object.entries(event.data ?? {})) if (!DROPPED.has(key)) data[key] = value;
  if (data.item && typeof data.item === "object") {
    // A queued message: only a user's text, never its files.
    data.item = data.item.type === "user" ? { type: "user", payload: { text: data.item.payload?.text } } : { type: data.item.type };
  }
  if (data.form && typeof data.form === "object") data.form = { id: data.form.id, sessionID: data.form.sessionID, title: data.form.title };
  return { type: event.type, data, ...(event.location?.directory ? { location: { directory: event.location.directory } } : {}) };
}

export default {
  id: "agentville",
  setup(ctx) {
    const options = ctx.options ?? {};
    const environment = typeof options.environment === "string" && /^[a-z0-9-]+$/.test(options.environment) ? options.environment : "opencode";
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
