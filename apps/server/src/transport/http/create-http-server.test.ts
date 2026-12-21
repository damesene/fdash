import { IdempotencyCache } from "@fdash/application";
import {
  FakeClock,
  FakeIdentityProvider,
  FixedAccessPolicy,
  InMemoryBookmarkRepository,
  InMemoryRootRegistry,
  InMemoryTabSetRepository,
  InMemoryUserDataStore,
  InMemoryUserSettingsRepository,
  InMemoryVfs,
  RecordingLogger,
} from "@fdash/application/testing";
import {
  API_VERSION,
  API_VERSION_HEADER,
  BUILD_VERSION_HEADER,
  CSRF_HEADER,
  ERROR_CODES,
  type RouteContract,
} from "@fdash/contracts";
import { DOMAIN_ERROR_CODES, domainError, ok, type RootId } from "@fdash/domain";
import type { FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { createCore } from "../../core/bootstrap.ts";
import { jobTestDeps } from "../../test-support/job-test-deps.ts";
import { createHttpServer } from "./create-http-server.ts";
import { HTTP_STATUS_BY_CODE } from "./error-mapping.ts";
import { registerRoute } from "./register-route.ts";

const mutatingContract = {
  method: "POST",
  path: "/test/echo",
  body: z.object({ value: z.string() }),
  response: z.object({ value: z.string(), user: z.string() }),
  mutating: true,
} as const satisfies RouteContract;

const revisionedContract = {
  method: "PUT",
  path: "/test/doc",
  body: z.object({ text: z.string() }),
  response: z.object({ text: z.string(), revision: z.int() }),
  mutating: true,
  revision: "required",
} as const satisfies RouteContract;

describe("HTTP transport", () => {
  let app: FastifyInstance;
  let logger: RecordingLogger;
  let mutations = 0;

  async function build(
    publicUrl: string | null = null,
    identity = new FakeIdentityProvider(),
  ): Promise<void> {
    const clock = new FakeClock();
    mutations = 0;
    logger = new RecordingLogger();
    const core = createCore({
      roots: new InMemoryRootRegistry([
        new InMemoryVfs({ rootId: "media" as RootId, clock }),
        new InMemoryVfs({ rootId: "backup" as RootId, clock, capabilities: { writable: false } }),
      ]),
      identity,
      access: new FixedAccessPolicy("allow"),
      logger,
      clock,
      settings: new InMemoryUserSettingsRepository(),
      tabSets: new InMemoryTabSetRepository(),
      bookmarks: new InMemoryBookmarkRepository(),
      userData: new InMemoryUserDataStore([]),
      ...jobTestDeps(clock),
    });
    app = await createHttpServer(core, { publicUrl, version: "1.2.3" });
    const idempotency = new IdempotencyCache<unknown>({ clock, ttlMs: 60_000, maxEntries: 100 });
    registerRoute(
      app,
      { core, publicUrl, osPaths: [], idempotency },
      mutatingContract,
      ({ body, identity }) => {
        mutations += 1;
        return ok({ value: body.value, user: identity.id });
      },
    );
    let stored = 3;
    registerRoute(
      app,
      { core, publicUrl, osPaths: [], idempotency },
      revisionedContract,
      ({ body, baseRevision }) => {
        if (baseRevision !== stored) {
          return {
            ok: false,
            error: domainError("CONFLICT", "Changed elsewhere", { currentRevision: stored }),
          };
        }
        stored += 1;
        return ok({ text: body.text, revision: stored });
      },
    );
    app.post("/api/v1/hand-registered", async () => ({ ok: true }));
    await app.ready();
  }

  beforeEach(async () => build());
  afterEach(async () => app.close());

  it("names the API and build version in every response, errors included", async () => {
    for (const url of ["/api/v1/health", "/api/v1/roots", "/api/v1/nope"]) {
      const response = await app.inject({ method: "GET", url });
      expect(response.headers[API_VERSION_HEADER], url).toBe(API_VERSION);
      expect(typeof response.headers[BUILD_VERSION_HEADER], url).toBe("string");
    }
  });

  it("answers the health check", async () => {
    const response = await app.inject({ method: "GET", url: "/api/v1/health" });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: "ok", version: "1.2.3" });
  });

  it("lists roots through the use case and the DTO mapping (thin slice)", async () => {
    const response = await app.inject({ method: "GET", url: "/api/v1/roots" });
    expect(response.json()).toEqual({
      roots: [
        {
          path: { rootId: "media", segments: [] },
          label: "media",
          capabilities: {
            writable: true,
            caseSensitive: true,
            supportsSymlinks: false,
            supportsPosixPermissions: false,
          },
        },
        {
          path: { rootId: "backup", segments: [] },
          label: "backup",
          capabilities: {
            writable: false,
            caseSensitive: true,
            supportsSymlinks: false,
            supportsPosixPermissions: false,
          },
        },
      ],
    });
  });

  it("resolves the identity for every request", async () => {
    const owner = await app.inject({ method: "GET", url: "/api/v1/me" });
    expect(owner.json()).toEqual({ id: "owner", displayName: "Owner" });
    const bob = await app.inject({ method: "GET", url: "/api/v1/me", headers: { "x-test-user": "bob" } });
    expect(bob.json()).toEqual({ id: "bob", displayName: "bob" });
  });

  it("answers the health check without resolving an identity", async () => {
    await app.close();
    await build(null, new FakeIdentityProvider(null));
    expect((await app.inject({ method: "GET", url: "/api/v1/me" })).statusCode).toBe(403);
    expect((await app.inject({ method: "GET", url: "/api/v1/health" })).statusCode).toBe(200);
  });

  it("passes every value of a repeated header to the identity provider", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/api/v1/me",
      headers: { "x-test-user": ["alice", "bob"] },
    });
    expect(response.statusCode).toBe(403);
  });

  it("answers unknown API routes with the error envelope", async () => {
    const response = await app.inject({ method: "GET", url: "/api/v1/nope" });
    expect(response.statusCode).toBe(404);
    expect(response.json()).toMatchObject({ error: { code: "NOT_FOUND" } });
  });

  describe("CSRF and Origin checks on mutating routes", () => {
    const post = (headers: Record<string, string>, payload: Record<string, unknown> = { value: "x" }) =>
      app.inject({
        method: "POST",
        url: "/api/v1/test/echo",
        headers: { host: "files.local", ...headers },
        payload,
      });

    it("rejects a request without the X-Fdash header", async () => {
      const response = await post({});
      expect(response.statusCode).toBe(403);
      expect(response.json()).toMatchObject({ error: { code: "PERMISSION_DENIED" } });
    });

    it("rejects a foreign Origin and logs both values", async () => {
      const response = await post({ "x-fdash": "1", origin: "https://evil.example" });
      expect(response.statusCode).toBe(403);
      const warning = logger.records.find((record) => record.level === "warn");
      expect(warning?.fields).toMatchObject({
        details: { origin: "https://evil.example", expected: "files.local" },
      });
    });

    it("rejects a malformed Origin", async () => {
      expect((await post({ "x-fdash": "1", origin: "not a url" })).statusCode).toBe(403);
    });

    it("checks CSRF and Origin on every state-changing request, also outside contract routes", async () => {
      const foreign = { origin: "https://evil.example", host: "fdash.local" };
      for (const url of [
        "/api/v1/hand-registered",
        "http://fdash.local/api/v1/hand-registered",
        "/%61pi/v1/x",
      ]) {
        const response = await app.inject({ method: "POST", url, headers: foreign, payload: {} });
        expect(response.statusCode, url).toBe(403);
      }
    });

    it("bases changes of user data on If-Match and answers the new revision as ETag", async () => {
      const put = (ifMatch?: string) =>
        app.inject({
          method: "PUT",
          url: "/api/v1/test/doc",
          payload: { text: "x" },
          headers: { [CSRF_HEADER]: "1", ...(ifMatch === undefined ? {} : { "if-match": ifMatch }) },
        });
      const missing = await put();
      expect(missing.statusCode).toBe(400);
      expect(missing.json()).toMatchObject({ error: { details: { reason: "ifMatchRequired" } } });
      expect((await put("3")).statusCode).toBe(400);
      const changed = await put('"3"');
      expect(changed.statusCode).toBe(200);
      expect(changed.headers.etag).toBe('"4"');
      const stale = await put('"3"');
      expect(stale.statusCode).toBe(409);
      expect(stale.json()).toMatchObject({ error: { code: "CONFLICT", details: { currentRevision: 4 } } });
    });

    it("answers a repeated idempotency key with the original result without acting again", async () => {
      const key = { "x-fdash": "1", "idempotency-key": "action-0001" };
      const first = await post(key, { value: "a" });
      const repeat = await post(key, { value: "a" });
      expect(repeat.json()).toEqual(first.json());
      expect(mutations).toBe(1);
      expect((await post(key, { value: "b" })).json<{ error: { code: string } }>().error.code).toBe(
        "CONFLICT",
      );
      expect((await post({ "x-fdash": "1", "idempotency-key": "bad key" })).statusCode).toBe(400);
      await post({ "x-fdash": "1" });
      await post({ "x-fdash": "1" });
      expect(mutations).toBe(3);
    });

    it("accepts a same-origin request and a request without Origin", async () => {
      const same = await post({ "x-fdash": "1", origin: "https://files.local" });
      expect(same.statusCode).toBe(200);
      expect(same.json()).toEqual({ value: "x", user: "owner" });
      expect((await post({ "x-fdash": "1" })).statusCode).toBe(200);
    });

    it("compares against publicUrl when it is set, ignoring a rewritten Host", async () => {
      await app.close();
      await build("https://files.example.org");
      expect((await post({ "x-fdash": "1", origin: "https://files.example.org" })).statusCode).toBe(200);
      expect((await post({ "x-fdash": "1", origin: "https://files.local" })).statusCode).toBe(403);
      expect((await post({ "x-fdash": "1", origin: "http://files.example.org" })).statusCode).toBe(403);
    });

    it("validates the body and reports VALIDATION_ERROR with issues", async () => {
      const response = await post({ "x-fdash": "1" }, { value: 42 });
      expect(response.statusCode).toBe(400);
      expect(response.json()).toMatchObject({
        error: { code: "VALIDATION_ERROR", details: { issues: [{ path: "value" }] } },
      });
    });

    it("reports malformed JSON as VALIDATION_ERROR", async () => {
      const response = await app.inject({
        method: "POST",
        url: "/api/v1/test/echo",
        headers: { "x-fdash": "1", "content-type": "application/json" },
        payload: "{not json",
      });
      expect(response.statusCode).toBe(400);
      expect(response.json()).toMatchObject({ error: { code: "VALIDATION_ERROR" } });
    });
  });
});

describe("error codes", () => {
  it("are identical in the domain and the contracts, and every one has an HTTP status", () => {
    expect([...ERROR_CODES]).toEqual([...DOMAIN_ERROR_CODES]);
    expect(Object.keys(HTTP_STATUS_BY_CODE).sort()).toEqual([...DOMAIN_ERROR_CODES].sort());
  });
});
