import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTempDir, type TempDir } from "../test-support/temp-dir.ts";
import { readJsonFile } from "./atomic-json-file.ts";

describe("readJsonFile", () => {
  let temp: TempDir;

  beforeEach(() => {
    temp = createTempDir("atomic-json-file");
  });
  afterEach(() => temp.remove());

  // Every JSON store passes this message to the API as `details.reason`; V8's own message quotes
  // the text around the error, which can be a stored secret (M5-28).
  it.each([
    ['{"token": sk-secret123}'],
    ['{"token": "sk-secret123",, "x": 1}'],
    ['{"token": "sk-secret123"'],
    ['["sk-secret123" "x"]'],
  ])("reports %s as invalid without quoting it", async (content) => {
    const file = join(temp.path, "state.json");
    writeFileSync(file, content);
    const read = await readJsonFile(file);
    expect(read.status).toBe("invalid");
    const message = read.status === "invalid" ? read.message : "";
    expect(message).toMatch(/^state\.json is not valid JSON( at position \d+)?$/);
    expect(message).not.toMatch(/secret|sk-/);
  });

  it("reads a valid file and treats a missing one as missing", async () => {
    const file = join(temp.path, "state.json");
    expect(await readJsonFile(file)).toEqual({ status: "missing" });
    writeFileSync(file, '{"a": [1]}');
    expect(await readJsonFile(file)).toEqual({ status: "read", value: { a: [1] } });
  });
});
