import { createServer } from "node:http";
import { JobSchema } from "@fdash-app/contracts";
import { expect } from "vitest";
import type { TestedCore } from "./core.ts";
import { listenLocally } from "./listen-locally.ts";
import { reportOf } from "./plugins.ts";
import { change, jobIn, succeeded } from "./requests.ts";

/** A server that answers a request with its body; `host` goes into the network permission of a plugin. */
export async function startEcho(): Promise<{ readonly host: string; readonly close: () => void }> {
  const echo = createServer((request, response) => void request.pipe(response));
  return { host: `127.0.0.1:${await listenLocally(echo)}`, close: () => void echo.close() };
}

/** A path in `media` as a page of the SDK gives it to a task. */
const at = (...names: string[]) => ({
  rootId: "media",
  mounts: [],
  segments: names.map((val) => ({ tag: "text", val })),
});

/** Starts a task of the plugin as its page does and answers the rows of its report. It uses `frame.tasks`. */
export async function rowsOfTask(
  core: TestedCore,
  plugin: string,
  task: string,
  input: object,
  headers: Readonly<Record<string, string>> = {},
) {
  const key = { "idempotency-key": `${plugin}-${task}`, ...headers };
  const started = await change(core, "POST", `/plugins/${plugin}/tasks/${task}`, { input }, key);
  expect(started.status).toBe(200);
  const { id } = JobSchema.parse(await started.json());
  succeeded(await jobIn(core, id, "succeeded", "failed"));
  return (await reportOf(core, id)).rows;
}

export const inputOf = (...names: string[]) => ({ selection: names.map((name) => at(name)) });

/** What the task `functions` of the WebAssembly test plugin hears, with `a.txt` ("hello") alone in `media`. */
export const EVERY_FUNCTION: Readonly<Record<string, string>> = {
  "log.write": "told",
  "job.progress": "told",
  "kv.set": "done",
  "kv.get": "[1]",
  "kv.list": "functions/a",
  "kv.delete": "done",
  "settings.get": "{}",
  "files.stat": "Some(5)",
  "files.listDir": "1",
  "files.read": "a stream",
  "bytes.read": "el",
  "bytes.cancel": "told",
  "bytes.open": "a stream",
  "bytes.write": "done",
  "bytes.finish": "done",
  "bytes.abort": "told",
  "http.fetch": "200 echo",
  // A task has no output folder and no mount; `builtin-archive-zip` uses them with success.
  "outputs.mkdir": "unsupported",
  "outputs.begin": "unsupported",
  "source.read": "notFound",
  // A task has no opened screen, so it is as if it were closed; a screen of the same plugin uses them with success (`plugin-screens`).
  "screen.next": "cancelled",
  "screen.update": "told",
};

/** Lets the WebAssembly test plugin call every function it knows and answers what each said. */
export async function answersOfEveryFunction(
  core: TestedCore,
  plugin: string,
  echoHost: string,
  headers?: Readonly<Record<string, string>>,
) {
  const input = { selection: [at(), at("a.txt")], url: `http://${echoHost}/` };
  const rows = await rowsOfTask(core, plugin, "functions", input, headers);
  return Object.fromEntries(rows.map((row) => [String(row.function), row.answer]));
}
