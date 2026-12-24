import { createServer } from "node:net";

/** The ports above 1023 that `fetch` never connects to (Fetch standard, "port blocking"). */
export const BLOCKED_PORTS: ReadonlySet<number> = new Set([
  1719, 1720, 1723, 2049, 3659, 4045, 4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668, 6669, 6679, 6697,
  10080,
]);

/** A port of the loopback address that is free right now and that `fetch` can reach, asked from the OS. */
export async function freePort(): Promise<number> {
  for (;;) {
    const port = await anyFreePort();
    // Windows may give ports from 1024 on: a core there would never look healthy.
    if (!BLOCKED_PORTS.has(port)) return port;
  }
}

async function anyFreePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  if (address === null || typeof address === "string") throw new Error("no port");
  return address.port;
}
