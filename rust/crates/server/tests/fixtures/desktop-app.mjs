// The main process of the desktop app without Electron: its `CoreProcess` with the executable given as argument,
// in a prepared folder. Prints what the page saw as JSON (../desktop.rs).
import { homedir } from "node:os";
import { join } from "node:path";
import { env } from "node:process";
import { MessageChannel } from "node:worker_threads";
import { CoreProcess } from "../../../../../apps/desktop/dist/main/core/core-process.js";
import { nativeCoreLauncher } from "../../../../../apps/desktop/dist/main/core/native-core.js";
import { DesktopLog } from "../../../../../apps/desktop/dist/main/logging/desktop-log.js";
import { API_VERSION } from "../../../../../packages/contracts/dist/index.js";

const [executable, folder] = process.argv.slice(2);
setTimeout(() => process.exit(3), 60_000).unref();

const entries = [];
const log = new DesktopLog({ sink: { write: (line) => entries.push(JSON.parse(line)) } });
const start = { appDir: join(folder, "app"), stateDir: join(folder, "state"), version: "9.9.9" };
const problems = [];

/** A page: it always talks over its newest channel, and `renewed` waits for the next one. */
class Page {
  #port;
  #arrived = Promise.withResolvers();
  closedChannels = 0;
  isDestroyed = () => false;
  once = () => undefined;
  receive(port) {
    this.#port = port;
    port.once("close", () => (this.closedChannels += 1));
    this.#arrived.resolve();
    this.#arrived = Promise.withResolvers();
  }
  renewed() {
    return this.#arrived.promise;
  }
  say(message) {
    this.#port.postMessage(JSON.stringify(message));
  }
  /** The first text about the call or connection `message.id` after `message`. */
  ask(message) {
    const port = this.#port;
    const answer = new Promise((resolve) => {
      port.on("message", function listener(text) {
        const said = JSON.parse(text);
        if (said.id !== message.id) return;
        port.off("message", listener);
        resolve(said);
      });
    });
    this.say(message);
    return answer;
  }
  async names() {
    const request = { query: { path: "/media" } };
    const { outcome } = await this.ask({ type: "call", id: 1, route: "listDirectory", request });
    return outcome.value.entries.map((entry) => entry.displayName);
  }
}

/** Electron's shape of a port. */
const likeElectron = (port) => ({
  postMessage: (message) => port.postMessage(message),
  on: (event, listener) => port.on(event, event === "message" ? (data) => listener({ data }) : listener),
  start: () => port.start(),
  close: () => port.close(),
});

function app(file, onFailed) {
  const launch = nativeCoreLauncher({
    executable: file,
    homeDir: homedir(),
    node: process.execPath,
    env: { ...env, FDASH_LOG_LEVEL: "error" },
    onProblem: (problem) => problems.push(problem),
  });
  const running = {};
  const core = new CoreProcess({
    launch: (...given) => (running.core = launch(...given)),
    start,
    openChannel: (page) => {
      const { port1, port2 } = new MessageChannel();
      page.receive(port2);
      return likeElectron(port1);
    },
    log,
    echo: false,
    onFailed,
  });
  core.start();
  return { core, running };
}

const seen = {};
const { core, running } = app(executable, (message) => problems.push(message));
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
const restart = { type: "call", id: 2, route: "requestRestart", request: { body: { mode: "now" } } };
seen.restart = (await page.ask(restart)).outcome.ok;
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

const failure = await new Promise((resolve) => app(join(folder, "missing"), resolve));
seen.missing = failure.includes("cannot be started");
// The pid and the times change, and the core's own lines are its business.
seen.log = entries.filter(({ name }) => name === "fdash-desktop").map(({ msg }) => msg);
process.stdout.write(JSON.stringify(seen));
process.exit(0);
