// `pnpm build:rust`: the release build of `fdash-server` for this machine, as the image ships it and
// the benchmark measures it (profile `release` in rust/Cargo.toml). Prints the path of the executable.
//
// On Windows the C runtime is linked in, so the executable runs without the Visual C++ package. The
// setting stands here and not in rust/.cargo, because it is of no use to a debug build, and it has a
// target folder of its own: other flags in the same folder would rebuild every crate each time.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { access } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const WINDOWS = process.platform === "win32";

/** Builds the executable and answers its path. */
export async function buildRelease(repo) {
  const target = join(repo, "rust/target/ship");
  const args = ["build", "--release", "--locked", "--package", "fdash-server", "--target-dir", target];
  const flags = WINDOWS ? { RUSTFLAGS: "-C target-feature=+crt-static" } : {};
  const cargo = spawn("cargo", args, {
    cwd: join(repo, "rust"),
    stdio: ["ignore", "inherit", "inherit"],
    env: { ...process.env, ...flags },
  });
  const [code] = await once(cargo, "exit");
  if (code !== 0) throw new Error(`cargo build ended with ${code}`);
  const executable = join(target, "release", WINDOWS ? "fdash-server.exe" : "fdash-server");
  await access(executable);
  return executable;
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  console.log(await buildRelease(fileURLToPath(new URL("../..", import.meta.url))));
