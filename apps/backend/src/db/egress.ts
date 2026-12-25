import net from "node:net";

// Counts what the database sends us. Supabase's free plan stops at 5 GB of
// downloads a month and has no alert, so each request and job logs its share
// and `jobs/dbEgress.ts` adds them up.

/** Every open database socket, with the bytes already reported for it. */
const sockets = new Map<net.Socket, number>();

/**
 * The socket postgres-js would have opened itself, but one we can count. It is
 * returned while still connecting: Node holds writes until then, and
 * `connect_timeout` keeps covering the connect. `host` and `port` are set
 * because postgres-js reads them for TLS (SNI) and error messages.
 */
export function openCountedSocket(options: { host: string[]; port: number[] }): net.Socket {
  const host = options.host[0] ?? "localhost";
  const port = options.port[0] ?? 5432;
  const socket = Object.assign(net.connect({ host, port }), { host, port });
  sockets.set(socket, 0);
  return socket;
}

/**
 * Network bytes received from the database since the last call, TLS included.
 * Lambda runs one request or job at a time per container, so this is the
 * caller's own usage. A local server handling several at once only gets the
 * total right.
 */
export function takeDbBytes(): number {
  let bytes = 0;
  for (const [socket, reported] of sockets) {
    bytes += socket.bytesRead - reported;
    if (socket.destroyed) sockets.delete(socket);
    else sockets.set(socket, socket.bytesRead);
  }
  return bytes;
}
