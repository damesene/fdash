import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { RecordingLogger } from "@fdash-app/application/testing";
import { defineUserData } from "@fdash-app/contracts";
import { OWNER_IDENTITY, unwrap } from "@fdash-app/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { createTempDir, type TempDir } from "../test-support/temp-dir.ts";
import { JsonUserDataStore } from "./json-user-data-store.ts";

const owner = OWNER_IDENTITY.id;

const NOTES = defineUserData({
  key: "notes",
  shape: "document",
  schema: z.array(z.string()),
  schemaVersion: 2,
  limits: {},
  empty: [],
});

const SETS = defineUserData({
  key: "sets",
  shape: "collection",
  schema: z.object({ name: z.string() }),
  schemaVersion: 1,
  limits: { maxItems: 2 },
});

describe("JsonUserDataStore", () => {
  let temp: TempDir;
  let logger: RecordingLogger;
  const store = () =>
    new JsonUserDataStore({
      folder: temp.path,
      definitions: [NOTES, SETS],
      logger,
      coreFiles: ["settings.json"],
    });
  const file = (name: string) => join(temp.path, "users", owner, name);
  const write = (name: string, value: unknown) => {
    mkdirSync(join(temp.path, "users", owner), { recursive: true });
    writeFileSync(file(name), JSON.stringify(value));
  };

  beforeEach(() => {
    temp = createTempDir("user-data");
    logger = new RecordingLogger();
  });
  afterEach(() => temp.remove());

  it("keeps a document with its revision in an envelope and reads it back after a restart", async () => {
    expect(unwrap(await store().getDocument(owner, "notes"))).toEqual({ value: [], revision: 0 });
    expect(unwrap(await store().replaceDocument(owner, "notes", ["a"], 0))).toEqual({
      value: ["a"],
      revision: 1,
    });
    expect(JSON.parse(readFileSync(file("notes.json"), "utf8"))).toEqual({
      schemaVersion: 2,
      revision: 1,
      value: ["a"],
    });
    expect(unwrap(await store().getDocument(owner, "notes"))).toEqual({ value: ["a"], revision: 1 });
    const stale = await store().replaceDocument(owner, "notes", ["b"], 0);
    expect(!stale.ok && stale.error).toMatchObject({ code: "CONFLICT", details: { currentRevision: 1 } });
  });

  it("gives items revisions from a counter, so a deleted and re-created item never repeats one", async () => {
    const sets = store();
    expect(
      unwrap(await sets.saveItem(owner, "sets", { id: "a", value: { name: "A" }, updatedAt: 5 }, undefined)),
    ).toEqual({ id: "a", value: { name: "A" }, updatedAt: 5, revision: 1 });
    unwrap(await sets.deleteItem(owner, "sets", "a", 1));
    const again = unwrap(
      await sets.saveItem(owner, "sets", { id: "a", value: { name: "A" }, updatedAt: 6 }, undefined),
    );
    expect(again.revision).toBe(2);
    const stale = await sets.saveItem(owner, "sets", { id: "a", value: { name: "B" }, updatedAt: 7 }, 1);
    expect(!stale.ok && stale.error.code).toBe("CONFLICT");
    const missing = await sets.saveItem(owner, "sets", { id: "b", value: { name: "B" }, updatedAt: 7 }, 1);
    expect(!missing.ok && missing.error.code).toBe("NOT_FOUND");
    const created = await sets.saveItem(
      owner,
      "sets",
      { id: "a", value: { name: "B" }, updatedAt: 7 },
      undefined,
    );
    expect(!created.ok && created.error.code).toBe("CONFLICT");
    expect(unwrap(await store().listItems(owner, "sets")).map((item) => [item.id, item.revision])).toEqual([
      ["a", 2],
    ]);
  });

  it("refuses an item past the key's limit", async () => {
    const sets = store();
    for (const id of ["a", "b"])
      unwrap(await sets.saveItem(owner, "sets", { id, value: { name: id }, updatedAt: 0 }, undefined));
    const third = await sets.saveItem(
      owner,
      "sets",
      { id: "c", value: { name: "c" }, updatedAt: 0 },
      undefined,
    );
    expect(!third.ok && third.error).toMatchObject({ code: "VALIDATION_ERROR", details: { limit: 2 } });
  });

  it("refuses keys it does not declare, and the wrong shape", async () => {
    const unknown = await store().getDocument(owner, "other");
    expect(!unknown.ok && unknown.error.code).toBe("NOT_FOUND");
    const shape = await store().listItems(owner, "notes");
    expect(!shape.ok && shape.error.code).toBe("NOT_FOUND");
  });

  it("moves a file of an older version aside with a warning and starts empty", async () => {
    write("notes.json", { schemaVersion: 1, revision: 4, notes: ["old"] });
    expect(unwrap(await store().getDocument(owner, "notes"))).toEqual({ value: [], revision: 0 });
    expect(existsSync(file("notes.json"))).toBe(false);
    expect(JSON.parse(readFileSync(file("notes.json.old"), "utf8"))).toMatchObject({ notes: ["old"] });
    expect(
      logger.records.some(
        (record) => record.level === "warn" && record.fields?.file === `users/${owner}/notes.json.old`,
      ),
    ).toBe(true);
  });

  it("refuses a newer or an invalid file without replacing it", async () => {
    write("notes.json", { schemaVersion: 3, revision: 1, value: [] });
    const newer = await store().getDocument(owner, "notes");
    expect(!newer.ok && newer.error).toMatchObject({
      code: "IO_ERROR",
      details: { file: `users/${owner}/notes.json` },
    });
    write("notes.json", { schemaVersion: 2, revision: 1, value: [1] });
    const invalid = await store().replaceDocument(owner, "notes", ["a"], 1);
    expect(!invalid.ok && invalid.error.code).toBe("IO_ERROR");
    expect((JSON.parse(readFileSync(file("notes.json"), "utf8")) as { value: unknown }).value).toEqual([1]);
  });

  it("checks every file at startup and only reports files of keys no feature declares", async () => {
    write("settings.json", {});
    write("removed-feature.json", { schemaVersion: 1, revision: 1, value: 1 });
    write("sets.json", {
      schemaVersion: 1,
      revision: 1,
      value: [{ id: "a", revision: 1, updatedAt: 0, value: { name: "A" } }],
    });
    unwrap(await store().verifyAll());
    const warnings = logger.records.filter((record) => record.level === "warn");
    expect(warnings.map((record) => record.fields?.file)).toEqual([`users/${owner}/removed-feature.json`]);
    expect(existsSync(file("removed-feature.json"))).toBe(true);
    write("sets.json", {
      schemaVersion: 1,
      revision: 1,
      value: [{ id: "a", revision: 1, updatedAt: 0, value: {} }],
    });
    const broken = await store().verifyAll();
    expect(!broken.ok && broken.error.code).toBe("IO_ERROR");
  });

  it("runs the changes of one user and key one after another", async () => {
    const notes = store();
    const results = await Promise.all([0, 0, 0].map(() => notes.replaceDocument(owner, "notes", ["x"], 0)));
    expect(results.filter((result) => result.ok)).toHaveLength(1);
  });
});
