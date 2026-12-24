import { HealthResponseSchema } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { TEST_VERSION, useTestedCore } from "../harness/core.ts";

describe("health", () => {
  const core = useTestedCore();

  it("answers that the core is well and which version it is", async () => {
    const response = await core().request("/health");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toMatch(/^application\/json\b/);
    expect(HealthResponseSchema.strict().parse(await response.json())).toEqual({
      status: "ok",
      version: TEST_VERSION,
    });
  });

  // Windows has no signal that asks a process without a console to end: the harness kills it there.
  it.skipIf(process.platform === "win32")("ends with code 0 when it is asked to", async () => {
    expect(await core().stop()).toBe(0);
  });
});
