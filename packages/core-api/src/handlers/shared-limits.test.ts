import {
  MAX_FILE_HINTS as CORE_MAX_FILE_HINTS,
  RENDITION_TOKEN_LIFE_MS as CORE_TOKEN_LIFE_MS,
  RENDITION_TOKEN_STEP_MS as CORE_TOKEN_STEP_MS,
} from "@fdash-app/application";
import { MAX_FILE_HINTS, RENDITION_TOKEN_LIFE_MS, RENDITION_TOKEN_STEP_MS } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";

/**
 * Limits the application and the contracts both declare (the application may not import the
 * contracts): core-api sees both and keeps them equal, so a request the contract accepts is never
 * refused by the use case.
 */
describe("limits shared by the contracts and the use cases", () => {
  it("allow as many hint items in a request as the contract does", () => {
    expect(CORE_MAX_FILE_HINTS).toBe(MAX_FILE_HINTS);
  });

  it("give rendition tokens the life and step the contract tells clients", () => {
    expect([CORE_TOKEN_LIFE_MS, CORE_TOKEN_STEP_MS]).toEqual([
      RENDITION_TOKEN_LIFE_MS,
      RENDITION_TOKEN_STEP_MS,
    ]);
  });
});
