// Packs the built plugin into `<id>-<version>.fdash-plugin`, the zip archive fdash installs
// ("Plugins…", "Install plugin…"): one folder `<id>/` with `manifest.json`, the build output in
// `dist/` and the optional `icons/`, `assets/`, `README.md` and `LICENSE`. Sources, tests and
// build configuration stay out. Checks first that every file the manifest names is in the package and that its
// `api` range begins at the plugin API version of the SDK.
//
// Usage: node scripts/package-plugin.mjs [output folder]   (run `npm run build` before)
import { readdir, readFile, stat, writeFile } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import { promisify } from "node:util";
import { crc32, deflateRaw } from "node:zlib";
import { apiRangeProblem } from "@fdash-app/plugin-sdk/testing";

const deflate = promisify(deflateRaw);
const root = resolve(import.meta.dirname, "..");
const INCLUDED = ["manifest.json", "README.md", "LICENSE", "dist", "icons", "assets"];
const SKIPPED = /(\.tsbuildinfo|\.map)$/;
/** 2025-01-01 as an MS-DOS date: fixed, so the same build packs to the same bytes. */
const DOS_DATE = ((2025 - 1980) << 9) | (1 << 5) | 1;

const manifest = JSON.parse(await readFile(join(root, "manifest.json"), "utf8"));
const files = (await Promise.all(INCLUDED.map((name) => listFiles(join(root, name))))).flat();
const inPackage = new Set(files.map((file) => relative(root, file).split("\\").join("/")));
const named = [
  manifest.entry?.server,
  ...(manifest.contributes?.viewers ?? []).map((viewer) => viewer.page),
  ...(manifest.contributes?.pages ?? []).map((page) => page.page),
  ...(manifest.contributes?.commands ?? []).flatMap((command) => [
    command.icon,
    ...(command.variants ?? []).map((variant) => variant.icon),
  ]),
  ...(manifest.contributes?.categories ?? []).map((category) => category.icon),
  ...(manifest.contributes?.fileTypes ?? []).map((type) => type.icon),
].filter((file) => file !== undefined);
const missing = named.filter((file) => !inPackage.has(file));
if (missing.length > 0) {
  process.stderr.write(
    `The package would miss files the manifest names (build first?): ${missing.join(", ")}\n`,
  );
  process.exit(1);
}

const rangeProblem = apiRangeProblem(manifest.api);
if (rangeProblem !== undefined) {
  process.stderr.write(`manifest.json: ${rangeProblem}\n`);
  process.exit(1);
}

const entries = [];
for (const file of files.sort()) {
  const name = `${manifest.id}/${relative(root, file).split("\\").join("/")}`;
  entries.push({ name, data: await readFile(file) });
}
const target = resolve(process.argv[2] ?? root, `${manifest.id}-${manifest.version}.fdash-plugin`);
await writeFile(target, await zip(entries));
process.stdout.write(`${relative(process.cwd(), target)}: ${entries.length} files\n`);

async function listFiles(path) {
  const info = await stat(path).catch(() => undefined);
  if (info === undefined) return [];
  if (info.isFile()) return SKIPPED.test(path) ? [] : [path];
  const children = await readdir(path);
  return (await Promise.all(children.map((child) => listFiles(join(path, child))))).flat();
}

/** A zip archive of deflated entries with UTF-8 names (no Zip64: plugin packages are small). */
async function zip(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const { name, data } of entries) {
    const nameBytes = Buffer.from(name, "utf8");
    const packed = await deflate(data);
    const crc = crc32(data) >>> 0;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(DOS_DATE, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(packed.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, nameBytes, packed);
    centrals.push(central, nameBytes);
    offset += local.length + nameBytes.length + packed.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}
