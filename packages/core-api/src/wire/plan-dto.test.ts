import { createHash } from "node:crypto";
import { PlanSchema } from "@fdash-app/contracts";
import { createPlan, type PlanId, unwrap, VfsPath } from "@fdash-app/domain";
import { describe, expect, it } from "vitest";
import { planFromDto, planToDto, writeFileDigest } from "./plan-dto.ts";

const at = (text: string) => unwrap(VfsPath.parseText(text));
const content = new TextEncoder().encode("<movie><title>Alien</title></movie>");
const sha256 = createHash("sha256").update(content).digest("hex");

const plan = createPlan({
  id: "plan-1" as PlanId,
  title: "Organize",
  origin: { kind: "plugin", pluginId: "movies" },
  operations: [
    { type: "mkdir", path: at("/media/Alien (1979)") },
    { type: "writeFile", path: at("/media/Alien (1979)/movie.nfo"), content },
  ],
  conflictPolicy: "skip",
});

describe("plan DTO mapping", () => {
  it("carries a writeFile operation's size and SHA-256 digest, never its content (P-13)", () => {
    const dto = planToDto(plan);
    expect(dto.operations[1]).toEqual({
      type: "writeFile",
      path: { rootId: "media", segments: ["Alien (1979)", "movie.nfo"] },
      size: content.byteLength,
      sha256,
    });
    expect(JSON.stringify(dto)).not.toContain(Buffer.from(content).toString("base64"));
    expect(PlanSchema.parse(dto)).toEqual(dto);
  });

  it("hashes a content once however often the plan is mapped", () => {
    const fresh = new Uint8Array(content);
    expect(writeFileDigest(fresh)).toBe(sha256);
    fresh[0] = 0;
    // The cached digest is for the content as the plan holds it; plans never change their content.
    expect(writeFileDigest(fresh)).toBe(sha256);
  });

  it("rebuilds the domain plan with the contents received by operation index", () => {
    const rebuilt = unwrap(planFromDto(planToDto(plan), new Map([[1, new Uint8Array(content)]])));
    expect(rebuilt.operations[1]).toEqual({
      type: "writeFile",
      path: at("/media/Alien (1979)/movie.nfo"),
      content,
    });
  });

  it.each([
    ["missing", new Map<number, Uint8Array>()],
    ["shorter", new Map([[1, content.subarray(1)]])],
    ["different", new Map([[1, new TextEncoder().encode("<movie><title>Aliens</title></movie>")]])],
    ["at another index", new Map([[0, content]])],
  ])("refuses a writeFile content that is %s as a protocol error", (_case, contents) => {
    const rebuilt = planFromDto(planToDto(plan), contents);
    expect(rebuilt.ok).toBe(false);
    expect(!rebuilt.ok && rebuilt.error.code).toBe("PROTOCOL_ERROR");
  });
});
