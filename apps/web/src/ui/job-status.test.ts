import type { JobDto } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { createI18n } from "../i18n/i18n.ts";
import { statusText } from "./job-status.ts";

const { t } = createI18n();

const queued: JobDto = {
  id: "j1",
  kind: "plan",
  status: "queued",
  label: { kind: "copy", items: { names: ["a.txt"], count: 1 } },
  progress: { phase: "scanning", bytesDone: 0, itemsDone: 0 },
  createdAt: 1,
  attempt: 1,
};

describe("statusText", () => {
  it("says a queued job waits for the application restart while one is scheduled (brief 11.11)", () => {
    expect(statusText(t, queued)).toBe("Queued");
    expect(statusText(t, { ...queued, holdReason: "restart" })).toBe("Waiting for application restart");
  });
});
