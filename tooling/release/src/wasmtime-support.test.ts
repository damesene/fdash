import { describe, expect, it } from "vitest";
import { lockedVersion, wasmtimeSupport } from "./wasmtime-support.ts";

const support = (version: string, released: string, now: string) =>
  wasmtimeSupport(version, new Date(released), new Date(now));

describe("the support of a wasmtime release", () => {
  it("ends two months after the release of its major version", () => {
    const released = "2026-12-21T01:38:27Z";
    expect(support("52.0.1", released, "2026-12-24T00:00:00Z")).toEqual({
      state: "supported",
      end: "2027-02-21",
    });
    expect(support("52.0.1", released, "2027-02-10T00:00:00Z").state).toBe("endsSoon");
    expect(support("52.0.1", released, "2027-02-22T00:00:00Z").state).toBe("ended");
  });

  it("lasts 24 months for every twelfth", () => {
    const released = "2027-08-20T12:00:00Z";
    expect(support("60.0.0", released, "2028-08-20T00:00:00Z")).toEqual({
      state: "supported",
      end: "2029-08-20",
    });
  });

  it("ends within a month that lacks the day", () => {
    expect(support("53.0.0", "2026-12-31T00:00:00Z", "2027-01-01T00:00:00Z").end).toBe("2027-02-28");
  });
});

describe("the locked version", () => {
  const lock = `[[package]]
name = "wasmtime"
version = "48.0.12"

[[package]]
name = "wasmtime-environ"
version = "99.0.0"

[[package]]
name = "wasmtime"
version = "52.0.1"
`;

  it("is that of the crate itself, the highest of several", () => {
    expect(lockedVersion(lock, "wasmtime")).toBe("52.0.1");
    expect(lockedVersion(lock.replaceAll("\n", "\r\n"), "wasmtime")).toBe("52.0.1");
    expect(lockedVersion(lock, "tokio")).toBeUndefined();
  });
});
