import { createHash } from "node:crypto";
import { linkSync, mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { MANY_TUNES_PLAN } from "./many-songs.ts";
import { WORK_ROOT } from "./run-folders.ts";

/** Invented files: a tag of 32 bytes, then the "music". Their time is fixed, because the plugin does not read them. */
const TAG_BYTES = 32;
const MUSIC = "la ".repeat(4000);
const COVER = "picture ".repeat(6000);
const CHANGED = new Date("2026-01-02T03:04:05Z");
const FOLDER = "songs";

const tag = (title: string) => `TAG:${title}`.padEnd(TAG_BYTES, "\0");
const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");
const partOf = (text: string) => ({ offset: 0, length: text.length, sha256: sha256(text) });
const pathOf = (...names: string[]) => ({
  rootId: "work",
  mounts: [],
  segments: [FOLDER, ...names].map((val) => ({ tag: "text", val })),
});

/** The songs as they are before and after the plan of the plugin. */
export const SONGS = {
  plain: { name: "plain.song", before: tag("Old title") + MUSIC, after: tag("New title") + MUSIC },
  pictured: {
    name: "pictured.song",
    before: tag("Without a picture") + MUSIC,
    after: tag("With a picture") + MUSIC + COVER,
  },
  linked: { name: "linked.song", before: tag("Two names") + MUSIC, after: tag("One name") + MUSIC },
} as const;

/** Writes the songs into `work/songs`; `linked.song` has a second name, `other name.song`. */
export function writeSongs(): void {
  const folder = join(WORK_ROOT, FOLDER);
  mkdirSync(folder);
  const write = (name: string, text: string) => {
    writeFileSync(join(folder, name), text);
    utimesSync(join(folder, name), CHANGED, CHANGED);
  };
  for (const { name, before } of Object.values(SONGS)) write(name, before);
  write("cover.jpg", COVER);
  linkSync(join(folder, SONGS.linked.name), join(folder, "other name.song"));
}

type Song = (typeof SONGS)[keyof typeof SONGS];

function edit(song: Song, changes: readonly object[], more: readonly object[] = [], keepTime = false) {
  const { name, before, after } = song;
  const pieces = [
    { tag: "new", val: { tag: "text", val: after.slice(0, TAG_BYTES) } },
    { tag: "old", val: { offset: TAG_BYTES, length: before.length - TAG_BYTES } },
    ...more,
  ];
  const parts = [partOf(before.slice(0, TAG_BYTES))];
  const expected = { size: before.length, mtimeMs: CHANGED.getTime(), parts };
  return { tag: "editFile", val: { path: pathOf(name), expected, pieces, changes, keepTime } };
}

const PLAN = {
  title: "Tag three songs",
  operations: [
    edit(SONGS.plain, [
      { label: "Title", before: "Old title", after: "New title" },
      { label: "Year", after: "1999" },
      { label: "Comment", before: "from a cassette" },
    ]),
    edit(
      SONGS.pictured,
      [{ label: "Picture", after: "cover.jpg" }],
      [{ tag: "file", val: { path: pathOf("cover.jpg"), part: partOf(COVER) } }],
    ),
    edit(SONGS.linked, [], [], true),
  ],
  conflictPolicy: "skip",
};

const MANIFEST = {
  id: "e2e-tags",
  name: "E2E tags",
  version: "1.0.0",
  api: "^0.6.1",
  entry: { server: "server.js" },
  activation: ["onCommand:e2e-tags.tag", "onCommand:e2e-tags.many"],
  contributes: {
    commands: [
      {
        id: "e2e-tags.tag",
        title: "Tag three songs",
        placements: ["contextMenu"],
        when: "targetExtensions in ['.song']",
      },
      {
        id: "e2e-tags.many",
        title: "Tag many tunes",
        placements: ["contextMenu"],
        when: "targetExtensions in ['.tune']",
      },
    ],
  },
};

const SERVER = `const plans = ${JSON.stringify({ "e2e-tags.tag": PLAN, "e2e-tags.many": MANY_TUNES_PLAN })};
export default {
  create() {
    return {
      lifecycle: {
        hello: () => ({ apiVersion: "0.6.1", requires: ["commands", "plan.edit"], uses: [] }),
        activate() {},
        deactivate() {},
      },
      commands: { invoke: (_call, { commandId }) => ({ tag: "submitPlan", val: plans[commandId] }) },
    };
  },
};
`;

/** Installs the plugin of the specs `*-edited-files.spec.ts` (`<config>/plugins/e2e-tags/1.0.0`). */
export function writeTagPlugin(config: string): void {
  const folder = join(config, "plugins", "e2e-tags", "1.0.0");
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "manifest.json"), JSON.stringify(MANIFEST));
  writeFileSync(join(folder, "server.js"), SERVER);
}
