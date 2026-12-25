// The clang that compiles C for a plugin (libwebp in `renditions`; nothing else needs it): the one that is
// installed, or a pinned one of wasi-sdk in the cache of the repository.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, existsSync } from "node:fs";
import { mkdir, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

const WINDOWS = process.platform === "win32";
const VERSION = "35.0";
/** Enough for the 674 MB of Windows at 4 Mbit/s. */
const FETCH_MINUTES = 25;
const RELEASE = "https://github.com/WebAssembly/wasi-sdk/releases/download/wasi-sdk-35";
/** The digests GitHub gives for the files of the release. */
const ARCHIVES = {
  "linux-x64": ["x86_64-linux", "92848e3c1e3ba924d88489232ab916af7e7ff143ae9dd5f0e437ee0ba4e88d72"],
  "linux-arm64": ["arm64-linux", "9f80f1cf1a9fcbcd205a9ac1f0a73b3e979b1f21a91838969429a4fd6401c76d"],
  "win32-x64": ["x86_64-windows", "1b7b1a913800d15a033e70ec0d2ea5809023e683e08d0d57fd88c752545935ab"],
  "win32-arm64": ["arm64-windows", "954213d3a1dd008ae82d0b028a1721f51dc1dd4c41b1ec12595b8c7ebff4e7c5"],
};
/** The compiler, the archiver and what they load; the rest of the SDK (over 1 GB on Windows) stays packed. */
const PARTS = WINDOWS
  ? ["bin/clang.exe", "bin/llvm-ar.exe", "bin/libxml2.dll", "lib/clang"]
  : [
      "bin/clang",
      "bin/clang-23",
      "bin/llvm-ar",
      "lib/clang",
      "lib/libLLVM*",
      "lib/libedit*",
      "lib/libclang-cpp*",
      "lib/libxml2*",
    ];

const named = (folder) => ({
  clang: join(folder, "bin", WINDOWS ? "clang.exe" : "clang"),
  ar: join(folder, "bin", WINDOWS ? "llvm-ar.exe" : "llvm-ar"),
});

const output = (command, args) => {
  const { status, stdout } = spawnSync(command, args, { encoding: "utf8" });
  return status === 0 ? stdout : undefined;
};

/** `{ clang, ar, version }`, or undefined when no clang here can compile for WebAssembly. */
export function findClang(cache) {
  const { CC_wasm32_unknown_unknown: clang, AR_wasm32_unknown_unknown: ar } = process.env;
  const candidates = [
    ...(clang !== undefined && ar !== undefined ? [{ clang, ar }] : []),
    named(join(cache, `wasi-sdk-${VERSION}`)),
    { clang: "clang", ar: "llvm-ar" },
    // Debian's `clang` without `llvm`: the archiver of its version lies beside it, not in the PATH.
    { clang: "clang", ar: output("clang", ["--print-prog-name=llvm-ar"])?.trim() ?? "llvm-ar" },
  ];
  for (const candidate of candidates) {
    // Before version 16 clang ends with an error at this option, which the build of the C code uses.
    const targets = output(candidate.clang, ["--no-default-config", "--print-targets"]);
    const version = output(candidate.clang, ["--version"]);
    if (
      targets?.includes("wasm32") &&
      version !== undefined &&
      output(candidate.ar, ["--version"]) !== undefined
    )
      return { ...candidate, version };
  }
  return undefined;
}

/** The variables that tell cargo's build scripts about it. */
export const clangVariables = ({ clang, ar }) => ({
  CC_wasm32_unknown_unknown: clang,
  AR_wasm32_unknown_unknown: ar,
});

export const noClang = (
  id,
  command,
) => `The plugin ${id} contains C (libwebp) and needs clang 16 or newer with the
WebAssembly target and llvm-ar. Neither CC_wasm32_unknown_unknown and AR_wasm32_unknown_unknown nor the PATH name one. Either
  - install them: ${WINDOWS ? "LLVM from https://releases.llvm.org, its bin folder in the PATH" : "apt install clang llvm (Debian 13, Ubuntu 24.04 or newer)"}
  - or fetch the pinned one into node_modules/.cache: ${command} --fetch-clang
The other plugins build without it.`;

async function digest(file) {
  const hash = createHash("sha256");
  await pipeline(createReadStream(file), hash);
  return hash.digest("hex");
}

/** Fetches the pinned clang into `cache`, checked before anything of it is unpacked. */
export async function fetchClang(cache) {
  const target = join(cache, `wasi-sdk-${VERSION}`);
  if (existsSync(named(target).clang)) return;
  const [platform, expected] = ARCHIVES[`${process.platform}-${process.arch}`] ?? [];
  if (platform === undefined) throw new Error(`No pinned clang for ${process.platform} ${process.arch}`);
  const name = `wasi-sdk-${VERSION}-${platform}`;
  const archive = join(cache, `${name}.tar.gz`);
  await mkdir(cache, { recursive: true });
  if (!existsSync(archive)) {
    console.log(`Fetching ${RELEASE}/${name}.tar.gz`);
    try {
      const signal = AbortSignal.timeout(FETCH_MINUTES * 60_000);
      const response = await fetch(`${RELEASE}/${name}.tar.gz`, { signal });
      if (!response.ok || response.body === null) throw new Error(`the server answered ${response.status}`);
      await pipeline(Readable.fromWeb(response.body), createWriteStream(`${archive}.part`));
    } catch (error) {
      // `fetch` says only "fetch failed" and has the reason as its cause.
      const why = error.name === "TimeoutError" ? `not done in ${FETCH_MINUTES} minutes` : error.message;
      throw new Error(`clang could not be fetched: ${why}${error.cause ? ` (${error.cause.message})` : ""}.
Try again with a connection to github.com, or install clang 16 or newer with llvm-ar.`);
    }
    await rename(`${archive}.part`, archive);
  }
  const found = await digest(archive);
  if (found !== expected) {
    await rm(archive);
    throw new Error(`${name}.tar.gz has the SHA-256 ${found} instead of ${expected}; it was removed`);
  }
  const unpacked = `${target}.part`;
  await rm(unpacked, { recursive: true, force: true });
  await mkdir(unpacked);
  // The tar of Windows reads patterns without being asked; the one of Git for Windows takes "D:" for a host.
  const tar = WINDOWS ? join(process.env.SystemRoot ?? "C:/Windows", "System32/tar.exe") : "tar";
  const args = ["-xzf", archive, "-C", unpacked, "--strip-components=1", ...(WINDOWS ? [] : ["--wildcards"])];
  const { status } = spawnSync(tar, [...args, ...PARTS.map((part) => `${name}/${part}`)], {
    stdio: "inherit",
  });
  if (status !== 0) throw new Error(`${name}.tar.gz could not be unpacked`);
  const { error, stderr } = spawnSync(named(unpacked).clang, ["--version"], { encoding: "utf8" });
  if (error !== undefined || stderr !== "")
    throw new Error(`The clang of ${name} does not run: ${error ?? stderr}`);
  await rename(unpacked, target);
  await rm(archive);
}
