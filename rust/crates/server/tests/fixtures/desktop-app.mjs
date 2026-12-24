// Starts, restarts, kills and ends the executable given as argument as the core of the desktop app, in a prepared
// folder. Prints what the page saw as JSON (../desktop.rs).
import { join } from "node:path";
import { DesktopLog } from "../../../../../apps/desktop/dist/main/logging/desktop-log.js";
import { API_VERSION } from "../../../../../packages/contracts/dist/index.js";
import { Page, startApp } from "./app-without-electron.mjs";

const [executable, folder] = process.argv.slice(2);
setTimeout(() => process.exit(3), 60_000).unref();

const entries = [];
const log = new DesktopLog({ sink: { write: (line) => entries.push(JSON.parse(line)) } });
const problems = [];
const onProblem = (problem) => problems.push(problem);
const app = { executable, folder, log, onFailed: onProblem, onProblem };
const seen = {};
const { core, running } = startApp(app);
const page = new Page();
const first = page.renewed();
core.connectWindow(page);
// Asked before the core is ready, as a page does.
const index = await core.fetch(new Request("fdash://app/"));
seen.page = [index.status, await index.text()];
await first;
seen.names = [await page.names()];
page.say({ type: "events.open", id: "e" });
const hello = JSON.stringify({ type: "hello", apiVersion: API_VERSION });
const welcome = await page.ask({ type: "events.send", id: "e", text: hello });
seen.event = JSON.parse(welcome.text).type;

let renewed = page.renewed();
seen.restart = (await page.call("requestRestart", { body: { mode: "now" } })).ok;
await renewed;
seen.names.push(await page.names());

renewed = page.renewed();
running.core.kill();
await renewed;
seen.names.push(await page.names());

await core.stop();
while (page.closedChannels < 3) await new Promise((resolve) => setImmediate(resolve));
seen.closedChannels = page.closedChannels;
seen.afterStop = (await core.fetch(new Request("fdash://app/"))).status;
seen.problems = problems;

const failure = await new Promise((resolve) =>
  startApp({ ...app, executable: join(folder, "missing"), onFailed: resolve }),
);
seen.missing = failure.includes("cannot be started");
// The pid and the times change, and the core's own lines are its business.
seen.log = entries.filter(({ name }) => name === "fdash-desktop").map(({ msg }) => msg);
process.stdout.write(JSON.stringify(seen));
process.exit(0);
