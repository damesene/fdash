// Worker fixture: once it gets its job, it says far more log lines than any disk stores in that time, then the
// result, and ends. With FDASH_PROTOCOL_VERSION like the other worker fixtures.
import { env } from "node:process";
import { connectToParent } from "../../../../../apps/plugin-host/src/link/parent-transport.ts";

const LINES = 400_000;

setTimeout(() => process.exit(3), 120_000).unref();

const transport = connectToParent();
transport.onMessage((message) => {
  if (message.type !== "start") return;
  for (let line = 1; line <= LINES; line += 1) {
    transport.send({ type: "log", level: "info", message: `line ${line}` });
  }
  transport.send({ type: "result", status: "succeeded" });
  transport.close();
});
// biome-ignore lint/style/noProcessEnv: the test passes the protocol version; the fixture imports no package.
const protocolVersion = Number(env.FDASH_PROTOCOL_VERSION);
transport.send({ type: "ready", protocolVersion });
