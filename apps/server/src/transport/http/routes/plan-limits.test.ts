import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  AllowAllAccessPolicy,
  LocalRootRegistry,
  SingleUserIdentityProvider,
  SystemClock,
} from "@fdash/adapters-node";
import {
  InMemoryBookmarkRepository,
  InMemoryTabSetRepository,
  InMemoryUserSettingsRepository,
  RecordingLogger,
} from "@fdash/application/testing";
import { CSRF_HEADER, MAX_PLAN_SOURCES, PlanSchema } from "@fdash/contracts";
import { MAX_DRAFT_SOURCES } from "@fdash/domain";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createCore } from "../../../core/bootstrap.ts";
import { jobTestDeps } from "../../../test-support/job-test-deps.ts";
import { createHttpServer } from "../create-http-server.ts";

const BASE = fileURLToPath(new URL("../../../../../../.test-tmp/", import.meta.url));
/** Select all plus F5 on a folder this large must work (G30, M3). */
const SELECTED = 20_000;

describe("plan request limits (G30)", () => {
  let temp: string;
  let app: FastifyInstance;

  beforeAll(async () => {
    mkdirSync(BASE, { recursive: true });
    temp = mkdtempSync(join(BASE, "plan-limits-"));
    const media = join(temp, "media");
    mkdirSync(join(media, "many"), { recursive: true });
    mkdirSync(join(media, "out"));
    for (let index = 0; index < SELECTED; index += 1) {
      writeFileSync(join(media, "many", `file-${String(index).padStart(5, "0")}.txt`), "");
    }
    const clock = new SystemClock();
    const core = createCore({
      roots: new LocalRootRegistry([{ id: "media", path: media, writable: true }]),
      identity: new SingleUserIdentityProvider(),
      access: new AllowAllAccessPolicy(),
      logger: new RecordingLogger(),
      clock,
      settings: new InMemoryUserSettingsRepository(),
      tabSets: new InMemoryTabSetRepository(),
      bookmarks: new InMemoryBookmarkRepository(),
      ...jobTestDeps(clock),
    });
    app = await createHttpServer(core, { publicUrl: null, version: "test", osPaths: [media] });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    rmSync(temp, { recursive: true, force: true });
  });

  const post = (url: string, payload: unknown) =>
    app.inject({
      method: "POST",
      url: `/api/v1${url}`,
      headers: { [CSRF_HEADER]: "1", "content-type": "application/json" },
      payload: JSON.stringify(payload),
    });
  const path = (...segments: string[]) => ({ rootId: "media", segments });
  const sources = (count: number) =>
    Array.from({ length: count }, (_, index) => path("many", `file-${String(index).padStart(5, "0")}.txt`));

  it("builds a copy plan of 20,000 selected files, a body over the default 1 MiB", async () => {
    const body = { kind: "copy", sources: sources(SELECTED), targetDir: path("out"), conflictPolicy: "ask" };
    expect(JSON.stringify(body).length).toBeGreaterThan(1024 * 1024);
    const response = await post("/plans/transfer", body);
    expect(response.statusCode).toBe(200);
    expect(PlanSchema.parse(response.json()).operations).toHaveLength(SELECTED);
  }, 60_000);

  it("caps clipboard drafts at the sources a transfer plan may name", () => {
    // A paste turns the draft into a transfer plan; a larger draft could never be pasted.
    expect(MAX_DRAFT_SOURCES).toBe(MAX_PLAN_SOURCES);
  });

  it("refuses more sources than a plan may name, and large bodies on other routes", async () => {
    const tooMany = await post("/plans/delete", { paths: sources(MAX_PLAN_SOURCES + 1) });
    expect(tooMany.statusCode).toBe(400);
    expect(tooMany.json()).toMatchObject({
      error: { message: "Invalid request body", details: { issues: [{ path: "paths" }] } },
    });
    // Over 1 MiB on a route with the default limit: Fastify refuses it before the route runs.
    const huge = await post("/plans/rename", {
      path: path("many", "x".repeat(2 * 1024 * 1024)),
      newName: "y",
    });
    expect(huge.statusCode).toBe(400);
    expect(huge.json()).toEqual({ error: { code: "VALIDATION_ERROR", message: "Malformed request" } });
  });
});
