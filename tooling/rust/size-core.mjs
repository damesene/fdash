// `pnpm size:core [--compare <file>]`: what the release build of the core consists of, by crate, from the map of
// Microsoft's linker (docs/releasing.md "Sizes"). It writes the numbers to `rust/target/ship/core-size.json`;
// `--compare` takes such a file of another commit and shows what grew. Windows only: that build is the largest, and the
// maps of other linkers look different.
import { spawnSync } from "node:child_process";
import { readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { releaseExecutable } from "./build-release.mjs";

const repo = fileURLToPath(new URL("../..", import.meta.url));
const target = join(repo, "rust/target/ship");
const map = join(target, "fdash-server.map");
/** What stands in the map but not in the file, or belongs to no crate. */
const SKIPPED = new Set([".bss", ".pdata"]);

/** Smaller rows are not printed. */
const SMALLEST = 1000;

function build() {
  const args = ["rustc", "--release", "--locked", "--package", "fdash-server", "--bin", "fdash-server"];
  const { status } = spawnSync(
    "cargo",
    [...args, "--target-dir", target, "--", "-C", `link-arg=/MAP:${map}`],
    {
      cwd: join(repo, "rust"),
      stdio: "inherit",
      env: { ...process.env, RUSTFLAGS: "-C target-feature=+crt-static" },
    },
  );
  if (status !== 0) throw new Error(`cargo rustc ended with ${status}`);
}

/** The crate whose object file holds a symbol; the C runtime and the like keep the name of their library. */
function crateOf(object) {
  const inlined = /fdash_server\.([A-Za-z0-9_]+)-[0-9a-f]{16}/.exec(object);
  if (inlined) return inlined[1];
  const library = /^\s*(?:[fi]\s+)*(?:lib)?([^:\s]+):/.exec(object);
  return library ? library[1].replace(/-[0-9a-f]{16}.*/, "") : "(linker)";
}

/** Bytes by crate: each symbol reaches to the next one or to the end of its section. */
function sizes(text) {
  const names = new Map();
  const ends = new Map();
  const symbols = [];
  for (const line of text.split(/\r?\n/)) {
    const section = /^ ([0-9a-f]{4}):([0-9a-f]{8}) ([0-9a-f]{8})H (\S+)\s+\S+/.exec(line);
    if (section) {
      const [, number, start, length, name] = section;
      if (!names.has(number)) names.set(number, name.split("$")[0]);
      ends.set(number, Math.max(ends.get(number) ?? 0, parseInt(start, 16) + parseInt(length, 16)));
      continue;
    }
    const symbol = /^ ([0-9a-f]{4}):([0-9a-f]{8})\s+(\S+)\s+[0-9a-f]{16} (.*)$/.exec(line);
    if (symbol && ends.has(symbol[1]) && symbol[3] !== "__guard_flags")
      symbols.push({ section: symbol[1], start: parseInt(symbol[2], 16), object: symbol[4] });
  }
  symbols.sort((a, b) => a.section.localeCompare(b.section) || a.start - b.start);
  const crates = {};
  for (const [index, { section, start, object }] of symbols.entries()) {
    if (SKIPPED.has(names.get(section))) continue;
    const next = symbols[index + 1];
    const end = next?.section === section ? next.start : ends.get(section);
    const crate = crateOf(object);
    crates[crate] = (crates[crate] ?? 0) + end - start;
  }
  return crates;
}

const kilobytes = (bytes) => (bytes / 1000).toFixed(1).padStart(10);

function print(now, before) {
  const all = Object.keys({ ...before?.crates, ...now.crates });
  const row = (crate) => ({
    crate,
    size: now.crates[crate] ?? 0,
    grown: (now.crates[crate] ?? 0) - (before?.crates[crate] ?? 0),
  });
  const rows = all.map(row).sort((a, b) => (before ? b.grown - a.grown : b.size - a.size));
  console.log(`${kilobytes(now.executable)} kB  the executable`);
  if (before) console.log(`${kilobytes(now.executable - before.executable)} kB  more than before`);
  for (const { crate, size, grown } of rows)
    if (Math.abs(before ? grown : size) >= SMALLEST)
      console.log(`${kilobytes(size)} kB ${before ? `${kilobytes(grown)} kB` : ""}  ${crate}`);
}

if (process.platform !== "win32")
  throw new Error("pnpm size:core reads the map of Microsoft's linker: run it on Windows");
const { values } = parseArgs({ options: { compare: { type: "string" } } });
build();
const now = {
  executable: statSync(releaseExecutable(repo)).size,
  crates: sizes(readFileSync(map, "latin1")),
};
writeFileSync(join(target, "core-size.json"), `${JSON.stringify(now, null, 2)}\n`);
print(now, values.compare === undefined ? undefined : JSON.parse(readFileSync(values.compare, "utf8")));
