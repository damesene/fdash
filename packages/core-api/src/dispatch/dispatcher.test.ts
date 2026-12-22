import { type RouteName, routes } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { buildApi, FILE, OS_ROOT } from "../test-support/api-fixture.ts";
import { META, PROBES, type Probe } from "../test-support/route-probes.ts";
import { toPathDto } from "../wire/path-dto.ts";
import type { ApiOutcome } from "./api-types.ts";
import { createJsonHandlers } from "./json-handlers.ts";
import { JSON_ROUTE_NAMES, STREAM_ROUTE_NAMES } from "./route-names.ts";

type Verdict = "allowed" | "denied" | "nothingVisible" | `failed: ${string}`;

function verdict(probe: Probe, outcome: ApiOutcome<unknown>): Verdict {
  if (!outcome.ok) {
    return outcome.error.error.code === "PERMISSION_DENIED"
      ? "denied"
      : `failed: ${outcome.error.error.code}`;
  }
  return probe.empty?.(outcome.value) === true ? "nothingVisible" : "allowed";
}

async function runProbe(name: RouteName, decision: "allow" | "deny") {
  const built = await buildApi({ decision });
  const probe = PROBES[name];
  const outcome = await probe.run({ api: built.api }, probe.request);
  return { verdict: verdict(probe, outcome), outcome, checks: built.access.checks.length };
}

const ROUTE_NAMES = Object.keys(routes) as RouteName[];
const CHECKED = ROUTE_NAMES.filter((name) => PROBES[name].public === undefined);
const PUBLIC = ROUTE_NAMES.filter((name) => PROBES[name].public !== undefined);

describe("core API routes", () => {
  it("serves every route of the contracts: JSON routes by handler, the rest as streams", async () => {
    expect([...JSON_ROUTE_NAMES, ...STREAM_ROUTE_NAMES].sort()).toEqual([...ROUTE_NAMES].sort());
    const { core } = await buildApi();
    const handlers = createJsonHandlers({ core, version: "test", osPaths: [] });
    expect(Object.keys(handlers).sort()).toEqual([...JSON_ROUTE_NAMES].sort());
    expect(Object.keys(PROBES).sort()).toEqual([...ROUTE_NAMES].sort());
  });
});

/**
 * A3 for the core API: every route reaches its use case's access check. Under a deny-all policy a
 * route refuses or shows nothing, and the policy was asked; under allow-all the same request is not
 * refused, so the refusal comes from the policy and not from the request.
 */
describe("access policy coverage of the core API", () => {
  it.each(CHECKED)("%s refuses or hides everything under a deny-all policy", async (name) => {
    const denied = await runProbe(name, "deny");
    expect(["denied", "nothingVisible"], JSON.stringify(denied.outcome)).toContain(denied.verdict);
    expect(denied.checks).toBeGreaterThan(0);
  });

  it.each(CHECKED)("%s is not refused under an allow-all policy", async (name) => {
    const allowed = await runProbe(name, "allow");
    expect(allowed.verdict, JSON.stringify(allowed.outcome)).not.toBe("denied");
    expect(allowed.verdict).not.toBe("nothingVisible");
  });

  it.each(PUBLIC)("%s needs no access check (its probe says why)", async (name) => {
    const denied = await runProbe(name, "deny");
    expect(denied.verdict, JSON.stringify(denied.outcome)).toBe("allowed");
    expect(denied.checks).toBe(0);
  });
});

/** Every request part a contract declares is validated before anything runs. */
describe("request validation", () => {
  const parts = ["params", "query", "body"] as const;
  const declared = ROUTE_NAMES.flatMap((name) =>
    parts.filter((part) => part in routes[name]).map((part) => [name, part] as const),
  );

  it.each(declared)("%s refuses an invalid %s before any access check", async (name, part) => {
    const { api, access } = await buildApi();
    // The probe's valid request with this one part broken; prepare alone, so nothing runs.
    const request = { ...PROBES[name].request, [part]: 42 };
    const outcome = (JSON_ROUTE_NAMES as readonly string[]).includes(name)
      ? await api.handle(name as (typeof JSON_ROUTE_NAMES)[number], request, META)
      : await api.prepare(name as (typeof STREAM_ROUTE_NAMES)[number], request, META);
    expect(outcome).toMatchObject({
      ok: false,
      error: { error: { code: "VALIDATION_ERROR", message: `Invalid request ${part}` } },
    });
    expect(outcome.ok ? [] : (outcome.error.error.details?.issues as unknown[])).not.toHaveLength(0);
    expect(access.checks).toHaveLength(0);
  });

  it("refuses a change without the revision it is based on, or with one that is not a number", async () => {
    const { api } = await buildApi();
    const save = (baseRevision?: unknown) =>
      api.handle(
        "saveUserDocument",
        {
          params: { key: "notes" },
          body: { value: ["n"] },
          ...(baseRevision === undefined ? {} : { baseRevision }),
        },
        META,
      );
    expect(await save()).toMatchObject({
      ok: false,
      error: { error: { code: "VALIDATION_ERROR", details: { reason: "ifMatchRequired" } } },
    });
    for (const invalid of ["0", -1, 1.5, '"0"']) {
      expect(await save(invalid)).toMatchObject({
        ok: false,
        error: { error: { code: "VALIDATION_ERROR" } },
      });
    }
    expect(await save(0)).toMatchObject({ ok: true, value: { revision: 1 } });
    expect(await save(0)).toMatchObject({ ok: false, error: { error: { code: "CONFLICT" } } });
  });

  it("refuses a request it cannot attribute to a caller, but answers the health check", async () => {
    const { api } = await buildApi({ identifies: false });
    expect(await api.handle("me", {}, META)).toMatchObject({
      ok: false,
      error: { error: { code: "PERMISSION_DENIED" } },
    });
    expect(await api.handle("health", {}, META)).toEqual({
      ok: true,
      value: { status: "ok", version: "test" },
    });
    expect(await api.identify(META)).toMatchObject({ ok: false });
  });
});

describe("idempotent mutations (ADR-0017)", () => {
  const draft = { body: { kind: "copy", sources: [toPathDto(FILE)] } };

  it("answers a repeated key with the first outcome and acts once", async () => {
    const { api } = await buildApi();
    const before = await api.handle("listJobs", {}, META);
    const count = (outcome: typeof before) => (outcome.ok ? outcome.value.jobs.length : -1);
    const first = await api.handle("createDraft", { ...draft, idempotencyKey: "draft-0001" }, META);
    const repeat = await api.handle("createDraft", { ...draft, idempotencyKey: "draft-0001" }, META);
    expect(first.ok).toBe(true);
    expect(repeat).toEqual(first);
    expect(count(await api.handle("listJobs", {}, META))).toBe(count(before) + 1);
    const other = await api.handle(
      "createDraft",
      { body: { kind: "cut", sources: [toPathDto(FILE)] }, idempotencyKey: "draft-0001" },
      META,
    );
    expect(other).toMatchObject({ ok: false, error: { error: { code: "CONFLICT" } } });
    expect(await api.handle("createDraft", { ...draft, idempotencyKey: "bad key" }, META)).toMatchObject({
      ok: false,
      error: { error: { code: "VALIDATION_ERROR" } },
    });
  });

  it("ignores a key on a request that changes nothing", async () => {
    const { api } = await buildApi();
    expect((await api.handle("listJobs", { idempotencyKey: "bad key" }, META)).ok).toBe(true);
  });
});

describe("error bodies", () => {
  it("redact OS root paths and log refused requests", async () => {
    const { api, logger } = await buildApi();
    const body = api.errorBody({
      code: "PERMISSION_DENIED",
      message: `EACCES ${OS_ROOT}/docs/a.txt`,
      details: { osPath: `${OS_ROOT}/docs` },
    });
    expect(body).toEqual({
      error: { code: "PERMISSION_DENIED", message: "EACCES <root>/docs/a.txt", details: {} },
    });
    expect(logger.records.some((record) => record.level === "warn")).toBe(true);
  });
});
