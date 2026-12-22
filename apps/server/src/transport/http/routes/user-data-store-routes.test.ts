import { AllowAllAccessPolicy, SingleUserIdentityProvider, SystemClock } from "@fdash-app/adapters-node";
import {
  InMemoryRootRegistry,
  InMemoryUserDataStore,
  InMemoryUserSettingsRepository,
  RecordingLogger,
} from "@fdash-app/application/testing";
import { CSRF_HEADER, defineUserData, UserDataResponseSchema } from "@fdash-app/contracts";
import { createCore } from "@fdash-app/core-api";
import type { FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { jobTestDeps } from "../../../test-support/job-test-deps.ts";
import { createHttpServer } from "../create-http-server.ts";

const NOTES = defineUserData({
  key: "notes",
  shape: "document",
  schema: z.array(z.string().max(10)),
  schemaVersion: 1,
  limits: { maxValueBytes: 64 },
  empty: [],
});
const SETS = defineUserData({
  key: "sets",
  shape: "collection",
  schema: z.object({ name: z.string() }),
  schemaVersion: 1,
  limits: { maxItems: 5 },
});

describe("per-user data routes", () => {
  let app: FastifyInstance;

  beforeEach(async () => {
    const core = createCore({
      roots: new InMemoryRootRegistry([]),
      identity: new SingleUserIdentityProvider(),
      access: new AllowAllAccessPolicy(),
      logger: new RecordingLogger(),
      clock: new SystemClock(),
      settings: new InMemoryUserSettingsRepository(),
      userData: new InMemoryUserDataStore(
        [
          { key: "notes", shape: "document" },
          { key: "sets", shape: "collection", maxItems: 5 },
        ],
        { notes: [] },
      ),
      userDataDefinitions: [NOTES, SETS],
      ...jobTestDeps(new SystemClock()),
    });
    app = await createHttpServer(core, { publicUrl: null, version: "test", osPaths: [] });
    await app.ready();
  });
  afterEach(async () => app.close());

  const send = (method: "GET" | "PUT" | "DELETE", url: string, body?: unknown, ifMatch?: string) =>
    app.inject({
      method,
      url: `/api/v1/me/data/${url}`,
      headers: { [CSRF_HEADER]: "1", ...(ifMatch === undefined ? {} : { "if-match": ifMatch }) },
      ...(body === undefined ? {} : { payload: body as Record<string, unknown> }),
    });

  it("reads and replaces a document by revision", async () => {
    const empty = await send("GET", "notes");
    expect(UserDataResponseSchema.parse(empty.json())).toEqual({
      shape: "document",
      key: "notes",
      revision: 0,
      value: [],
    });
    const saved = await send("PUT", "notes", { value: ["a"] }, '"0"');
    expect(saved.statusCode).toBe(200);
    expect(saved.headers.etag).toBe('"1"');
    expect(saved.json()).toEqual({ shape: "document", key: "notes", revision: 1, value: ["a"] });
    expect((await send("PUT", "notes", { value: ["b"] }, '"0"')).statusCode).toBe(409);
    expect((await send("PUT", "notes", { value: ["b"] })).statusCode).toBe(400);
  });

  it("refuses a value its declaration does not accept, or one too large", async () => {
    const wrong = await send("PUT", "notes", { value: [1] }, '"0"');
    expect(wrong.statusCode).toBe(400);
    expect(wrong.json<{ error: { code: string } }>().error.code).toBe("VALIDATION_ERROR");
    const large = await send(
      "PUT",
      "notes",
      { value: ["0123456789", "0123456789", "0123456789", "0123456789", "0123456789", "0123456789"] },
      '"0"',
    );
    expect(large.statusCode).toBe(400);
  });

  it("creates, replaces and deletes collection items by revision", async () => {
    const created = await send("PUT", "sets/work", { value: { name: "Work" } });
    expect(created.statusCode).toBe(200);
    expect(created.json()).toMatchObject({ id: "work", revision: 1, value: { name: "Work" } });
    expect(
      (await send("PUT", "sets/work", { value: { name: "Job" } }, '"1"')).json<{ revision: number }>()
        .revision,
    ).toBe(2);
    const again = await send("PUT", "sets/work", { value: { name: "Again" } });
    expect(again.statusCode).toBe(409);
    expect(again.json()).toMatchObject({ error: { code: "CONFLICT", details: { currentRevision: 2 } } });
    const unnamed = await send("DELETE", "sets/work");
    expect(unnamed.json()).toMatchObject({ error: { details: { reason: "ifMatchRequired" } } });
    const listed = UserDataResponseSchema.parse((await send("GET", "sets")).json());
    expect(listed.shape === "collection" && listed.items.map((item) => item.value)).toEqual([
      { name: "Job" },
    ]);
    expect((await send("DELETE", "sets/work", undefined, '"1"')).statusCode).toBe(409);
    expect((await send("DELETE", "sets/work", undefined, '"2"')).statusCode).toBe(204);
  });

  it("refuses unknown keys and the wrong shape with typed errors", async () => {
    const unknown = await send("GET", "bogus");
    expect(unknown.statusCode).toBe(404);
    expect(unknown.json<{ error: { code: string } }>().error.code).toBe("NOT_FOUND");
    const shape = await send("PUT", "sets", { value: [] }, '"0"');
    expect(shape.statusCode).toBe(400);
    expect(shape.json<{ error: { code: string } }>().error.code).toBe("VALIDATION_ERROR");
    expect((await send("GET", "Not_A_Key")).statusCode).toBe(400);
  });
});
