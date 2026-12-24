import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  createIsolationCore,
  type IsolationCore,
} from "../../../apps/server/src/test-support/isolation-core.ts";
import { createTempDir, type TempDir } from "../../../apps/server/src/test-support/temp-dir.ts";
import { testPath as p } from "../../../packages/application/src/testing/index.ts";
import { OWNER_IDENTITY, unwrap, type VfsPath } from "../../../packages/domain/src/index.ts";
import { writePassPlugin } from "./pass-plugin.ts";

const MIB = 1 << 20;
/** Far more than any of these calls needs: whoever takes that long waits for good. */
const CALL_TIMEOUT_MS = 8_000;

/**
 * What a provider must be able to do while one of its calls runs (ADR-0042), in a real plugin host
 * process of today's core. The same plugin in JavaScript and as a component, which runs in Node through
 * jco. With synchronous functions in the WIT the component hung in the last two until the core's
 * timeout killed its process.
 */
describe.each(["js", "wasm"] as const)("a provider in %s", { timeout: 60_000 }, (runtime) => {
  let dir: TempDir;
  let isolated: IsolationCore;

  beforeEach(async () => {
    dir = createTempDir("concurrent-calls");
    mkdirSync(join(dir.path, "media"), { recursive: true });
    writeFileSync(join(dir.path, "media", "small.pass"), Buffer.alloc(MIB, 1));
    writeFileSync(join(dir.path, "media", "large.pass"), Buffer.alloc(32 * MIB, 2));
    writePassPlugin(join(dir.path, "builtin"), runtime);
    isolated = await createIsolationCore(dir.path, {
      builtinPluginsDir: join(dir.path, "builtin"),
      pluginCallTimeoutMs: CALL_TIMEOUT_MS,
    });
  });
  afterEach(async () => {
    await isolated.core.mounts.dispose();
    await isolated.close();
    dir.remove();
  });

  const open = (path: VfsPath) => isolated.core.useCases.openMount.execute(OWNER_IDENTITY, path);
  const inner = (folder: VfsPath) => folder.child("inner.pass" as never);

  /** The number of bytes read, or why the read failed. */
  async function read(path: VfsPath): Promise<number | unknown> {
    const content = await isolated.core.useCases.readContent.execute(OWNER_IDENTITY, path);
    if (!content.ok) return content.error.details;
    let size = 0;
    for await (const chunk of content.value.data) size += chunk.length;
    return size;
  }

  it("reads a small file", async () => {
    const root = unwrap(await open(p("/media/small.pass")));
    expect(await read(inner(root.path))).toBe(MIB);
  });

  it("reads a file larger than the buffers of the link", async () => {
    const root = unwrap(await open(p("/media/large.pass")));
    expect(await read(inner(root.path))).toBe(32 * MIB);
  });

  it("opens an archive inside an archive", async () => {
    const root = unwrap(await open(p("/media/small.pass")));
    const nested = unwrap(await open(inner(root.path)));
    expect(await read(inner(nested.path))).toBe(MIB);
  });
});
