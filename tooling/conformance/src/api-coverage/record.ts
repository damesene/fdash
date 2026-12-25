import { appendFileSync } from "node:fs";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { eventPart, pluginPart, routeOf, routePart } from "./api-parts.ts";

/** Names the folder in which a complete run notes what its cases used. */
const RECORD_VARIABLE = "FDASH_CONFORMANCE_RECORD";

const folder = process.env[RECORD_VARIABLE];
const noted = new Set<string>();

/** Notes that a case used a part of the API and got what it asked for. Does nothing in a run of chosen cases. */
export function used(part: string): void {
  if (folder === undefined || noted.has(part)) return;
  noted.add(part);
  // At once, as a process of the tests may end at any time. Each has a file of its own.
  appendFileSync(join(folder, String(process.pid)), `${part}\n`);
}

/** Notes the route of a request that was answered well; a refusal says nothing about what the route does. */
export function answered(method: string, target: string, status: number): void {
  const route = status >= 200 && status < 300 ? routeOf(method, target) : undefined;
  if (route !== undefined) used(routePart(route));
}

/** Notes an event that a case waited for. */
export const awaited = (type: string) => used(eventPart(type));

/** What the plugins of the suite say on the standard error output of the core (`harness/recorded-plugin.js`). */
const LINE = /^fdash-conformance (import|export) (\S+)$/;

/** Reads that output, which comes in pieces, and notes the functions the plugins and the core called. */
export function pluginCalls(): (text: string) => void {
  let rest = "";
  return (text) => {
    const lines = (rest + text).split(/\r?\n/);
    rest = lines.pop() ?? "";
    for (const line of lines) {
      const [, role, method] = LINE.exec(line) ?? [];
      if (role !== undefined && method !== undefined) used(pluginPart(role, method));
    }
  };
}

/** Runs a complete suite with a folder for its notes and answers them with its exit code. */
export async function recording(
  parent: string,
  run: (env: Readonly<Record<string, string>>) => number,
): Promise<{ readonly code: number; readonly used: ReadonlySet<string> }> {
  const notes = await mkdtemp(join(parent, "conformance-record-"));
  try {
    const code = run({ [RECORD_VARIABLE]: notes });
    const files = await readdir(notes);
    const texts = await Promise.all(files.map((file) => readFile(join(notes, file), "utf8")));
    return { code, used: new Set(texts.flatMap((text) => text.split("\n")).filter((part) => part !== "")) };
  } finally {
    await rm(notes, { recursive: true, force: true });
  }
}
