import { pluginRuntime } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { errorCodeOf, pluginError } from "./plugin-error.ts";

describe("errorCodeOf", () => {
  it("answers every code of the interface", () => {
    for (const code of pluginRuntime.ErrorCodeSchema.options)
      expect(errorCodeOf(pluginError(code, "no"))).toBe(code);
  });

  it("takes a code it does not know as an I/O error, and what has none as no error of fdash", () => {
    expect(errorCodeOf(Object.assign(new Error("no"), { code: "melted" }))).toBe("ioError");
    expect(errorCodeOf(new TypeError("no"))).toBeUndefined();
    expect(errorCodeOf(undefined)).toBeUndefined();
  });
});
