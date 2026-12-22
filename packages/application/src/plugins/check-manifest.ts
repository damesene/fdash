import { CONTENT_PROBE_BYTES, isValidRange, satisfiesRange } from "@fdash-app/domain";
import type { ManifestContentRule, PluginManifestInfo } from "./plugin-manifest.ts";

/** What this fdash offers plugins: SDK versions it implements and host capabilities (ADR-0020). */
export interface PluginHostOffer {
  /** Semver of every SDK version the host implements, newest first. */
  readonly sdkVersions: readonly string[];
  readonly capabilities: readonly string[];
}

/**
 * Rules of a manifest a schema cannot state, checked after parsing (brief 8.2, 8.9, ADR-0020):
 * qualified contribution ids carry the plugin id as prefix and are unique per kind; the SDK range
 * accepts a version this fdash implements; the required capabilities are offered; the server entry
 * fits its runtime; a file type names an extension or a MIME type; a page lies in a folder of its
 * own (only page folders and `assets/` are served, brief 8.7); an operation with the download role
 * writes one file and its plugin names `operation.download` (ADR-0033); a content rule is magic or
 * text within the probed bytes, and renditions need server code and the capability `renditions`
 * (ADR-0034). Returns every problem found, in
 * a stable order; empty means the plugin can be loaded.
 */
export function checkManifest(manifest: PluginManifestInfo, offer: PluginHostOffer): readonly string[] {
  const problems: string[] = [];
  const { contributes } = manifest;
  const prefix = `${manifest.id}.`;
  const qualified = {
    commands: contributes.commands,
    columns: contributes.columns,
    forms: contributes.forms,
    reports: contributes.reports,
    viewers: contributes.viewers,
    sidePanels: contributes.sidePanels,
  };
  for (const [kind, items] of Object.entries(qualified)) {
    for (const { id } of items) {
      if (!id.startsWith(prefix)) problems.push(`${kind} id '${id}' must start with '${prefix}'`);
    }
  }
  const unique = {
    ...qualified,
    fileTypes: contributes.fileTypes,
    vfsProviders: contributes.vfsProviders,
    operations: contributes.operations,
  };
  for (const [kind, items] of Object.entries(unique)) {
    const seen = new Set<string>();
    for (const { id } of items) {
      if (seen.has(id)) problems.push(`${kind} id '${id}' is declared twice`);
      seen.add(id);
    }
  }
  for (const fileType of contributes.fileTypes) {
    if (fileType.extensions.length === 0 && fileType.mimeTypes.length === 0) {
      problems.push(`file type '${fileType.id}' needs an extension or a MIME type`);
    }
  }
  for (const fileType of contributes.fileTypes) {
    for (const rule of fileType.content) problems.push(...contentRuleProblems(fileType.id, rule));
  }
  if (contributes.renditions.length > 0) {
    if (manifest.entry.server === undefined) problems.push("renditions need server code (entry.server)");
    if (
      !manifest.capabilities.requires.includes("renditions") &&
      !manifest.capabilities.uses.includes("renditions")
    ) {
      problems.push("renditions are declared without the capability renditions");
    }
    const seen = new Set<string>();
    for (const { id } of contributes.renditions) {
      if (seen.has(id)) problems.push(`renditions id '${id}' is declared twice`);
      seen.add(id);
    }
  }
  for (const page of [...contributes.viewers, ...contributes.sidePanels]) {
    if (!page.page.includes("/")) {
      problems.push(`page '${page.page}' of '${page.id}' must be in a folder (such as 'ui/')`);
    }
  }
  if (!isValidRange(manifest.sdk)) {
    problems.push(`SDK range '${manifest.sdk}' is not supported`);
  } else if (!offer.sdkVersions.some((version) => satisfiesRange(version, manifest.sdk))) {
    problems.push(
      `requires SDK ${manifest.sdk}; this fdash implements ${offer.sdkVersions.join(", ") || "no SDK version"}`,
    );
  }
  const named = [...manifest.capabilities.requires, ...manifest.capabilities.uses];
  for (const operation of contributes.operations) {
    if (operation.download === undefined) continue;
    if (operation.output !== "file") {
      problems.push(`operation '${operation.id}' has the download role but does not write one file`);
    }
    if (!named.includes("operation.download")) {
      problems.push(
        `operation '${operation.id}' has the download role without the capability operation.download`,
      );
    }
  }
  const missing = manifest.capabilities.requires.filter((name) => !offer.capabilities.includes(name));
  if (missing.length > 0)
    problems.push(`requires capabilities this fdash does not offer: ${missing.join(", ")}`);
  const server = manifest.entry.server;
  if (server !== undefined) {
    const wasm = server.endsWith(".wasm");
    if (wasm !== (manifest.entry.runtime === "wasm")) {
      problems.push(`server entry '${server}' does not match runtime '${manifest.entry.runtime}'`);
    }
  }
  return problems;
}

/** A content rule is either magic or the text test, and its magic lies in the bytes the probe reads. */
function contentRuleProblems(typeId: string, rule: ManifestContentRule): readonly string[] {
  const magic = rule.magic !== undefined;
  if (magic === (rule.text === true)) {
    return [`a content rule of file type '${typeId}' needs either magic or text, not both or neither`];
  }
  const beyond = (rule.magic ?? []).find((part) => part.offset + part.hex.length / 2 > CONTENT_PROBE_BYTES);
  return beyond === undefined
    ? []
    : [`a content rule of file type '${typeId}' reads past the first ${CONTENT_PROBE_BYTES} bytes`];
}
