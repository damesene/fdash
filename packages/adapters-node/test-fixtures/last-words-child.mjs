// Probe fixture: tells its pid, waits for a message, then sends messages at once and says in a
// file that they are in the link, so the test can end it before anyone has read them.
import { writeFileSync } from "node:fs";

// Safety net: it always exits after 15 s, so a failing test never leaves it behind.
setTimeout(() => process.exit(3), 15_000);

process.on("message", ({ marker, words }) => {
  for (let index = 1; index < words; index += 1) process.send({ type: "word", index });
  process.send({ type: "word", index: words }, () => writeFileSync(marker, "sent"));
});
process.on("disconnect", () => process.exit(0));
process.send({ type: "ready", pid: process.pid });
