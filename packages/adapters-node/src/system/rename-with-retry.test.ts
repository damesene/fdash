import { describe, expect, it } from "vitest";
import { renameWithRetry } from "./rename-with-retry.ts";

function failing(codes: readonly string[]) {
  const calls: string[] = [];
  const delays: number[] = [];
  let index = 0;
  return {
    calls,
    delays,
    options: (platform: NodeJS.Platform) => ({
      platform,
      rename: (from: string, to: string) => {
        calls.push(`${from}>${to}`);
        const code = codes[index++];
        return code === undefined
          ? Promise.resolve()
          : Promise.reject(Object.assign(new Error(code), { code }));
      },
      sleep: (ms: number) => {
        delays.push(ms);
        return Promise.resolve();
      },
    }),
  };
}

describe("renameWithRetry", () => {
  it("retries a rename Windows refuses while a file is open", async () => {
    const run = failing(["EPERM", "EBUSY", "EACCES"]);
    await renameWithRetry("a", "b", run.options("win32"));
    expect(run.calls).toHaveLength(4);
    expect(run.delays).toEqual([20, 40, 80]);
  });

  it("gives up with the last error", async () => {
    const run = failing(Array.from({ length: 10 }, () => "EPERM"));
    await expect(renameWithRetry("a", "b", run.options("win32"))).rejects.toMatchObject({ code: "EPERM" });
    expect(run.calls).toHaveLength(8);
  });

  it("never retries other errors or on POSIX", async () => {
    const missing = failing(["ENOENT"]);
    await expect(renameWithRetry("a", "b", missing.options("win32"))).rejects.toMatchObject({
      code: "ENOENT",
    });
    expect(missing.calls).toHaveLength(1);
    const posix = failing(["EPERM"]);
    await expect(renameWithRetry("a", "b", posix.options("linux"))).rejects.toMatchObject({ code: "EPERM" });
    expect(posix.calls).toHaveLength(1);
  });
});
