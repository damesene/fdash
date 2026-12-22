/**
 * Command categories of plugin commands (owner decision 2026-12-21): which declaration names a
 * category. One rule for the server, which logs the warnings when plugins load, and the web
 * client, which draws the submenus. Pure; no I/O.
 *
 * - A well-known category (`WELL_KNOWN_COMMAND_CATEGORIES`) wins over any plugin's declaration:
 *   fdash draws it with its own translated title and icon.
 * - Between plugins declaring the same id, the first by plugin id wins; the others are warned about.
 * - A category commands name that nobody declares takes a title made from its id, with a warning.
 */

/** Categories fdash ships titles and icons for; their look lives in web-core (`command-categories`). */
export const WELL_KNOWN_COMMAND_CATEGORIES = ["archive", "checksum"] as const;

export type WellKnownCommandCategory = (typeof WELL_KNOWN_COMMAND_CATEGORIES)[number];

/** A plugin as far as its categories go: what it declares and what its commands name. */
export interface CategorySource<Declaration extends { readonly id: string }> {
  readonly pluginId: string;
  readonly declared: readonly Declaration[];
  /** The categories its commands name (repeats are fine). */
  readonly used: readonly string[];
}

/** Where a category's title and icon come from. */
export type ResolvedCategory<Declaration> =
  | { readonly kind: "wellKnown"; readonly id: WellKnownCommandCategory }
  | {
      readonly kind: "declared";
      readonly id: string;
      readonly pluginId: string;
      readonly declaration: Declaration;
    }
  | { readonly kind: "derived"; readonly id: string; readonly title: string };

export type CategoryWarning =
  /** `pluginId` declares a category that `winner`, earlier by plugin id, declared first. */
  | {
      readonly kind: "clash";
      readonly categoryId: string;
      readonly pluginId: string;
      readonly winner: string;
    }
  /** Commands of `pluginIds` name a category nobody declares; its title is made from the id. */
  | { readonly kind: "undeclared"; readonly categoryId: string; readonly pluginIds: readonly string[] };

export interface ResolvedCategories<Declaration> {
  /** Every category used or declared, by id. */
  readonly byId: ReadonlyMap<string, ResolvedCategory<Declaration>>;
  readonly warnings: readonly CategoryWarning[];
}

export function isWellKnownCategory(id: string): id is WellKnownCommandCategory {
  return (WELL_KNOWN_COMMAND_CATEGORIES as readonly string[]).includes(id);
}

/** Resolves the categories of the given plugins, in any order (they are sorted by id here). */
export function resolveCommandCategories<Declaration extends { readonly id: string }>(
  plugins: readonly CategorySource<Declaration>[],
): ResolvedCategories<Declaration> {
  const sorted = [...plugins].sort((a, b) =>
    a.pluginId < b.pluginId ? -1 : a.pluginId > b.pluginId ? 1 : 0,
  );
  const byId = new Map<string, ResolvedCategory<Declaration>>();
  const warnings: CategoryWarning[] = [];
  for (const plugin of sorted) {
    for (const declaration of plugin.declared) {
      const known = byId.get(declaration.id);
      if (isWellKnownCategory(declaration.id)) {
        byId.set(declaration.id, { kind: "wellKnown", id: declaration.id });
      } else if (known === undefined) {
        byId.set(declaration.id, {
          kind: "declared",
          id: declaration.id,
          pluginId: plugin.pluginId,
          declaration,
        });
      } else if (known.kind === "declared" && known.pluginId !== plugin.pluginId) {
        warnings.push({
          kind: "clash",
          categoryId: declaration.id,
          pluginId: plugin.pluginId,
          winner: known.pluginId,
        });
      }
    }
  }
  const undeclared = new Map<string, string[]>();
  for (const plugin of sorted) {
    for (const id of new Set(plugin.used)) {
      if (isWellKnownCategory(id)) {
        byId.set(id, { kind: "wellKnown", id });
      } else if (!byId.has(id) || undeclared.has(id)) {
        undeclared.set(id, [...(undeclared.get(id) ?? []), plugin.pluginId]);
        byId.set(id, { kind: "derived", id, title: titleFromId(id) });
      }
    }
  }
  for (const [categoryId, pluginIds] of undeclared)
    warnings.push({ kind: "undeclared", categoryId, pluginIds });
  return { byId, warnings };
}

/** `my-tools` reads "My tools". */
export function titleFromId(id: string): string {
  const words = id.split("-").filter((word) => word !== "");
  const text = words.join(" ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** A warning as one log line. */
export function categoryWarningText(warning: CategoryWarning): string {
  return warning.kind === "clash"
    ? `Plugin '${warning.pluginId}' declares command category '${warning.categoryId}', which plugin '${warning.winner}' declared first; its declaration is ignored`
    : `Command category '${warning.categoryId}' is not declared; its title is made from the id (plugins ${warning.pluginIds.join(", ")})`;
}
