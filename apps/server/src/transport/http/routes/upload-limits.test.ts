import { mkdirSync, readdirSync } from "node:fs";
import { request as httpRequest, type IncomingMessage } from "node:http";
import { connect } from "node:net";
import { join } from "node:path";
import {
  AllowAllAccessPolicy,
  LocalRootRegistry,
  SingleUserIdentityProvider,
  SystemClock,
} from "@fdash-app/adapters-node";
import {
  InMemoryUserDataStore,
  InMemoryUserSettingsRepository,
  RecordingLogger,
} from "@fdash-app/application/testing";
import { CSRF_HEADER, encodeQuery, type JobDto } from "@fdash-app/contracts";
import { createCore } from "@fdash-app/core-api";
import type { FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { jobTestDeps } from "../../../test-support/job-test-deps.ts";
import { createTempDir, type TempDir } from "../../../test-support/temp-dir.ts";
import { createHttpServer } from "../create-http-server.ts";
import { REFUSED_BODY_DRAIN_BYTES } from "../drain-body.ts";

/** The limit of this server's uploads (`uploads.maxFileMegabytes`, in bytes). */
const LIMIT = 1000;

/**
 * Security tests of uploads (brief 15.2, m6-plan item 10): bodies over the limit, a length that
 * differs from what was announced, and names that try to leave the folder. Whatever the client
 * sends, nothing is left behind: no file, no temporary file.
 */
describe("upload limits and hostile uploads", () => {
  let temp: TempDir;
  let media: string;
  let app: FastifyInstance;

  beforeEach(async () => {
    temp = createTempDir("upload-limits");
    media = join(temp.path, "media");
    mkdirSync(join(media, "in"), { recursive: true });
    const clock = new SystemClock();
    const deps = jobTestDeps(clock);
    const core = createCore({
      roots: new LocalRootRegistry([{ id: "media", path: media, writable: true }]),
      identity: new SingleUserIdentityProvider(),
      access: new AllowAllAccessPolicy(),
      logger: new RecordingLogger(),
      clock,
      settings: new InMemoryUserSettingsRepository(),
      userData: new InMemoryUserDataStore([]),
      ...deps,
      limits: { ...deps.limits, maxUploadBytes: LIMIT },
    });
    app = await createHttpServer(core, { publicUrl: null, version: "test", osPaths: [media] });
    await app.listen({ host: "127.0.0.1", port: 0 });
  });

  afterEach(async () => {
    await app.close();
    temp.remove();
  });

  /** Everything below the root, so a test sees any file or temporary file left anywhere. */
  const everything = () => readdirSync(temp.path, { recursive: true }).map(String).sort();
  const nothingWritten = () => expect(everything()).toEqual(["media", join("media", "in")]);

  const port = () => {
    const address = app.server.address();
    if (address === null || typeof address === "string") throw new Error("No port");
    return address.port;
  };

  /**
   * A raw request whose headers say what the test wants, the body written by the test. Answers
   * the response (or the error that closed the connection) and the request.
   */
  const raw = (method: string, path: string, headers: Record<string, string>) => {
    const request = httpRequest({
      host: "127.0.0.1",
      port: port(),
      method,
      path,
      headers: { [CSRF_HEADER]: "1", "content-type": "application/octet-stream", ...headers },
    });
    const answered = new Promise<{ status: number; body: string } | { closed: true }>((resolve) => {
      request.on("response", (response: IncomingMessage) => {
        let body = "";
        response.on("data", (chunk: Buffer) => {
          body += chunk.toString();
        });
        response.on("end", () => resolve({ status: response.statusCode ?? 0, body }));
      });
      request.on("error", () => resolve({ closed: true }));
    });
    return { request, answered };
  };

  /** Sends `chunks` as a chunked body (no `Content-Length`), as a streaming client does. */
  const chunked = async (path: string, chunks: readonly Buffer[]) => {
    const { request, answered } = raw("PUT", path, { "transfer-encoding": "chunked" });
    request.on("error", () => undefined);
    for (const chunk of chunks) request.write(chunk);
    request.end();
    const answer = await answered;
    if (!("status" in answer)) throw new Error("The connection closed without an answer");
    return { status: answer.status, json: () => JSON.parse(answer.body) as unknown };
  };

  const uploadUrl = (name: string, dir = "/media/in") => `/api/v1/fs/upload${encodeQuery({ dir, name })}`;

  describe("PUT /fs/upload", () => {
    it("refuses a body announced larger than the limit before reading it, writing nothing", async () => {
      const { request, answered } = raw("PUT", uploadUrl("big.bin"), { "content-length": String(LIMIT + 1) });
      // Only the first byte comes: the answer must not wait for the rest.
      request.write("x");
      const answer = await answered;
      request.destroy();
      expect(answer).toMatchObject({ status: 400 });
      expect(JSON.parse((answer as { body: string }).body)).toMatchObject({
        error: { code: "VALIDATION_ERROR", details: { reason: "tooLarge", maxBytes: LIMIT } },
      });
      nothingWritten();
    });

    it("cuts off a body without a length where it passes the limit and removes the partial file", async () => {
      const chunks = Array.from({ length: 20 }, () => Buffer.alloc(100, 120));
      const response = await chunked(uploadUrl("chunked.bin"), chunks);
      expect(response.status).toBe(400);
      expect(response.json()).toMatchObject({ error: { details: { reason: "tooLarge", maxBytes: LIMIT } } });
      nothingWritten();
    });

    it("reads a refused body only up to a bound, then closes the connection", async () => {
      const total = 8 * REFUSED_BODY_DRAIN_BYTES;
      // A plain socket: once Node's HTTP client has its answer it may stop reporting that more can be
      // sent (seen on Windows), and the flood would stall in the client.
      const socket = connect({ host: "127.0.0.1", port: port() });
      let answer = "";
      socket.on("data", (data) => {
        answer += data.toString();
      });
      socket.on("error", () => undefined);
      const closed = new Promise<void>((resolve) => socket.once("close", () => resolve()));
      socket.write(
        `PUT ${uploadUrl("flood.bin")} HTTP/1.1\r\nHost: 127.0.0.1\r\n${CSRF_HEADER}: 1\r\n` +
          `Content-Type: application/octet-stream\r\nContent-Length: ${total}\r\n\r\n`,
      );
      let sent = 0;
      const chunk = Buffer.alloc(64 * 1024, 120);
      while (sent < total && !socket.destroyed) {
        sent += chunk.length;
        if (!socket.write(chunk)) {
          await Promise.race([closed, new Promise((resolve) => socket.once("drain", resolve))]);
        }
      }
      // The refusal was answered; the server stopped reading long before the announced length. (A
      // reset connection may lose the answer on its way.)
      await closed;
      if (answer !== "") expect(answer).toMatch(/^HTTP\/1\.1 400 /);
      expect(sent).toBeLessThan(total);
      nothingWritten();
    });

    it("refuses names and folders that would leave the folder or the root", async () => {
      const put = (dir: string, name: string) =>
        app.inject({
          method: "PUT",
          url: `/api/v1/fs/upload${encodeQuery({ dir, name })}`,
          headers: { [CSRF_HEADER]: "1", "content-type": "application/octet-stream" },
          payload: "x",
        });
      for (const name of ["..", ".", "", "../x", "a/b", "..%2Fx", "%2e%2e", "a\u0000b"]) {
        const response = await put("/media/in", name);
        expect(response.statusCode, name).toBeGreaterThanOrEqual(400);
        expect(response.statusCode, name).toBeLessThan(500);
      }
      for (const dir of ["/media/in/..", "/media/../..", "/media/in/%2e%2e", "/elsewhere/in"]) {
        const response = await put(dir, "x.txt");
        expect(response.statusCode, dir).toBeGreaterThanOrEqual(400);
        expect(response.statusCode, dir).toBeLessThan(500);
      }
      nothingWritten();
      const backslashes = await put("/media/in", "..\\..\\x");
      if (process.platform === "win32") {
        // A separator on Windows, which no name can hold: refused, never followed.
        expect(backslashes.statusCode).toBe(400);
        nothingWritten();
      } else {
        // An ordinary character of a name elsewhere: the file stays in the folder.
        expect(backslashes.statusCode).toBe(200);
        expect(readdirSync(join(media, "in"))).toEqual(["..\\..\\x"]);
      }
    });
  });

  describe("upload jobs", () => {
    const start = async (size: number): Promise<JobDto> => {
      const response = await app.inject({
        method: "POST",
        url: "/api/v1/jobs/upload",
        headers: { [CSRF_HEADER]: "1" },
        payload: {
          targetDir: { rootId: "media", segments: ["in"] },
          folders: [],
          files: [{ path: ["f.bin"], size }],
          conflictPolicy: "ask",
        },
      });
      const body = response.json<{ outcome: string; job: JobDto }>();
      expect(body.outcome).toBe("started");
      return body.job;
    };
    const job = async (id: string): Promise<JobDto> =>
      (await app.inject({ method: "GET", url: `/api/v1/jobs/${id}` })).json<JobDto>();

    it("refuses a file whose request length differs from its announced size, before writing", async () => {
      const started = await start(10);
      const { request, answered } = raw("PUT", `/api/v1/jobs/${started.id}/files/0`, {
        "content-length": "11",
      });
      request.write("x");
      const answer = await answered;
      request.destroy();
      expect(answer).toMatchObject({ status: 400 });
      expect(JSON.parse((answer as { body: string }).body)).toMatchObject({
        error: { code: "VALIDATION_ERROR", details: { reason: "sizeMismatch", expectedBytes: 10 } },
      });
      expect(await job(started.id)).toMatchObject({ status: "failed" });
      nothingWritten();
    });

    it("cuts off a body longer than announced, and refuses one that ends short", async () => {
      for (const sent of [11, 9]) {
        const started = await start(10);
        const response = await chunked(`/api/v1/jobs/${started.id}/files/0`, [Buffer.alloc(sent, 120)]);
        expect(response.status, `${sent} bytes`).toBe(400);
        expect(response.json()).toMatchObject({
          error: { details: { reason: "sizeMismatch", expectedBytes: 10 } },
        });
        expect(await job(started.id)).toMatchObject({ status: "failed" });
        nothingWritten();
      }
    });

    it("refuses a file announced larger than the limit, before any job", async () => {
      const response = await app.inject({
        method: "POST",
        url: "/api/v1/jobs/upload",
        headers: { [CSRF_HEADER]: "1" },
        payload: {
          targetDir: { rootId: "media", segments: ["in"] },
          folders: [],
          files: [{ path: ["f.bin"], size: LIMIT + 1 }],
          conflictPolicy: "ask",
        },
      });
      expect(response.json()).toMatchObject({ error: { details: { reason: "tooLarge", maxBytes: LIMIT } } });
      nothingWritten();
    });
  });
});
