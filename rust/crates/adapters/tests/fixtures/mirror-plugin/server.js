// A VFS provider for the tests with today's plugin host (../../link/plugin_host.rs and
// ../../pools/plugin_hosts/real_host.rs): every file it opens is a folder with one file, whose content
// is the opened file itself, read from the core while it is sent back. Its commands try what a host may.
// biome-ignore lint/style/noDefaultExport: the plugin host loads the default export.
export default {
  create(host) {
    const sizes = new Map();
    const name = { tag: "text", val: "copy" };
    /** As many moves as a selection of fdash may have, between folders `depth` deep. */
    const largePlan = (depth) => {
      const segment = { tag: "text", val: "a name of thirty-nine characters or so." };
      const path = (rootId) => ({ rootId, mounts: [], segments: Array(depth).fill(segment) });
      const move = { tag: "move", val: { from: path("a"), to: path("b") } };
      const operations = Array(50_000).fill(move);
      return { tag: "submitPlan", val: { title: "Move everything", operations, conflictPolicy: "skip" } };
    };
    return {
      lifecycle: {
        hello: () => ({ sdkVersion: "0.1.0", requires: ["vfs.provider"], uses: [] }),
        activate: () => undefined,
        deactivate: () => undefined,
      },
      commands: {
        async invoke(call, request) {
          if (request.commandId === "exit") process.exit(3);
          if (request.commandId === "large-plan") return largePlan(6);
          if (request.commandId === "too-large-plan") return largePlan(8);
          const stored = await host.kv.get(call.id, "user", "last");
          const { writeFile } = await import("node:fs/promises");
          const file = new URL("written", import.meta.url);
          const refused = await writeFile(file, "").catch((error) => error.code);
          return { tag: "showMessage", val: { level: "info", text: `${JSON.stringify(stored)} ${refused}` } };
        },
      },
      vfs: {
        open(_call, request) {
          sizes.set(request.mount, request.sourceSize);
          return {};
        },
        stat: (_call, mount) => ({ name, kind: "file", size: sizes.get(mount) }),
        listDir: () => ({ entries: [] }),
        async read(call, mount) {
          const source = await host.source.read(call.id, mount, 0, sizes.get(mount));
          const output = await host.bytes.open(call.id);
          void (async () => {
            for (;;) {
              const chunk = await host.bytes.read(source, 1 << 20);
              if (chunk.length === 0) break;
              await host.bytes.write(output, chunk);
            }
            await host.bytes.finish(output);
          })();
          return output;
        },
        close(_call, mount) {
          sizes.delete(mount);
        },
      },
    };
  },
};
