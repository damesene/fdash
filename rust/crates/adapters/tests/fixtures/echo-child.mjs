// Probe fixture: echoes messages and exits when the link to its parent ends.
// Safety net: it always exits after 15 s, so a failing test never leaves it behind.
import { listen, send } from "./parent-link.mjs";

setTimeout(() => process.exit(3), 15_000).unref();

listen(
  (message) => {
    if (message && message.type === "spawnGrandchild") {
      import("node:child_process").then(({ spawn }) => {
        // Same process group as this child. It ends by itself only after any test has given up, so a test
        // that sees it end knows that something ended it.
        const grandchild = spawn(process.execPath, ["-e", "setTimeout(() => {}, 120_000)"], {
          stdio: "ignore",
        });
        send({ type: "grandchild", pid: grandchild.pid });
      });
      return;
    }
    if (message && message.type === "env") {
      // biome-ignore lint/style/noProcessEnv: the probe reports which variables the child received.
      send({ type: "env", keys: Object.keys(process.env) });
      return;
    }
    send({ type: "echo", message });
  },
  () => process.exit(0),
);
send({ type: "ready", pid: process.pid });
