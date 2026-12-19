import { RootSchema } from "@fdash/contracts";
import { type ProviderId, type RootId, unwrap, VfsPath } from "@fdash/domain";
import { describe, expect, it } from "vitest";
import { toRootDto } from "./mappers.ts";

const capabilities = {
  writable: false,
  caseSensitive: true,
  supportsSymlinks: false,
  supportsPosixPermissions: false,
};

describe("toRootDto", () => {
  it("maps a configured root without mount details", () => {
    expect(toRootDto({ id: "media" as RootId, label: "Media", capabilities })).toEqual({
      id: "media",
      label: "Media",
      capabilities,
    });
  });

  it("maps a mounted root with its source path and provider, valid against the contract", () => {
    const source = unwrap(VfsPath.parseWire("media:/a.zip"));
    const dto = toRootDto({
      id: "media:/a.zip//acme-zip.zip" as RootId,
      label: "a.zip",
      capabilities,
      mount: { source, providerId: "acme-zip.zip" as ProviderId },
    });
    expect(dto.mount).toEqual({ source: "media:/a.zip", providerId: "acme-zip.zip" });
    expect(RootSchema.safeParse(dto).success).toBe(true);
  });
});
