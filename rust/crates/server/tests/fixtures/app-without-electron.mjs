// What the fixtures of ../desktop.rs share: the desktop app without Electron.
import { homedir } from "node:os";
import { join } from "node:path";
import { env } from "node:process";
import { MessageChannel } from "node:worker_threads";
import { CoreProcess } from "../../../../../apps/desktop/dist/main/core/core-process.js";
import { nativeCoreLauncher } from "../../../../../apps/desktop/dist/main/core/native-core.js";

/** A page: it always talks over its newest channel, and `renewed` waits for the next one. */
export class Page {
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
  #lastCall = 0;
  async call(route, request) {
    this.#lastCall += 1;
    return (await this.ask({ type: "call", id: this.#lastCall, route, request })).outcome;
  }
  async names() {
    const outcome = await this.call("listDirectory", { query: { path: "/media" } });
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

/**
 * The main process of the desktop app without Electron: its `CoreProcess` with `executable`, in the prepared
 * `folder`. `running.core` is the run of the core that is going on.
 */
export function startApp({ executable, folder, log, onFailed, onProblem }) {
  const launch = nativeCoreLauncher({
    executable,
    homeDir: homedir(),
    node: { executable: process.execPath },
    env: { ...env, FDASH_LOG_LEVEL: "error" },
    onProblem,
  });
  const running = {};
  const core = new CoreProcess({
    launch: (...given) => (running.core = launch(...given)),
    start: { appDir: join(folder, "app"), stateDir: join(folder, "state"), version: "9.9.9" },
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
