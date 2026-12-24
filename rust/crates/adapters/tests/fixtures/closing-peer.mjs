// Transport fixture: a child that, when asked, sends its last message, closes its transport and
// then ends on its own, without process.exit, like a worker after its result. Exits with 3 after
// 15 s as a safety net, so a hang shows as that exit code.
import { connectToParent } from "../../../../../apps/plugin-host/src/link/parent-transport.ts";

setTimeout(() => process.exit(3), 15_000).unref();

const transport = connectToParent();
transport.onMessage((message) => {
  if (message.type !== "finish") return;
  transport.send({ type: "last" });
  transport.close();
});
transport.send({ type: "ready" });
