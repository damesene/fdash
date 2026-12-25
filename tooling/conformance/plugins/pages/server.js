// Two columns: the size of a file as the plugin is told it, and how often it was asked for values.

let asked = 0;

// biome-ignore lint/style/noDefaultExport: the plugin host loads the default export.
export default {
  create: () => ({
    lifecycle: {
      hello: () => ({ apiVersion: "0.6.0", requires: [], uses: ["columns"] }),
      activate: () => undefined,
      deactivate: () => undefined,
    },
    columns: {
      compute(_call, columnId, entries) {
        asked += 1;
        if (columnId === "pages.asked") return entries.map(() => asked);
        return entries.map(({ kind, size }) => (kind === "file" ? Number(size) : null));
      },
    },
  }),
};
