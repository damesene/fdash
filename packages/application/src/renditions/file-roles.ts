import { type ContentCandidate, type ContentRule, hexBytes } from "@fdash-app/domain";
import type { ManifestContentRule } from "../plugins/plugin-manifest.ts";
import type { PluginView } from "../plugins.ts";

/**
 * Which plugin roles apply to a file by its name and probed content (ADR-0034): rendition
 * providers and content rules of file types. Pure: the plugins come from the catalog.
 */

/** A rendition role of an enabled plugin. */
export interface RenditionProvider {
  readonly pluginId: string;
  readonly version: string;
  /** The rendition id from the manifest. */
  readonly renditionId: string;
  readonly fileTypes: readonly string[];
  readonly extensions: readonly string[];
}

/** Enabled plugins in the usual order: third-party before built-in (they override), then by id. */
function ordered(plugins: readonly PluginView[]): readonly PluginView[] {
  return plugins
    .filter((plugin) => plugin.status === "enabled")
    .toSorted((a, b) =>
      a.source !== b.source ? (a.source === "installed" ? -1 : 1) : a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
    );
}

/** The rendition roles of the enabled plugins, in the order they are tried. */
export function renditionProviders(plugins: readonly PluginView[]): readonly RenditionProvider[] {
  return ordered(plugins).flatMap((plugin) =>
    plugin.renditions.map((rendition) => ({
      pluginId: plugin.id,
      version: plugin.version,
      renditionId: rendition.id,
      fileTypes: rendition.fileTypes,
      extensions: rendition.extensions,
    })),
  );
}

/** The longest declared extension the name ends with, case-insensitively (`.tar.gz` before `.gz`). */
function matchedExtension(name: string, extensions: readonly string[]): string | undefined {
  const lower = name.toLowerCase();
  let best: string | undefined;
  for (const extension of extensions) {
    if (lower.length > extension.length && lower.endsWith(extension)) {
      if (best === undefined || extension.length > best.length) best = extension;
    }
  }
  return best;
}

/**
 * The file types a file has: the probed one when the content decided, else every type of the
 * enabled plugins that declares its extension.
 */
export function fileTypesOf(
  name: string,
  contentType: string | undefined,
  plugins: readonly PluginView[],
): readonly string[] {
  if (contentType !== undefined) return [contentType];
  return ordered(plugins).flatMap((plugin) =>
    plugin.fileTypes
      .filter((type) => matchedExtension(name, type.extensions) !== undefined)
      .map((type) => type.id),
  );
}

/**
 * The provider for a file: the first whose extensions or file types match. A probed type that the
 * provider does not name rules out an extension match (a `.ts` that is TypeScript is no video).
 */
export function providerFor(
  name: string,
  types: { readonly ids: readonly string[]; readonly probed: boolean },
  providers: readonly RenditionProvider[],
): RenditionProvider | undefined {
  return providers.find(
    (provider) =>
      provider.fileTypes.some((type) => types.ids.includes(type)) ||
      (!types.probed && matchedExtension(name, provider.extensions) !== undefined),
  );
}

/**
 * The types the probe chooses between for a file: those declaring its extension, or every type
 * with content rules when none does (a file without an extension, or an unknown one). Only types
 * with rules take part; the order breaks ties.
 */
export function contentCandidates(
  name: string,
  plugins: readonly PluginView[],
): readonly ContentCandidate<string>[] {
  const types = ordered(plugins).flatMap((plugin) => plugin.fileTypes);
  const claiming = types.filter((type) => matchedExtension(name, type.extensions) !== undefined);
  const chosen = claiming.length > 0 ? claiming : types;
  return chosen
    .filter((type) => type.content.length > 0)
    .map((type) => ({ id: type.id, rules: type.content.map(contentRule) }));
}

/**
 * The types a second look tries when none of {@link contentCandidates} matched a file whose
 * extension some type declares (opening a file, Info; ADR-0034): the other types, by their magic
 * rules only, so a file with a wrong extension (a PNG named `.txt`) gets its real type. The core's
 * text rule takes no part: text in a binary format's name (an SVG, an RTF) keeps its type. Empty
 * when no type declares the extension (the first look already tried every type).
 */
export function wrongExtensionCandidates(
  name: string,
  plugins: readonly PluginView[],
): readonly ContentCandidate<string>[] {
  const types = ordered(plugins).flatMap((plugin) => plugin.fileTypes);
  const claiming = new Set(
    types.filter((type) => matchedExtension(name, type.extensions) !== undefined).map((type) => type.id),
  );
  if (claiming.size === 0) return [];
  return types
    .filter((type) => !claiming.has(type.id))
    .map((type) => ({
      id: type.id,
      rules: type.content.filter((rule) => rule.magic !== undefined).map(contentRule),
    }))
    .filter((candidate) => candidate.rules.length > 0);
}

function contentRule(rule: ManifestContentRule): ContentRule {
  return rule.magic === undefined
    ? { kind: "text", priority: rule.priority }
    : {
        kind: "magic",
        priority: rule.priority,
        magic: rule.magic.map((part) => ({ offset: part.offset, bytes: hexBytes(part.hex) })),
      };
}

/** A fingerprint of the enabled plugins: a cached probe answer is valid only while it is the same. */
export function pluginsFingerprint(plugins: readonly PluginView[]): string {
  return ordered(plugins)
    .map((plugin) => `${plugin.id}@${plugin.version}`)
    .join(",");
}
