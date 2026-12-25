import { createHash } from "node:crypto";
import type { PathSegment, PluginModule, VfsPath } from "@fdash-app/plugin-sdk/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { componentPlugin } from "./component-plugin.ts";
import { sequence } from "./damage.ts";
import { recordedAnswers, recordedInput } from "./recorded-answers.ts";
import { endProcesses } from "./server-process.ts";
import { caller, fakeHost, path, runtime, text } from "./support/fake-host.ts";

/**
 * Damaged and hostile archives: what the plugin shows, reads, unpacks and refuses is what its first form in JavaScript
 * did (`recorded-answers.ts`). The archives are recorded too, because their packed bytes depend on the zlib of Node:
 * folders and files of one name, names outside the archive, ZIP64 and other encodings (0, 1), names not every disk takes
 * (2), an unknown compression (3), and entries that claim 2^53 - 1 and 2^62 bytes (4, 5).
 */
const ROUNDS = 400;
const ARCHIVES: readonly Uint8Array[] = await Promise.all(
  [0, 1, 2, 3, 4, 5].map((at) => recordedInput(`archive-${at}.zip`)),
);

function damaged(round: number): Uint8Array {
  const next = sequence(round);
  const source = ARCHIVES[round % ARCHIVES.length] as Uint8Array;
  const bytes = source.slice(0, next(5) === 0 ? next(source.length) : source.length);
  // Mostly the structures near the end: the central directory and the end records.
  for (let left = next(4); left > 0 && bytes.length > 0; left--) {
    const at = next(3) === 0 ? next(bytes.length) : bytes.length - 1 - next(Math.min(500, bytes.length));
    bytes[at] = [0, 0xff, 1, 0x80, next(256)][next(5)] as number;
  }
  return bytes;
}

type Outcome = { readonly value: unknown } | { readonly code: unknown; readonly message: unknown };
async function outcome(run: () => unknown): Promise<Outcome> {
  try {
    return { value: await run() };
  } catch (error) {
    const { code, message } = error as { code?: unknown; message?: unknown };
    // Damaged data that is also too long has two faults, and the decompressors meet them in another order.
    const fault = /^The entry is corrupt \((invalid compressed data|size mismatch)\)$/;
    return { code, message: String(message).replace(fault, "The entry is corrupt (data or size)") };
  }
}

/** A host whose outputs may fail: every other test ends them well. */
function patientHost() {
  const fake = fakeHost();
  let written: Promise<unknown>[] = [];
  const begin = async (_call: number, target: VfsPath, stream: number) => {
    const name = target.segments.map((segment) => segment.val).join("/");
    const keep = (bytes: Uint8Array) => fake.tree.set(name, bytes);
    written.push(fake.written(stream).then(keep, () => undefined));
    return "write" as const;
  };
  const outputsDone = async () => {
    await Promise.all(written);
    written = [];
  };
  const host = { ...fake.host, outputs: { ...fake.host.outputs, begin } };
  return { ...fake, host, outputsDone };
}

/** Short enough for a readable difference. */
const digest = (bytes: Uint8Array | "dir") =>
  bytes === "dir" ? bytes : `${bytes.length} ${createHash("sha256").update(bytes).digest("hex")}`;

/** Everything a user can see of an archive. */
async function seen(
  fake: ReturnType<typeof patientHost>,
  exports: ReturnType<PluginModule["create"]>,
  zip: Uint8Array,
) {
  const { vfs, operations } = exports;
  if (vfs === undefined || operations === undefined) throw new Error("the plugin is not whole");
  fake.mount(1, zip);
  fake.tree.clear();
  fake.tree.set("text:a.zip", zip);
  const call = { id: 1, caller };
  const result: Record<string, unknown> = {};
  result.open = await outcome(async () => {
    await vfs.open(call, { mount: 1, providerId: "zip", sourceName: text("a.zip"), sourceSize: zip.length });
  });
  const folders: PathSegment[][] = "value" in (result.open as object) ? [[]] : [];
  for (let folder = folders.pop(); folder !== undefined; folder = folders.pop()) {
    const listing = await vfs.listDir(call, 1, folder);
    const name = JSON.stringify(folder);
    result[name] = JSON.parse(JSON.stringify(listing));
    for (const entry of listing.entries) {
      const inside = [...folder, entry.name];
      if (entry.kind === "directory") folders.push(inside);
      else
        result[JSON.stringify(inside)] = await outcome(async () =>
          digest(await fake.written(await vfs.read(call, 1, inside))),
        );
    }
  }
  const unpack = { operationId: "unpack", input: null, outputKind: "directory" } as const;
  result.unpack = await outcome(async () => {
    await operations.run(call, { ...unpack, inputs: [path("a.zip")], outputs: [path("out")] });
  });
  if ("value" in (result.unpack as object)) {
    await fake.outputsDone();
    fake.tree.delete("text:a.zip");
    // By name: they stand in the order in which their content ended, which is a matter of timing.
    const files = [...fake.tree].sort(([one], [other]) => (one < other ? -1 : 1));
    result.files = files.map(([name, node]) => [name, digest(node)]);
  }
  await vfs.close(call, 1);
  return result;
}

/** With its keys in order. */
const sorted = (value: unknown): string =>
  JSON.stringify(value, (_key, part: unknown) =>
    typeof part === "object" && part !== null && !Array.isArray(part)
      ? Object.fromEntries(Object.entries(part).sort(([one], [other]) => (one < other ? -1 : 1)))
      : part,
  );

/** What is compared: the answer, or of one with a thousand folders in each other (20 MB) its start and its hash. */
function readable(found: unknown): unknown {
  const json = sorted(found);
  if (json.length < 20_000) return JSON.parse(json);
  const sha256 = createHash("sha256").update(json).digest("hex");
  return { start: json.slice(0, 2000), length: json.length, sha256 };
}

describe("a damaged archive", { timeout: 120_000 }, () => {
  const fake = patientHost();
  let plugin: ReturnType<PluginModule["create"]>;
  beforeAll(() => {
    plugin = componentPlugin("archive-zip").create(fake.host, runtime);
  });
  it("is what it was to the plugin in JavaScript", async () => {
    const before = await recordedAnswers("archive-zip-answers.json");
    let opened = 0;
    for (let round = 0; round < ROUNDS; round++) {
      const zip = round < ARCHIVES.length ? (ARCHIVES[round] as Uint8Array) : damaged(round);
      const found = await seen(fake, plugin, zip);
      expect(readable(found), `round ${round}`).toEqual(before(round));
      if ("value" in (found.open as object)) opened++;
    }
    // Neither all refused nor all sound: the rounds reach past the first check.
    expect(opened).toBeGreaterThan(ROUNDS / 4);
    expect(opened).toBeLessThan(ROUNDS);
  });
});

afterAll(endProcesses);
