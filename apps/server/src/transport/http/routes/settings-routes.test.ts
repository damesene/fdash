import { AllowAllAccessPolicy, SingleUserIdentityProvider, SystemClock } from "@fdash/adapters-node";
import {
  InMemoryRootRegistry,
  InMemoryUserSettingsRepository,
  RecordingLogger,
} from "@fdash/application/testing";
import { CSRF_HEADER, UserSettingsResponseSchema } from "@fdash/contracts";
import type { FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createCore } from "../../../core/bootstrap.ts";
import { createHttpServer } from "../create-http-server.ts";

describe("settings routes", () => {
  let app: FastifyInstance;

  beforeEach(async () => {
    const core = createCore({
      roots: new InMemoryRootRegistry([]),
      identity: new SingleUserIdentityProvider(),
      access: new AllowAllAccessPolicy(),
      logger: new RecordingLogger(),
      clock: new SystemClock(),
      settings: new InMemoryUserSettingsRepository(),
    });
    app = await createHttpServer(core, { publicUrl: null, version: "test", osPaths: [] });
    await app.ready();
  });
  afterEach(async () => app.close());

  const patch = (body: unknown, ifMatch?: string) =>
    app.inject({
      method: "PATCH",
      url: "/api/v1/me/settings",
      headers: { [CSRF_HEADER]: "1", ...(ifMatch === undefined ? {} : { "if-match": ifMatch }) },
      payload: body as Record<string, unknown>,
    });

  it("reads defaults at revision 0 with the revision as ETag", async () => {
    const response = await app.inject({ method: "GET", url: "/api/v1/me/settings" });
    expect(response.statusCode).toBe(200);
    expect(response.headers.etag).toBe('"0"');
    expect(UserSettingsResponseSchema.parse(response.json())).toMatchObject({
      revision: 0,
      settings: { showHidden: false },
    });
  });

  it("changes settings based on the revision in If-Match", async () => {
    const response = await patch(
      {
        showHidden: true,
        keymap: { "view.refresh": ["F9"] },
        homeFolder: { rootId: "media", segments: ["Movies"] },
      },
      '"0"',
    );
    expect(response.statusCode).toBe(200);
    expect(response.headers.etag).toBe('"1"');
    expect(UserSettingsResponseSchema.parse(response.json())).toMatchObject({
      revision: 1,
      settings: {
        showHidden: true,
        keymap: { "view.refresh": ["F9"] },
        homeFolder: { rootId: "media", segments: ["Movies"] },
      },
    });
  });

  it("answers CONFLICT with the current revision when the settings changed meanwhile", async () => {
    expect((await patch({ theme: "dark" }, '"0"')).statusCode).toBe(200);
    const stale = await patch({ theme: "light" }, '"0"');
    expect(stale.statusCode).toBe(409);
    expect(stale.json()).toMatchObject({ error: { code: "CONFLICT", details: { currentRevision: 1 } } });
  });

  it("requires If-Match and refuses unknown keys and invalid paths", async () => {
    const missing = await patch({ theme: "dark" });
    expect(missing.statusCode).toBe(400);
    expect(missing.json()).toMatchObject({ error: { details: { reason: "ifMatchRequired" } } });
    expect((await patch({ colour: "red" }, '"0"')).statusCode, "unknown key").toBe(400);
    const badPath = await patch({ homeFolder: { rootId: "media", segments: [{ bytes: "YQ==" }] } }, '"0"');
    expect(badPath.statusCode, badPath.body).toBe(400);
  });
});
