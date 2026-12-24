// Stages the Node the desktop app ships for its JavaScript plugins (ADR-0041), `resources/node`: the official
// executable of nodejs.org, unchanged, and its licence. No npm and nothing else of the archive.
//
// The version is the one in `.node-version`, which CI uses too. `node-files.sha256` pins the archives: two lines of
// the release's own `SHASUMS256.txt`, whose signature was checked when they were taken (docs/releasing.md "Node of
// the desktop app"). The download is kept in `.test-tmp/node-files` and checked every time it is used.
//
// Node for Linux needs `libatomic.so.1`, which many desktops do not have: the app brings Debian's, pinned as well.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { emptyOutputFolder } from "../release/src/output-folder.ts";

const PINS = "tooling/desktop/node-files.sha256";
const DOWNLOADS = ".test-tmp/node-files";

/** Debian's `libatomic1` of gcc 14.2.0, needing glibc 2.14; its sources are beside it (THIRD-PARTY-NOTICES.md). */
const LIBATOMIC = {
  url: "https://snapshot.debian.org/archive/debian/20250601T000000Z/pool/main/g/gcc-14/libatomic1_14.2.0-19_amd64.deb",
  sha256: "212b399aae2f7299203d261a57e49372e09565a9a5ea971905f94a3960366c05",
  library: "usr/lib/x86_64-linux-gnu/libatomic.so.1.2.0",
};

/** The archive of Node's release for a system, by the names Node gives both. */
function nodeArchive(version, platform, arch) {
  const system = platform === "win32" ? "win" : platform;
  return `node-v${version}-${system}-${arch}.${platform === "win32" ? "zip" : "tar.gz"}`;
}

/** The pinned archives and their SHA-256. */
export function pinnedArchives(repo) {
  const lines = readFileSync(join(repo, PINS), "utf8").trim().split(/\r?\n/);
  return new Map(lines.map((line) => line.split(/\s+/)).map(([sha256, name]) => [name, sha256]));
}

/** Downloads `url` once; whatever has another checksum than `sha256` is refused. */
async function pinnedFile(repo, url, sha256) {
  const folder = join(repo, DOWNLOADS);
  const file = join(folder, basename(url));
  if (!existsSync(file)) {
    const answer = await fetch(url);
    if (!answer.ok) throw new Error(`${url} answered ${answer.status}`);
    mkdirSync(folder, { recursive: true });
    writeFileSync(file, Buffer.from(await answer.arrayBuffer()));
  }
  const found = createHash("sha256").update(readFileSync(file)).digest("hex");
  if (found !== sha256) throw new Error(`${file} has the SHA-256 ${found}, expected ${sha256}: delete it`);
  return file;
}

/** Fills `out` with the Node for this machine's system; the app is packaged on the system it is for. */
export async function stageNode(repo, out, { platform, arch } = process) {
  const version = readFileSync(join(repo, ".node-version"), "utf8").trim();
  const name = nodeArchive(version, platform, arch);
  const sha256 = pinnedArchives(repo).get(name);
  if (sha256 === undefined) throw new Error(`${PINS} does not pin ${name}`);
  const archive = await pinnedFile(repo, `https://nodejs.org/dist/v${version}/${name}`, sha256);

  await emptyOutputFolder(out, repo);
  const root = name.replace(/\.(zip|tar\.gz)$/, "");
  const executable = platform === "win32" ? "node.exe" : "node";
  const unpacked = await emptyOutputFolder(join(repo, DOWNLOADS, "unpacked"), repo);
  // On Windows the system's own tar, which reads zip files; Git's does not.
  const tar = platform === "win32" ? join(process.env.SystemRoot, "System32", "tar.exe") : "tar";
  const inArchive = platform === "win32" ? executable : `bin/${executable}`;
  execFileSync(tar, ["-xf", archive, "-C", unpacked, `${root}/${inArchive}`, `${root}/LICENSE`]);
  copyFileSync(join(unpacked, root, inArchive), join(out, executable));
  copyFileSync(join(unpacked, root, "LICENSE"), join(out, "LICENSE"));
  if (platform === "linux") {
    chmodSync(join(out, executable), 0o755);
    await stageLibatomic(repo, unpacked, join(out, "lib"));
  }
  console.log(`Staged Node ${version} into ${out}`);
}

async function stageLibatomic(repo, unpacked, out) {
  const { url, sha256, library } = LIBATOMIC;
  execFileSync("dpkg-deb", ["-x", await pinnedFile(repo, url, sha256), unpacked]);
  mkdirSync(out);
  copyFileSync(join(unpacked, library), join(out, "libatomic.so.1"));
  copyFileSync(join(repo, "apps/desktop/packaging/COPYING.RUNTIME"), join(out, "COPYING.RUNTIME"));
  const gpl = "plugins/renditions/dist/licenses/wasm-vips/GPL-3.0.txt";
  copyFileSync(join(repo, gpl), join(out, "GPL-3.0.txt"));
}
