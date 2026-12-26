import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { SCREEN_LIMITS } from "@fdash-app/contracts";
import { expect, it } from "vitest";

const SESSIONS = "../../../rust/crates/application/src/screens/sessions.rs";

it("the core takes updates of screens as large as the contract says", () => {
  const source = readFileSync(fileURLToPath(new URL(SESSIONS, import.meta.url)), "utf8");
  const [, factors = ""] = /MAX_SCREEN_UPDATE_BYTES: usize = ([\d_ *]+);/.exec(source) ?? [];
  const bytes = factors.split("*").reduce((all, factor) => all * Number(factor.replaceAll("_", "")), 1);
  expect(bytes).toBe(SCREEN_LIMITS.updateBytes);
});
