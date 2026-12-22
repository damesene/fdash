import { describe, expect, it } from "vitest";
import { checkUserDataValue } from "../../user-data/user-data-registry.ts";
import { FOLDER_DOWNLOAD_DATA } from "./index.ts";

const check = (value: unknown) => checkUserDataValue(FOLDER_DOWNLOAD_DATA, value, 1024 * 1024).ok;

describe("the folder download declaration", () => {
  it("keeps the default format, a plugin's operation, or none", () => {
    expect(FOLDER_DOWNLOAD_DATA.empty).toEqual({ defaultFormat: null });
    expect(check({ defaultFormat: null })).toBe(true);
    expect(check({ defaultFormat: { pluginId: "archive-zip", operationId: "pack" } })).toBe(true);
  });

  it("refuses an invalid plugin id, an empty operation and unknown fields", () => {
    expect(check({ defaultFormat: { pluginId: "Not An Id", operationId: "pack" } })).toBe(false);
    expect(check({ defaultFormat: { pluginId: "archive-zip", operationId: "" } })).toBe(false);
    expect(check({ defaultFormat: null, extra: 1 })).toBe(false);
  });
});
