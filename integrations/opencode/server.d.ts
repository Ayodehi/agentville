// Types for server.js, so the hub's tests can load it.

export interface SlimEvent {
  type: string;
  data: Record<string, unknown>;
  location?: { directory: string };
}

export function slim(event: { type: string; data?: Record<string, unknown>; location?: { directory?: string } }): SlimEvent;

declare const plugin: {
  id: string;
  setup(ctx: {
    options?: Record<string, unknown>;
    event: { subscribe(options?: { types?: readonly string[]; signal?: AbortSignal }): AsyncIterable<unknown> };
  }): () => void;
};
export default plugin;
