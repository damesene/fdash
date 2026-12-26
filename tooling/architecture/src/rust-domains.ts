/**
 * The domains of the core (ADR-0056, docs/progress/core-modules-plan.md section 1) while its crates are still its layers:
 * to which domain each source file belongs, and which files import against the direction of the domains. The names a file
 * imports are looked up in the text of all files. A name that two files declare is not followed, nor is a function with a
 * name of one word, which is often one of another crate. The compiler takes
 * over where a domain has become a crate.
 */

/** From the bottom up: a domain may use those of a lower level, and `modules` nobody may use but the server. */
const LEVELS = {
  base: 0,
  files: 1,
  settings: 2,
  jobs: 2,
  plugins: 3,
  renditions: 4,
  "text-scans": 4,
  server: 5,
} as const;
export type Domain = keyof typeof LEVELS;

/** The first that matches is the domain of a file. Paths are relative to `rust/crates/`. */
const PLACES: readonly (readonly [Domain, RegExp])[] = [
  ["base", /^(json|contracts)\//],
  ["base", /^os\/(?!src\/compiled_plugin)/],
  [
    "renditions",
    /application\/src\/renditions\/|\/rendition_|use_cases\/(file_hints|file_hint_types|read_rendition)\.rs|adapters\/src\/renditions\/|(handlers|streams)\/renditions/,
  ],
  [
    "text-scans",
    /application\/src\/text_scans\/|text_scanner|use_cases\/text_scans|job-runtime\/src\/text_scan\/|streams\/text_scans|wire\/text_encoding/,
  ],
  // Uploads and downloads are a folder of the jobs, whose coordinator holds them.
  [
    "jobs",
    /\/(upload|download)_|_(upload|download)s?_|upload_jobs|send_upload|create_upload|streams\/(uploads|downloads|started_source)|handlers\/transfers/,
  ],
  ["jobs", /^job-runtime\/src\/executor\//],
  [
    "plugins",
    /plugin|^wasm-host\/|application\/src\/screens\/|node_program|server\/src\/compiler|streams\/pages|form_dto|worker\/sandboxes/,
  ],
  [
    "jobs",
    /^job-runtime\/|worker_pool|orphan_workers|partial_file|application\/src\/(jobs\/|questions|job_view)|ports\/(job_|plan_store)|use_cases\/(drafts|job_|pending_plans|plan_checks|prepare_plan|retry_job|start_draft|submit_plan|template_drafts)|^domain\/src\/(conflict|file_edit|job|operation|plan|step_intent)|adapters\/src\/server\/(plans|sqlite)\/(?!database|migrations|mod)|(handlers|mapping|wire)\/(jobs|plans|job_|plan_|step_|file_edit)|server\/src\/worker|composition\/workers/,
  ],
  [
    "files",
    /^adapters\/src\/vfs|^domain\/src\/(content_probe|entry|file_content|mount|name_|path_|root|vfs_path)|application\/src\/(mounts|listing_pages)|ports\/(blocking_vfs|drives|file_replacement|root_registry|vfs_provider|waiting_lines|platform)|use_cases\/(get_root|list_|mounts|read_content|read_access|stat_entry|file_capability)|handlers\/files|mapping\/(entry_dto|listing_part|path_query)|streams\/(content_|http_range|listing_parts)|wire\/path_dto/,
  ],
  ["settings", /settings|user_data|user_folders|device_kind/],
  ["server", /^server\//],
  ["base", /./],
];

/**
 * The crates that depend on none of the others cannot be wrong; the rest only puts the parts together and loses its lines
 * when a domain becomes a crate.
 */
const WIRING =
  /^(json|contracts|os)\/|use_cases\/(catalog|deps|mod)\.rs$|core-api\/src\/(dispatch|events)\/|^server\//;

export const domainOf = (path: string): Domain => PLACES.find(([, place]) => place.test(path))?.[0] ?? "base";

const mayUse = (from: Domain, to: Domain): boolean => from === to || LEVELS[to] < LEVELS[from];

const IMPORT = /^\s*(?:pub(?:\([^)]*\))? )?use (?:crate|super|self|fdash_\w+)::[\s\S]*?;/gm;
const DECLARATION =
  /^\s*pub(?:\([^)]*\))? (?:struct|enum|trait|type|(?:async |const )*fn|const|static) (\w{4,})/gm;

/** Without comments, tests, and in `mod.rs` and `lib.rs` the lists of what their files offer. */
function codeOf(path: string, source: string): string {
  const code = source.replace(/^#\[cfg\(test\)\]\nmod \w+ \{\n[\s\S]*?^\}$/gm, "").replace(/\/\/.*$/gm, "");
  return /\/(mod|lib)\.rs$/.test(path) ? code.replace(/^\s*pub(\([^)]*\))? use [\s\S]*?;/gm, "") : code;
}

/** Each import against the direction, as `<file> -> <domain>`; `files` are the sources by path. */
export function wrongImports(files: ReadonlyMap<string, string>): string[] {
  const codes = new Map([...files].map(([path, source]) => [path, codeOf(path, source)]));
  const declaredIn = new Map<string, string | undefined>();
  for (const [path, code] of codes) {
    for (const [, name = ""] of code.matchAll(DECLARATION)) {
      if (/^[a-z0-9]+$/.test(name)) continue;
      declaredIn.set(name, declaredIn.has(name) && declaredIn.get(name) !== path ? undefined : path);
    }
  }
  const modules = new Set(
    [...codes.values()].flatMap((code) => [...code.matchAll(/\bmod (\w+)/g)].map(([, name]) => name)),
  );
  const found = new Set<string>();
  for (const [path, code] of codes) {
    if (WIRING.test(path)) continue;
    const imports = (code.match(IMPORT) ?? []).join(" ");
    const inline = [...code.matchAll(/\b(?:fdash_\w+|crate|super)(?:::\w+)+/g)].map(([text]) => text);
    const names = new Set([...imports.matchAll(/\w+/g), ...inline.join(" ").matchAll(/\w+/g)].map(String));
    for (const name of names) {
      const target = declaredIn.get(name);
      if (target === undefined || target === path || modules.has(name)) continue;
      const domain = domainOf(target);
      if (!mayUse(domainOf(path), domain)) found.add(`${path} -> ${domain}`);
    }
  }
  return [...found].sort();
}
