import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { repoPath } from "./repo-path.ts";
import { domainOf, wrongImports } from "./rust-domains.ts";

const crates = fileURLToPath(new URL("../../../rust/crates/", import.meta.url));

/**
 * What is still wrong (docs/progress/core-modules-plan.md, sections 1 and 3). The list may only get shorter: a new file
 * that does not fit gets its port or its place, never a line here.
 */
const KNOWN = [
  "adapters/src/process/process_launcher.rs -> plugins",
  "adapters/src/process/worker_pool/compiled_forms.rs -> plugins",
  "adapters/src/process/worker_pool/messages.rs -> plugins",
  "adapters/src/process/worker_pool/options.rs -> plugins",
  "adapters/src/process/worker_pool/start_job.rs -> plugins",
  "adapters/src/process/worker_pool/supervised_worker.rs -> plugins",
  "adapters/src/repositories/fetcher.rs -> plugins",
  "adapters/src/repositories/process_client.rs -> plugins",
  "adapters/src/server/sqlite/job_repository.rs -> plugins",
  "adapters/src/server/sqlite/report_codec.rs -> plugins",
  "application/src/events.rs -> files",
  "application/src/events.rs -> jobs",
  "application/src/jobs/job_coordinator.rs -> plugins",
  "application/src/jobs/running_job.rs -> plugins",
  "application/src/mounts/detect.rs -> plugins",
  "application/src/mounts/root_resolver.rs -> plugins",
  "application/src/ports/access_policy.rs -> files",
  "application/src/ports/job_repository.rs -> plugins",
  "application/src/ports/plugin_guest.rs -> renditions",
  "application/src/ports/waiting_lines.rs -> jobs",
  "application/src/ports/worker_pool.rs -> plugins",
  "application/src/repositories/offers.rs -> plugins",
  "application/src/repositories/service.rs -> plugins",
  "application/src/use_cases/download_jobs.rs -> plugins",
  "application/src/use_cases/mounts.rs -> plugins",
  "application/src/use_cases/plan_checks.rs -> plugins",
  "application/src/use_cases/template_drafts.rs -> plugins",
  "core-api/src/handlers/core.rs -> files",
  "core-api/src/mapping/api_error.rs -> files",
  "core-api/src/mapping/job_dto.rs -> plugins",
  "core-api/src/streams/uploads.rs -> plugins",
  "job-runtime/src/plugin_sandbox/download_job.rs -> plugins",
  "job-runtime/src/worker_runtime/job_thread.rs -> text-scans",
];

describe("the domains of the core", () => {
  it("use each other in one direction, but for the known places", () => {
    const files = readdirSync(crates, { withFileTypes: true, recursive: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith(".rs"))
      .map((entry) => join(entry.parentPath, entry.name))
      .map((file) => [repoPath(crates, file), file] as const)
      .filter(([path]) => path.includes("/src/") && !/\/(generated|testing)\//.test(path));
    const sources = new Map(files.map(([path, file]) => [path, readFileSync(file, "utf8")]));
    expect(sources.size).toBeGreaterThan(500);
    expect(wrongImports(sources)).toEqual(KNOWN);
  });

  it("finds an import against the direction, wherever it stands", () => {
    const jobs = "application/src/jobs/a.rs";
    const plugins = "application/src/plugins/b.rs";
    const files = "adapters/src/vfs/c.rs";
    const found = (source: string, from = jobs) =>
      wrongImports(
        new Map([
          [plugins, "pub struct Loaded;\npub(crate) fn load_all() {}"],
          [files, "pub struct Opened;"],
          [from, source],
        ]),
      );
    expect([jobs, plugins, files].map(domainOf)).toEqual(["jobs", "plugins", "files"]);
    const wrong = [`${jobs} -> plugins`];
    expect(found("use crate::plugins::Loaded;")).toEqual(wrong);
    expect(found("use crate::{\n    plugins::{Loaded},\n};")).toEqual(wrong);
    expect(found("fn a() { crate::plugins::load_all() }")).toEqual(wrong);
    expect(found("use fdash_adapters::vfs::Opened;")).toEqual([]);
    expect(found("use crate::plugins::Loaded;", "application/src/screens/d.rs")).toEqual([]);
    expect(
      found("// crate::plugins::Loaded\n#[cfg(test)]\nmod tests {\n    use crate::plugins::Loaded;\n}"),
    ).toEqual([]);
  });
});
