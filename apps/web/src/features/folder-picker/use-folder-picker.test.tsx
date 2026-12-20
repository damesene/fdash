// @vitest-environment happy-dom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { useFolderPicker } from "./use-folder-picker.ts";

afterEach(cleanup);

const dst = { rootId: "work", segments: ["dst"] };
const request = { title: "Copy to folder", canChoose: () => true };

describe("useFolderPicker", () => {
  it("resolves to the folder chosen, and closes", async () => {
    const { result } = renderHook(() => useFolderPicker());
    let chosen: Promise<unknown> = Promise.resolve();
    act(() => {
      chosen = result.current.pick(request);
    });
    expect(result.current.request?.title).toBe("Copy to folder");
    act(() => result.current.finish(dst));
    await expect(chosen).resolves.toEqual(dst);
    expect(result.current.request).toBeNull();
  });

  it("resolves to null when cancelled or replaced by another picker", async () => {
    const { result } = renderHook(() => useFolderPicker());
    let first: Promise<unknown> = Promise.resolve();
    let second: Promise<unknown> = Promise.resolve();
    act(() => {
      first = result.current.pick(request);
    });
    act(() => {
      second = result.current.pick({ ...request, title: "Move to folder" });
    });
    await expect(first).resolves.toBeNull();
    expect(result.current.request?.title).toBe("Move to folder");
    act(() => result.current.finish(null));
    await expect(second).resolves.toBeNull();
  });
});
