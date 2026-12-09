// A phone that sleeps or leaves the wifi never closes its connection, so the hub would count it as a viewer
// for ever. Each beat pings every viewer and drops the ones that did not answer the last ping.

export interface Pingable {
  ping(): void;
  terminate(): void;
}

/** One beat. `waiting` holds the sockets pinged and not yet answered; a socket still in it has missed a pong. */
export function beat(sockets: Iterable<Pingable>, waiting: Set<Pingable>): void {
  for (const socket of sockets) {
    if (waiting.has(socket)) {
      waiting.delete(socket);
      socket.terminate();
      continue;
    }
    waiting.add(socket);
    try {
      socket.ping();
    } catch {
      socket.terminate();
    }
  }
}
