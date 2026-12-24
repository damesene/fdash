import { existsSync } from "node:fs";
import { join } from "node:path";
import { testPath as p } from "@fdash-app/application/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTempDir, type TempDir } from "../test-support/temp-dir.ts";
import { ASYNC_FS, type FsCalls } from "./fs-calls.ts";
import { writeNewFile } from "./write-new-file.ts";

/** A file whose `close` fails, as on a network share that finds its quota used up only then. */
const FAILING_CLOSE: FsCalls = {
  ...ASYNC_FS,
  open: async (...args) => {
    const handle = await ASYNC_FS.open(...args);
    const close = handle.close.bind(handle);
    handle.close = async () => {
      await close();
      throw Object.assign(new Error("late"), { code: "EDQUOT" });
    };
    return handle;
  },
};

describe("writeNewFile", () => {
  let temp: TempDir;

  beforeEach(() => {
    temp = createTempDir("write-new-file");
  });

  afterEach(() => temp.remove());

  it("fails and leaves nothing behind when the storage reports the error at the close", async () => {
    const file = join(temp.path, "new.txt");
    const data = (async function* () {
      yield new Uint8Array([1]);
    })();
    const written = await writeNewFile(
      FAILING_CLOSE,
      p("/media/new.txt"),
      Buffer.from(file),
      data,
      { overwrite: false },
      false,
    );
    expect(!written.ok && written.error.code).toBe("NO_SPACE");
    expect(existsSync(file)).toBe(false);
  });
});
