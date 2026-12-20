import { describe, expect, it } from "vitest";
import { createI18n } from "../../i18n/i18n.ts";
import { CoreCallError } from "../core-call.ts";
import { errorText, failureText } from "./error-text.ts";

const { t } = createI18n();

describe("error texts", () => {
  it("say a failed call by its code, never by the server's text (R-W3)", () => {
    const notFound = { kind: "api" as const, code: "NOT_FOUND" as const, message: "ENOENT: no such file" };
    expect(errorText(t, notFound)).toBe("The item does not exist (any more).");
    expect(failureText(t, new CoreCallError(notFound))).toBe("The item does not exist (any more).");
    expect(failureText(t, new CoreCallError({ kind: "network", message: "Failed to fetch" }))).toBe(
      "fdash cannot be reached; check the connection.",
    );
    // Anything else is a bug: shown as an unexpected answer, without its own text.
    expect(failureText(t, new Error("TypeError: x is undefined"))).toBe(
      "fdash answered something unexpected; reload the page.",
    );
  });
});
