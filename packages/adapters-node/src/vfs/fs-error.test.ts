import { describe, expect, it } from "vitest";
import { createError, fsError } from "./fs-error.ts";

const failure = (code: string) => Object.assign(new Error(code), { code });

describe("fsError and createError", () => {
  it("maps names the filesystem cannot store to INVALID_NAME, EINVAL only when creating (G45)", () => {
    expect(fsError(failure("EILSEQ"), "media:/a").code).toBe("INVALID_NAME");
    expect(fsError(failure("ENAMETOOLONG"), "media:/a").code).toBe("INVALID_NAME");
    expect(fsError(failure("EINVAL"), "media:/a").code).toBe("IO_ERROR");
    expect(createError(failure("EINVAL"), "media:/a:b")).toMatchObject({
      code: "INVALID_NAME",
      details: { path: "media:/a:b" },
    });
    expect(createError(failure("EEXIST"), "media:/a").code).toBe("ALREADY_EXISTS");
  });
});
