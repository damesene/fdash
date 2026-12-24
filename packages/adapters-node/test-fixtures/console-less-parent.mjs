// Fixture (Windows): a stand-in for a server without a console, such as a service or a scheduled task.
// Starts console-probe.mjs with the real ForkProcessLauncher and prints what it reports.
import { fileURLToPath } from "node:url";
import { ForkProcessLauncher } from "../src/process/fork-process-launcher.ts";

const child = new ForkProcessLauncher().spawn({
  entry: fileURLToPath(
    new URL("../../../rust/crates/adapters/tests/fixtures/console-probe.mjs", import.meta.url),
  ),
  runtimeArgs: ["--disable-warning=ExperimentalWarning"],
});
child.onMessage((report) => process.stdout.write(JSON.stringify(report)));
child.onExit((code) => process.exit(code ?? 1));
