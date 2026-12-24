import { describe, expect, it } from "vitest";
import { BLOCKED_PORTS } from "./free-port.ts";

describe("the ports a started core never gets", () => {
  it("are those fetch refuses without a connection", async () => {
    const refusedBy = async (port: number) => {
      const error: unknown = await fetch(`http://127.0.0.1:${port}/`).catch((reason: unknown) => reason);
      return error instanceof Error && error.cause instanceof Error ? error.cause.message : "";
    };
    for (const port of BLOCKED_PORTS) expect([port, await refusedBy(port)]).toEqual([port, "bad port"]);
  });
});
