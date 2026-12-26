import type { TaskHandler, VfsPath } from "@fdash-app/plugin-sdk/server";

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Counts to `total`, and does nothing else. */
const pretends =
  (total: number, end: TaskHandler = () => ({})): TaskHandler =>
  async (input, t) => {
    for (let done = 0; done <= total; done += 1) {
      t.progress({ itemsDone: done, itemsTotal: total });
      await wait(20);
    }
    return end(input, t);
  };

const ALBUMS = ["Blue Hour", "Low Tide", "Paper Lanterns"];
const groups = Array.from({ length: 24 }, (_, id) => ({
  id: `g${id}`,
  size: `${id + 1}.${id % 10} MB`,
  copies: Array.from({ length: 2 + (id % 3) }, (_, copy) => ({
    key: `g${id}-${copy}`,
    path: { rootId: "media", segments: ["Docs", `photo-${id}.jpg`] },
    name: `photo-${id}.jpg`,
    folder: ["Docs", "Backup/2024", "Phone/Camera", "Old"][copy] ?? "Docs",
  })),
}));

export const TASKS: Readonly<Record<string, TaskHandler>> = {
  "sample-screens.write": pretends(40),
  "import.look": pretends(10, async (input, { kv }) => {
    const { address } = input as { readonly address: string };
    await kv.set("user", `found/${address}`, ALBUMS);
    return {};
  }),
  "import.bring": pretends(60),
  "duplicates.find": pretends(20, async (_input, { kv }) => {
    await kv.set("user", "groups", groups);
    return {};
  }),
  "duplicates.remove": pretends(10),
  "rename.run": pretends(10),
  "cases.rename": pretends(10),
  "backup.look": pretends(5, (input) => {
    const { source, name } = input as unknown as { readonly source: VfsPath; readonly name: string };
    const to = {
      ...source,
      segments: [...source.segments.slice(0, -1), { tag: "text" as const, val: name }],
    };
    return {
      plan: {
        title: `Copy to ${name}`,
        operations: [{ tag: "copy", val: { from: source, to } }],
        conflictPolicy: "ask",
      },
    };
  }),
};
