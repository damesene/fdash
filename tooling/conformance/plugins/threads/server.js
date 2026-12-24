// Asks for worker threads and tells in the placeholder of a rendition whether Node allows them, whether the
// core offered them, and whether one starts.

const starts = async () => {
  try {
    const { Worker } = await import("node:worker_threads");
    const worker = new Worker("0", { eval: true });
    await new Promise((resolve, reject) => worker.once("exit", resolve).once("error", reject));
    return true;
  } catch {
    return false;
  }
};

// biome-ignore lint/style/noDefaultExport: the plugin host loads the default export.
export default {
  create(host) {
    let offered = false;
    return {
      lifecycle: {
        hello(hello) {
          offered = hello.capabilities.includes("wasm.threads");
          return { sdkVersion: "0.5.0", requires: ["renditions"], uses: ["wasm.threads"] };
        },
        activate: () => undefined,
        deactivate: () => undefined,
      },
      renditions: {
        async render(call) {
          const allowed = process.permission.has("worker");
          const value = `allowed=${allowed} offered=${offered} started=${await starts()}`;
          const stream = await host.bytes.open(call.id);
          // The core takes the bytes only once it has the stream.
          void host.bytes.write(stream, new Uint8Array([1, 2, 3])).then(() => host.bytes.finish(stream));
          return {
            format: "png",
            width: 1,
            height: 1,
            placeholder: { format: "test", value },
            bytes: stream,
          };
        },
      },
    };
  },
};
