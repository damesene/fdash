// Worker fixture: announces itself like a job worker (protocol version from FDASH_PROTOCOL_VERSION)
// and, once it gets its job, allocates without bound, so a test can check how the pool handles a
// memory blow-up under a small heap limit. Always exits after 30 s as a safety net.
import { env } from "node:process";
import { connectToParent } from "../../../../../apps/plugin-host/src/link/parent-transport.ts";

setTimeout(() => process.exit(3), 30_000).unref();

const transport = connectToParent();
transport.onMessage((message) => {
  if (message.type !== "start") return;
  const hog = [];
  for (;;) hog.push(new Array(100_000).fill(hog.length));
});
// biome-ignore lint/style/noProcessEnv: the test passes the protocol version; the fixture imports no package.
const protocolVersion = Number(env.FDASH_PROTOCOL_VERSION);
transport.send({ type: "ready", protocolVersion });
