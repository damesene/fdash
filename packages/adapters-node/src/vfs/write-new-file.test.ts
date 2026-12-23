import { existsSync } from "node:fs";
import { open } from "node:fs/promises";
import { join } from "node:path";
import { testPath as p } from "@fdash-app/application/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTempDir, type TempDir } from "../test-support/temp-dir.ts";
import { writeNewFile } from "./write-new-file.ts";

/** A file whose `close` fails, as on a network share that finds its quota used up only then. */
const openFailingClose: typeof open = async (...args) => {
  const handle = await open(...args);
  const close = handle.close.bind(handle);
  handle.close = async () => {
    await close();
    throw Object.assign(new Error("late"), { code: "EDQUOT" });
  };
  return handle;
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
      p("/media/new.txt"),
      Buffer.from(file),
      data,
      { overwrite: false },
      false,
      openFailingClose,
    );
    expect(!written.ok && written.error.code).toBe("NO_SPACE");
    expect(existsSync(file)).toBe(false);
  });
});
