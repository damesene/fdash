import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { testPath as p, RecordingLogger } from "@fdash-app/application/testing";
import { defineUserData } from "@fdash-app/contracts";
import {
  createDownloadJob,
  createPlan,
  createPlanJob,
  createPluginTaskJob,
  createUploadJob,
  domainError,
  type EntryName,
  entryNameFromBytes,
  type Job,
  type JobId,
  OWNER_USER_ID,
  type PlanId,
  parseEntryName,
  stepRef,
  type UserId,
  unwrap,
} from "@fdash-app/domain";
import { afterEach, beforeEach, expect, it } from "vitest";
import { z } from "zod";
import { SqliteDatabase } from "./persistence/sqlite/sqlite-database.ts";
import { SqliteJobRepository } from "./persistence/sqlite/sqlite-job-repository.ts";
import { SqlitePluginKvStore } from "./persistence/sqlite/sqlite-plugin-kv-store.ts";
import { JsonPluginSettingsRepository } from "./plugins/json-plugin-settings-repository.ts";
import { JsonPluginStateRepository } from "./plugins/json-plugin-state-repository.ts";
import { JsonUserDataStore } from "./storage/json-user-data-store.ts";
import { JsonUserSettingsRepository } from "./storage/json-user-settings-repository.ts";
import { createTempDir, type TempDir } from "./test-support/temp-dir.ts";

/**
 * What this core stores, kept for the Rust core: its test `node_state.rs` reads the file, stores the
 * same again and expects the same text, so each core reads what the other wrote. After a wanted change
 * of a stored format: `pnpm vitest run stored-state -u`, then change the Rust core until it agrees.
 */
const SNAPSHOT = "../../../rust/crates/adapters/tests/server/node_state.snap";

const alice = "alice" as UserId;
const name = (text: string): EntryName => unwrap(parseEntryName(text));
const byteName = unwrap(entryNameFromBytes(new Uint8Array([0x62, 0xff])));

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

let temp: TempDir;
let db: SqliteDatabase;
beforeEach(() => {
  temp = createTempDir("stored-state");
  db = SqliteDatabase.open(join(temp.path, "fdash.db"));
});
afterEach(() => {
  db.close();
  temp.remove();
});

it("stores what the Rust core reads and writes the same way", async () => {
  await storeJobs();
  await storePluginData();
  const config = join(temp.path, "config");
  await storeFiles(config);
  const state = { schema: schema(), tables: tables(), files: files(config) };
  await expect(`${JSON.stringify(state, null, 1)}\n`).toMatchFileSnapshot(SNAPSHOT);
});

/** A job of every operation kind, in the order they are listed in the domain. */
function planJob(id: string, now = 1): Job {
  const plan = createPlan({
    id: `plan-${id}` as PlanId,
    title: 'Mixed "ěš" \ud800',
    origin: { kind: "plugin", pluginId: "movies" },
    operations: [
      { type: "copy", from: p("/media/a.txt"), to: p("/backup/a.txt") },
      { type: "move", from: p("/media/a.zip//acme-zip.zip:/x"), to: p("/backup/x") },
      { type: "rename", path: p("/media/b"), newName: byteName },
      { type: "delete", path: p("/media/old").child(byteName) },
      { type: "mkdir", path: p("/media/new") },
      { type: "writeFile", path: p("/media/x.nfo"), content: new Uint8Array([1, 2, 3, 255]) },
      {
        type: "pluginOperation",
        pluginId: "archive-zip",
        operationId: "unpack",
        input: { level: 1.5, nested: [null, true, "é"] },
        inputs: [p("/media/a.zip")],
        declaredOutputs: [p("/media/a")],
      },
    ],
    conflictPolicy: "rename",
  });
  return createPlanJob({ id: id as JobId, ownerId: alice, plan, now });
}

function draftJob(id: string, draft: NonNullable<Job["draft"]>): Job {
  const { plan: _plan, ...job } = planJob(id, 5);
  return { ...job, status: "draft", draft };
}

function jobs(): readonly Job[] {
  const upload = {
    target: p("/media/in"),
    files: [{ path: [name("photos"), byteName], size: 3 }],
    folders: [[name("photos")], [name("empty")]],
    conflictPolicy: "ask" as const,
  };
  const download = {
    pluginId: "archive-zip",
    operationId: "pack",
    sources: [p("/media/in/photos"), p("/media/in/b.txt")],
    fileName: name("in.zip"),
    mime: "application/zip",
  };
  const task = { pluginId: "checksum", taskName: "hash", input: { files: 2 }, pluginVersion: "1.2.0" };
  const plugin = {
    kind: "plugin",
    pluginId: "checksum",
    commandId: "checksum.sha256",
    title: "Hash",
  } as const;
  return [
    {
      ...planJob("failed"),
      status: "failed",
      startedAt: 2,
      finishedAt: 3,
      attempt: 2,
      retriedAs: "retry" as JobId,
      progress: {
        phase: "working",
        bytesDone: 5,
        bytesTotal: 9,
        itemsDone: 1,
        itemsTotal: 4,
        currentItem: p("/media/a.txt"),
      },
      error: domainError("NO_SPACE", "The target is full", { needed: 10, path: "/backup" }),
      result: { itemsSkipped: 2, warnings: ["a link was skipped"] },
    },
    { ...planJob("stopped"), status: "interrupted", notResumable: { reason: "its plugin is gone" } },
    unwrap(createUploadJob({ id: "upload" as JobId, ownerId: alice, run: upload, now: 1 })),
    unwrap(createDownloadJob({ id: "download" as JobId, ownerId: alice, run: download, now: 1 })),
    {
      ...createPluginTaskJob({ id: "task" as JobId, ownerId: OWNER_USER_ID, task, label: plugin, now: 1 }),
      status: "succeeded",
      result: { report: { title: "SHA-256", rows: 2 } },
    },
    draftJob("cut", { kind: "transfer", mode: "cut", sources: [p("/media/a.txt")] }),
    draftJob("template", {
      kind: "planTemplate",
      title: "Unpack a.zip",
      pluginId: "archive-zip",
      pluginVersion: "1.1.0",
      operations: [
        {
          operationId: "unpack",
          input: { level: 1 },
          inputs: [p("/media/a.zip")],
          declaredOutputs: [[name("a")], []],
        },
      ],
      conflictPolicy: "skip",
    }),
    ...labels().map((label, index) => ({ ...planJob(`label${index}`), label })),
  ];
}

function labels(): readonly Job["label"][] {
  return [
    { kind: "copy", items: { names: [byteName], count: 1 } },
    { kind: "move", items: { names: [name("a"), byteName], count: 12 }, target: p("/backup/x") },
    { kind: "delete", items: { names: [], count: 3 } },
    { kind: "rename", items: { names: [name("a.txt")], count: 1 }, newName: byteName },
    { kind: "newFolder", items: { names: [name("new")], count: 1 }, target: p("/media") },
    { kind: "plugin", pluginId: "checksum", title: "SHA-256", items: { names: [], count: 2 } },
    { kind: "text", text: "Copy 2 items" },
  ];
}

async function storeJobs(): Promise<void> {
  const repository = new SqliteJobRepository(db);
  for (const job of jobs()) unwrap(await repository.save(job));
  const id = "failed" as JobId;
  const step = (seq: number, text: string) => ({
    seq,
    operationIndex: 0,
    ref: stepRef(0, [name(text)]),
    bytes: 10,
    source: p("/media").child(name(text)),
    target: p("/backup").child(byteName),
  });
  const intended = ["begun", "failed"].map((text) => ({
    operationIndex: 1,
    ref: stepRef(1, [name(text)]),
    source: p(`/media/${text}`),
    target: p(`/backup/${text}`),
    intent: {
      source: {
        kind: "file" as const,
        size: 10,
        mtimeMs: 5,
        identity: "local:1:2",
        born: "1734990000123456789",
      },
      lookalike: true as const,
    },
  }));
  unwrap(await repository.saveIntents(id, intended));
  const failure = { status: "failed", errorCode: "PERMISSION_DENIED" } as const;
  unwrap(
    await repository.saveSteps(id, [
      { ...step(1, "done"), status: "done" },
      { ...step(2, "a:b%"), status: "skipped" },
      { ...step(3, "no intent"), ...failure },
      {
        seq: 4,
        operationIndex: 1,
        ref: stepRef(1, [name("failed")]),
        bytes: 0,
        source: p("/media/failed"),
        target: p("/backup/failed"),
        ...failure,
      },
    ]),
  );
  unwrap(
    await repository.appendLogs(id, [
      { ts: 1, level: "info", message: "Started" },
      { ts: 2, level: "error", message: "Failed: \ud800" },
    ]),
  );
  unwrap(
    await repository.saveReport("task" as JobId, {
      title: "SHA-256",
      columns: [
        { id: "name", title: "Name", kind: "text" },
        { id: "size", title: "Size", kind: "number" },
      ],
      rows: [
        { name: "a.txt", size: 1.5 },
        { name: "b.txt", size: null },
      ],
    }),
  );
  const partial = p("/media/out/.fdash-partial-gone-1");
  unwrap(await repository.saveLeftFiles({ jobId: "gone" as JobId, files: [partial, p("/media/x")] }));
}

async function storePluginData(): Promise<void> {
  const kv = new SqlitePluginKvStore(db);
  const user = { kind: "user", ownerId: alice } as const;
  unwrap(await kv.set("checksum", user, "last", { algorithm: "sha256", n: 2, list: [1.5, null] }));
  unwrap(await kv.set("checksum", { kind: "global" }, "last", "é \ud800"));
}

async function storeFiles(folder: string): Promise<void> {
  const settings = new JsonUserSettingsRepository(folder);
  const patch = {
    theme: "light",
    showHidden: true,
    homeFolder: p("/media/Movies").child(byteName),
    keymap: { "view.refresh": ["F9"] },
    actionBar: { browsing: ["view.refresh"], selection: ["entry.delete"] },
  } as const;
  unwrap(await settings.update(alice, patch, 0));
  const data = new JsonUserDataStore({
    folder,
    definitions: [NOTES, SETS],
    logger: new RecordingLogger(),
    coreFiles: ["settings.json"],
  });
  unwrap(await data.replaceDocument(alice, "notes", ["a", "é \ud800"], 0));
  unwrap(await data.saveItem(alice, "sets", { id: "s1", value: { name: "One" }, updatedAt: 7 }, undefined));
  const plugins = new JsonPluginSettingsRepository(folder);
  unwrap(await plugins.update("checksum", { set: { algorithm: "sha256", limit: 1.5 }, remove: [] }, 0));
  const records = [
    { id: "checksum", enabled: false, disabledBy: "owner" as const, crashCount: 0 },
    {
      id: "zip",
      enabled: false,
      disabledBy: "crashes" as const,
      reason: "3 crashes",
      crashCount: 3,
      installedVersion: "1.2.0",
    },
  ];
  unwrap(await new JsonPluginStateRepository(folder).replace(records, 0));
}

function schema(): readonly unknown[] {
  const statement = "SELECT type, name, tbl_name, sql FROM sqlite_master ORDER BY type, name";
  return db.connection.prepare(statement).all();
}

/** Every row of every table, in the order they were stored. */
function tables(): Record<string, readonly unknown[]> {
  const names = db.connection.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name");
  return Object.fromEntries(
    names.all().map((row) => {
      const table = String(row.name);
      return [table, db.connection.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all()];
    }),
  );
}

/** The files below `folder` by their path with `/`, as text. */
function files(folder: string): Record<string, string> {
  const paths = readdirSync(folder, { recursive: true, encoding: "utf8" })
    .filter((path) => statSync(join(folder, path)).isFile())
    .sort();
  return Object.fromEntries(
    paths.map((path) => [path.replaceAll("\\", "/"), readFileSync(join(folder, path), "utf8")]),
  );
}
