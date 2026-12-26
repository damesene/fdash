import { createHash } from "node:crypto";
import { linkSync, mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { WORK_ROOT } from "./run-folders.ts";

/** 1,000 invented small files and a plan that edits them all: albums in folders of their own and mixed in one. */
const FOLDER = "tunes";
const HEAD = "TUNE:untagged   ";
const MUSIC = "la la la";
const CHANGED = new Date("2026-01-02T03:04:05Z");
const PER_ALBUM = 20;
/** The last albums lie together in one folder. */
const [ALBUMS, FOLDERS] = [50, 40];

const WORDS = ["Amber", "Birch", "Cinder", "Dune", "Ember", "Fern", "Gale", "Harbour", "Iris", "Juniper"];
const word = (at: number) => WORDS[at % WORDS.length] ?? "";
const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

interface Tune {
  readonly at: number;
  readonly names: readonly string[];
  readonly album: string;
}

const TUNES: readonly Tune[] = Array.from({ length: ALBUMS * PER_ALBUM }, (_, at) => {
  const number = Math.floor(at / PER_ALBUM);
  const album = `${word(number)} Tape ${Math.floor(number / WORDS.length) + 1}`;
  const track = `${(at % PER_ALBUM) + 1}`.padStart(2, "0");
  const name = `${track} ${word(at * 7 + number)} ${word(at * 3 + 1)}`;
  return {
    at,
    album,
    names: number < FOLDERS ? [album, `${name}.tune`] : ["Unsorted", `${album} - ${name}.tune`],
  };
});

const nameOf = (at: number) => TUNES[at]?.names.join("/") ?? "";
/** The tunes that are unlike the others, by their paths below `/work/tunes`. */
export const ODD_TUNES = {
  first: nameOf(0),
  second: nameOf(1),
  /** Gets another year than its album. */
  wrongYear: nameOf(613),
  /** Gets a misspelt album, among those in one folder. */
  wrongAlbum: nameOf(907),
  /** Has a second name. */
  linked: nameOf(333),
  /** The plugin does not say what it changes. */
  silent: nameOf(450),
} as const;

/** Writes the tunes into `work/tunes`, and `work/tune-start/start.tune`, whose menu has the command. */
export function writeManyTunes(): void {
  const root = join(WORK_ROOT, FOLDER);
  for (const { names } of TUNES) {
    const [folder = "", name = ""] = names;
    mkdirSync(join(root, folder), { recursive: true });
    const file = join(root, folder, name);
    writeFileSync(file, HEAD + MUSIC);
    utimesSync(file, CHANGED, CHANGED);
  }
  const start = join(WORK_ROOT, "tune-start");
  mkdirSync(start);
  writeFileSync(join(start, "start.tune"), HEAD + MUSIC);
  linkSync(join(root, ODD_TUNES.linked), join(start, "second name.tune"));
}

function changesOf({ at, names, album }: Tune): readonly object[] {
  if (at === 450) return [];
  const [title = ""] = names.at(-1)?.split(".") ?? [];
  const number = Math.floor(at / PER_ALBUM);
  return [
    { label: "Title", before: "untagged", after: title.replace(/^.*?\d\d /, "") },
    { label: "Album", after: at === 907 ? album.replace("Tape", "Taep") : album },
    { label: "Artist", after: "The Inventions" },
    { label: "Year", after: `${at === 613 ? 1919 : 1970 + number}` },
    { label: "Track", after: `${(at % PER_ALBUM) + 1}` },
  ];
}

const edits = TUNES.map((tune) => ({
  tag: "editFile",
  val: {
    path: {
      ...{ rootId: "work", mounts: [] },
      segments: [FOLDER, ...tune.names].map((val) => ({ tag: "text", val })),
    },
    expected: {
      ...{ size: HEAD.length + MUSIC.length, mtimeMs: CHANGED.getTime() },
      parts: [{ offset: 0, length: HEAD.length, sha256: sha256(HEAD) }],
    },
    pieces: [
      { tag: "new", val: { tag: "text", val: `TUNE:${tune.at}`.padEnd(HEAD.length) } },
      { tag: "old", val: { offset: HEAD.length, length: MUSIC.length } },
    ],
    changes: changesOf(tune),
    keepTime: false,
  },
}));

export const MANY_TUNES_PLAN = { title: "Tag many tunes", operations: edits, conflictPolicy: "skip" };
