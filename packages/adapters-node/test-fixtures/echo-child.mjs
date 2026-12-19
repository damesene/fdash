// Probe fixture: echoes IPC messages and exits when the parent's channel disconnects.
// Safety net: it always exits after 15 s, so a failing test never leaves it behind.
setTimeout(() => process.exit(3), 15_000).unref();

process.on("message", (message) => {
  if (message && message.type === "spawnGrandchild") {
    import("node:child_process").then(({ spawn }) => {
      // Same process group as this child; it also ends by itself after 15 s.
      const grandchild = spawn(process.execPath, ["-e", "setTimeout(() => {}, 15000)"], { stdio: "ignore" });
      process.send({ type: "grandchild", pid: grandchild.pid });
    });
    return;
  }
  process.send({ type: "echo", message });
});
process.on("disconnect", () => process.exit(0));
process.send({ type: "ready", pid: process.pid });
