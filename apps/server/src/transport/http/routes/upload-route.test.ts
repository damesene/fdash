import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  AllowAllAccessPolicy,
  LocalRootRegistry,
  SingleUserIdentityProvider,
  SystemClock,
} from "@fdash/adapters-node";
import {
  InMemoryBookmarkRepository,
  InMemoryTabSetRepository,
  InMemoryUserDataStore,
  InMemoryUserSettingsRepository,
  RecordingLogger,
} from "@fdash/application/testing";
import { CSRF_HEADER, encodeQuery, IDEMPOTENCY_KEY_HEADER } from "@fdash/contracts";
import { domainError, err } from "@fdash/domain";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Core, createCore } from "../../../core/bootstrap.ts";
import { jobTestDeps } from "../../../test-support/job-test-deps.ts";
import { createTempDir, type TempDir } from "../../../test-support/temp-dir.ts";
import { createHttpServer } from "../create-http-server.ts";

// R-B4 at the route (M4 review M4-16): concurrent `PUT /fs/upload` under one idempotency key
// against an upload that fails, through the real route and `IdempotencyCache`.

describe("PUT /fs/upload under one idempotency key", () => {
  let temp: TempDir;
  let media: string;
  let app: FastifyInstance;
  /** While set, every upload fails after a short wait, as a full disk would. */
  let failing = true;
  const attempts: string[] = [];

  beforeAll(async () => {
    temp = createTempDir("upload-route");
    media = join(temp.path, "media");
    mkdirSync(join(media, "docs"), { recursive: true });
    const core = createCore({
      roots: new LocalRootRegistry([{ id: "media", path: media, writable: true }]),
      identity: new SingleUserIdentityProvider(),
      access: new AllowAllAccessPolicy(),
      logger: new RecordingLogger(),
      clock: new SystemClock(),
      settings: new InMemoryUserSettingsRepository(),
      tabSets: new InMemoryTabSetRepository(),
      bookmarks: new InMemoryBookmarkRepository(),
      userData: new InMemoryUserDataStore([]),
      ...jobTestDeps(new SystemClock()),
    });
    const real = core.useCases.uploadFile;
    const uploadFile: typeof real = Object.assign(Object.create(real) as typeof real, {
      execute: async (...args: Parameters<typeof real.execute>) => {
        if (!failing) return real.execute(...args);
        const attempt = `attempt ${attempts.length + 1}`;
        attempts.push(attempt);
        await new Promise((resolve) => setTimeout(resolve, 30));
        return err(domainError("NO_SPACE", attempt));
      },
    });
    const wrapped: Core = { ...core, useCases: { ...core.useCases, uploadFile } };
    app = await createHttpServer(wrapped, { publicUrl: null, version: "test", osPaths: [media] });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    temp.remove();
  });

  const put = (body: string) =>
    app.inject({
      method: "PUT",
      url: `/api/v1/fs/upload${encodeQuery({ dir: "/media/docs", name: "x.txt" })}`,
      payload: body,
      headers: {
        [CSRF_HEADER]: "1",
        [IDEMPOTENCY_KEY_HEADER]: "upload-key-1",
        "content-type": "application/octet-stream",
      },
    });

  it("lets every waiting request try its own body after a failure, and remembers no failure", async () => {
    const answers = await Promise.all([put("one"), put("two"), put("three")]);
    // Each request answered a failure of its own attempt: none replayed another's, none hung.
    expect(answers.map((answer) => answer.statusCode)).toEqual([507, 507, 507]);
    const messages = answers.map(
      (answer) => answer.json<{ error: { code: string; message: string } }>().error,
    );
    expect(messages.every((error) => error.code === "NO_SPACE")).toBe(true);
    expect(new Set(messages.map((error) => error.message)).size).toBe(3);
    expect(attempts).toEqual(["attempt 1", "attempt 2", "attempt 3"]);

    // The failures were not remembered: a retry with the same key writes the file.
    failing = false;
    const retry = await put("four");
    expect(retry.statusCode).toBe(200);
    expect(readFileSync(join(media, "docs", "x.txt"), "utf8")).toBe("four");
    // Now the success is remembered: the same key answers it again without writing.
    const again = await put("five");
    expect(again.statusCode).toBe(200);
    expect(readFileSync(join(media, "docs", "x.txt"), "utf8")).toBe("four");
  });
});
