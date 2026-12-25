import { pluginRuntime } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { type IncomingBinaryStream, StreamAbortedError } from "./link/message-transport.ts";
import { PluginBytes } from "./plugin-bytes.ts";

/** The code plugin code hears when a stream it reads ends with `error`. */
async function codeAfter(error: Error): Promise<string> {
  let arrive: (stream: IncomingBinaryStream) => void = () => undefined;
  const link = {
    openStream: () => {
      throw new Error("no streams in this test");
    },
    onStream: (listener: typeof arrive) => {
      arrive = listener;
    },
  };
  const bytes = new PluginBytes(
    link,
    () => undefined,
    (code) => {
      throw new Error(code);
    },
  );
  arrive({
    id: 1,
    cancel: () => undefined,
    // biome-ignore lint/correctness/useYield: the stream fails before its first bytes.
    async *[Symbol.asyncIterator]() {
      throw error;
    },
  });
  return bytes.read(1, 10).then(
    () => "read",
    (failure: Error) => failure.message,
  );
}

describe("PluginBytes", () => {
  it("tells why a stream failed by the place of the code in the WIT", async () => {
    for (const [index, code] of pluginRuntime.ErrorCodeSchema.options.entries())
      expect(await codeAfter(new StreamAbortedError(index + 1))).toBe(code);
  });

  it("takes a failure without a reason, or with one it does not know, as an I/O error", async () => {
    for (const error of [new StreamAbortedError(0), new StreamAbortedError(255), new Error("gone")])
      expect(await codeAfter(error)).toBe("ioError");
  });
});
