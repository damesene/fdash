// Worker fixture: announces itself like a job worker (protocol version from FDASH_PROTOCOL_VERSION).
// Once it gets its job it logs a line, sends progress and its result, says in the file MARKER that
// everything is in the link, and exits. Always exits after 15 s as a safety net.
import { writeFileSync } from "node:fs";

setTimeout(() => process.exit(3), 15_000).unref();

// biome-ignore lint/style/noProcessEnv: the test passes its settings; the fixture imports no package.
const { FDASH_PROTOCOL_VERSION, MARKER } = process.env;
process.on("message", (message) => {
  if (message.type !== "start") return;
  process.send({ type: "log", level: "info", message: "Started" });
  for (let index = 1; index <= 50; index += 1) {
    process.send({ type: "progress", progress: { phase: "working", bytesDone: index, itemsDone: index } });
  }
  process.send({ type: "result", status: "succeeded" }, () => {
    writeFileSync(MARKER, "sent");
    process.exit(0);
  });
});
process.send({ type: "ready", protocolVersion: Number(FDASH_PROTOCOL_VERSION) });
