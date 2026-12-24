// Renditions of `.dot` files: the "image" is the text of the file and the longest edge asked for. A file
// that says `broken` cannot be drawn, one that says `crash` ends the plugin's process.

// biome-ignore lint/style/noDefaultExport: the plugin host loads the default export.
export default {
  create(host) {
    const readText = async (stream) => {
      const chunks = [];
      for (;;) {
        const chunk = await host.bytes.read(stream, 65_536);
        if (chunk.length === 0) return Buffer.concat(chunks).toString("utf8");
        chunks.push(chunk);
      }
    };
    return {
      lifecycle: {
        hello: () => ({ sdkVersion: "0.5.0", requires: ["renditions"], uses: [] }),
        activate: () => undefined,
        deactivate: () => undefined,
      },
      renditions: {
        async render(call, { maxEdge, source, sourceSize }) {
          const dot = await readText(await host.source.read(call.id, source, 0, sourceSize));
          if (dot === "broken") throw Object.assign(new Error("not a dot"), { code: "invalidInput" });
          if (dot === "crash") process.exit(3);
          const stream = await host.bytes.open(call.id);
          const image = new TextEncoder().encode(`${dot} at ${maxEdge}`);
          // The core takes the bytes only once it has the stream.
          void host.bytes.write(stream, image).then(() => host.bytes.finish(stream));
          return {
            format: "png",
            width: maxEdge,
            height: 1,
            sourceSize: { width: 4000, height: 3000 },
            placeholder: { format: "test", value: dot },
            bytes: stream,
          };
        },
      },
    };
  },
};
