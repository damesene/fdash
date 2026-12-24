import { readFile } from "node:fs/promises";
import { lockedVersion, majorOf, wasmtimeSupport } from "./wasmtime-support.ts";

/**
 * Fails when the wasmtime release fdash is built with gets no more security fixes, and warns three
 * weeks before (ADR-0042 "Which release"): `check-wasmtime-support.ts <Cargo.lock>...`. Asks
 * crates.io when the major version came out. Plain Node with no dependencies.
 */
const locks = process.argv.slice(2);
const versions = new Set<string>();
for (const path of locks) {
  const version = lockedVersion(await readFile(path, "utf8"), "wasmtime");
  if (version !== undefined) versions.add(version);
}
if (versions.size === 0) {
  console.error(`No wasmtime in ${locks.join(", ") || "no Cargo.lock"}: this check would prove nothing`);
  process.exit(2);
}

for (const version of versions) {
  const first = `${majorOf(version)}.0.0`;
  const response = await fetch(`https://crates.io/api/v1/crates/wasmtime/${first}`, {
    headers: { "user-agent": "wasmtime-support-check" },
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`crates.io answered ${response.status} for wasmtime ${first}`);
  const body = (await response.json()) as { version?: { created_at?: string } };
  const released = new Date(body.version?.created_at ?? "");
  if (Number.isNaN(released.getTime())) throw new Error(`crates.io names no date for wasmtime ${first}`);
  const { state, end } = wasmtimeSupport(version, released, new Date());
  const message = `wasmtime ${version} gets security fixes until ${end}`;
  if (state === "supported") console.log(message);
  else if (state === "endsSoon") console.log(`::warning::${message}: move to the current release`);
  else {
    console.log(`::error::${message}: move to a supported release`);
    process.exitCode = 1;
  }
}
