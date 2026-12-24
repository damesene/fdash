import {
  API_PREFIX,
  API_VERSION,
  API_VERSION_HEADER,
  BUILD_VERSION_HEADER,
  CSRF_HEADER,
  MAX_PLAN_SOURCES,
} from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { TEST_VERSION, useTestedCore } from "../harness/core.ts";
import { CSRF, change, inMedia, rawRequest, refusal } from "../harness/requests.ts";

const NEW_FOLDER = { parent: inMedia(), name: "new" };

describe("rules of every request", () => {
  const core = useTestedCore();

  it("names the API and the build in every answer, errors included", async () => {
    for (const path of ["/health", "/roots", "/nope", "/plans/unknown"]) {
      const { headers } = await core().request(path);
      expect(headers.get(API_VERSION_HEADER), path).toBe(API_VERSION);
      expect(headers.get(BUILD_VERSION_HEADER), path).toBe(TEST_VERSION);
    }
  });

  it("gives an answer without a policy of its own one that allows nothing", async () => {
    for (const path of ["/health", "/nope"]) {
      const { headers } = await core().request(path);
      const policy = headers.get("content-security-policy");
      expect(policy, path).toMatch(/default-src 'none'.*frame-ancestors 'none'/);
    }
  });

  it("answers unknown routes and methods with the error body", async () => {
    await refusal(await core().request("/nope"), 404, "NOT_FOUND");
    await refusal(await core().request("/health/"), 404, "NOT_FOUND");
    await refusal(await change(core(), "PUT", "/health"), 404, "NOT_FOUND");
    await refusal(await fetch(`${core().origin}/API/v1/health`), 404, "NOT_FOUND");
  });

  it("answers HEAD like GET, without the body", async () => {
    const [head, get] = [
      await core().request("/health", { method: "HEAD" }),
      await core().request("/health"),
    ];
    expect(head.status).toBe(200);
    expect(await head.text()).toBe("");
    expect(head.headers.get("content-length")).toBe(String((await get.arrayBuffer()).byteLength));
  });

  it("understands a target with the whole address", async () => {
    const answer = await rawRequest(core(), "GET", `${core().origin}${API_PREFIX}/health`);
    expect(answer.status).toBe(200);
  });

  it("refuses a parameter or a query that is not of the contract", async () => {
    await refusal(await core().request("/plans/a.b"), 400, "VALIDATION_ERROR");
    await refusal(await core().request("/plans/"), 400, "VALIDATION_ERROR");
    await refusal(await core().request("/fs/list"), 400, "VALIDATION_ERROR");
    await refusal(await core().request("/jobs?status=nope"), 400, "VALIDATION_ERROR");
    await refusal(await core().request("/fs/list?path=%ff"), 400, "VALIDATION_ERROR");
  });
});

describe("requests that change something", () => {
  const core = useTestedCore();

  it("need the CSRF header, once", async () => {
    const json = { "content-type": "application/json" };
    const body = JSON.stringify(NEW_FOLDER);
    const without = await core().request("/plans/mkdir", { method: "POST", headers: json, body });
    await refusal(without, 403, "PERMISSION_DENIED");
    const wrong = await change(core(), "POST", "/plans/mkdir", NEW_FOLDER, { [CSRF_HEADER]: "0" });
    await refusal(wrong, 403, "PERMISSION_DENIED");
    const twice = { ...json, [CSRF_HEADER]: ["1", "1"] };
    const repeated = await rawRequest(core(), "POST", `${API_PREFIX}/plans/mkdir`, twice, body);
    expect(repeated.status).toBe(403);
  });

  it("need it also where there is no route, and before the body is looked at", async () => {
    await refusal(await core().request("/nope", { method: "POST" }), 403, "PERMISSION_DENIED");
    const broken = await core().request("/plans/mkdir", { method: "POST", body: "{" });
    await refusal(broken, 403, "PERMISSION_DENIED");
  });

  it("come from the server's own origin, or name none", async () => {
    const plan = (origin: string) => change(core(), "POST", "/plans/mkdir", NEW_FOLDER, { origin });
    expect((await change(core(), "POST", "/plans/mkdir", NEW_FOLDER)).status).toBe(200);
    expect((await plan(core().origin)).status).toBe(200);
    await refusal(await plan("https://evil.example"), 403, "PERMISSION_DENIED");
    await refusal(await plan("null"), 403, "PERMISSION_DENIED");
    await refusal(await plan("not an origin"), 403, "PERMISSION_DENIED");
  });

  it("have the JSON body of the contract", async () => {
    const send = (body: string, type = "application/json") =>
      core().request("/plans/mkdir", { method: "POST", headers: { ...CSRF, "content-type": type }, body });
    const error = await refusal(await change(core(), "POST", "/plans/mkdir", {}), 400, "VALIDATION_ERROR");
    expect(error.details).toMatchObject({ issues: [{ path: "parent" }, { path: "name" }] });
    await refusal(await send("{"), 400, "VALIDATION_ERROR");
    await refusal(await send(""), 400, "VALIDATION_ERROR");
    await refusal(await send(JSON.stringify(NEW_FOLDER), "text/plain"), 400, "VALIDATION_ERROR");
    await refusal(await change(core(), "POST", "/plans/mkdir"), 400, "VALIDATION_ERROR");
  });

  it("may have 1 MiB of JSON, more only where the contract says so", async () => {
    // Refused by its announced length: whoever sends it all may find the connection closed.
    const headers = { ...CSRF, "content-type": "application/json", "content-length": 1024 * 1024 + 1 };
    const refused = await rawRequest(core(), "POST", `${API_PREFIX}/plans/mkdir`, headers);
    expect([refused.status, JSON.parse(refused.body)]).toMatchObject([
      400,
      { error: { code: "VALIDATION_ERROR" } },
    ]);
    const folders = { parent: inMedia(), folders: [["new"]], padding: "x".repeat(1024 * 1024) };
    expect((await change(core(), "POST", "/plans/folders", folders)).status).toBe(200);
    // Long enough for every file of a large folder, by its name.
    const gone = Array.from({ length: 20_000 }, (_, index) => inMedia("many", `file-${index}.txt`));
    const transfer = { kind: "copy", sources: gone, targetDir: inMedia(), conflictPolicy: "ask" };
    expect(JSON.stringify(transfer).length).toBeGreaterThan(1024 * 1024);
    await refusal(await change(core(), "POST", "/plans/transfer", transfer), 404, "NOT_FOUND");
    await refusal(await change(core(), "POST", "/plans/delete", { paths: gone }), 404, "NOT_FOUND");
    const tooMany = Array.from({ length: MAX_PLAN_SOURCES + 1 }, () => inMedia("a"));
    const { details } = await refusal(
      await change(core(), "POST", "/plans/delete", { paths: tooMany }),
      400,
      "VALIDATION_ERROR",
    );
    expect(details).toMatchObject({ issues: [{ path: "paths" }] });
  });
});

describe("a server with a public address", () => {
  const core = useTestedCore({ env: { FDASH_PUBLIC_URL: "https://files.example" } });

  it("compares the origin with it and not with the host", async () => {
    const plan = (origin: string) => change(core(), "POST", "/plans/mkdir", NEW_FOLDER, { origin });
    expect((await plan("https://files.example")).status).toBe(200);
    await refusal(await plan(core().origin), 403, "PERMISSION_DENIED");
    await refusal(await plan("http://files.example"), 403, "PERMISSION_DENIED");
  });
});
