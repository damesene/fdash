import { domainError } from "@fdash/domain";
import { describe, expect, it } from "vitest";
import { toApiError } from "./error-mapping.ts";

describe("toApiError", () => {
  const osPaths = ["/srv/media", "/srv/media/archive", "/"];

  it("never lets configured OS root paths or os* keys reach the client", () => {
    const error = domainError("IO_ERROR", "EACCES: permission denied, open '/srv/media/archive/a.txt'", {
      reason: "EACCES",
      osPath: "/srv/media/a.txt",
      os_path: "/srv/media/b.txt",
      path: "media:/a.txt",
      nested: { cause: "stat /srv/media/x failed", list: ["/srv/media/y", 3] },
    });
    const body = toApiError(error, osPaths);
    const text = JSON.stringify(body);
    expect(text).not.toContain("/srv/media");
    expect(body.error.message).toBe("EACCES: permission denied, open '<root>/a.txt'");
    expect(body.error.details).toEqual({
      reason: "EACCES",
      path: "media:/a.txt",
      nested: { cause: "stat <root>/x failed", list: ["<root>/y", 3] },
    });
  });

  it("keeps details unchanged when they hold no OS paths", () => {
    const error = domainError("NOT_FOUND", "Entry not found", { path: "media:/a", oscillation: 1 });
    expect(toApiError(error, osPaths)).toEqual({
      error: { code: "NOT_FOUND", message: "Entry not found", details: { path: "media:/a", oscillation: 1 } },
    });
  });

  it("never puts lone surrogates into an error body", () => {
    const body = toApiError(
      domainError("VALIDATION_ERROR", "Bad \uD83D name", { path: "a\uDCFF", list: ["\uDFFF"] }),
    );
    expect(JSON.stringify(body).isWellFormed()).toBe(true);
    expect(body.error.message).toBe("Bad \\uD83D name");
    expect(body.error.details).toEqual({ path: "a\\xFF", list: ["\\uDFFF"] });
  });
});
