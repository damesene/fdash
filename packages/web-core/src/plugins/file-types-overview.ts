import type { PluginDto } from "@fdash-app/contracts";
import type { InputMode } from "../layout/layout-policy.ts";
import { fileTypeTable } from "./file-types.ts";
import { viewersFor } from "./viewers.ts";

/** A viewer that opens files of a type, and for which of its extensions it is the default. */
export interface FileTypeViewer {
  readonly id: string;
  readonly title: string;
  /** The type's extensions this viewer opens by default (F3, tap, Enter); empty: only "Open with…". */
  readonly defaultFor: readonly string[];
}

/**
 * One content rule of a type (ADR-0034) as the page explains it: the core's text test, or bytes
 * (lower-case hex) that must be at offsets; the higher priority wins, then the longer match.
 */
export type ContentRuleSummary =
  | { readonly kind: "text"; readonly priority: number }
  | {
      readonly kind: "magic";
      readonly priority: number;
      readonly bytes: readonly { readonly offset: number; readonly hex: string }[];
    };

/** One file type as the read-only "File types" page shows it (OQ-11). */
export interface FileTypeOverview {
  readonly id: string;
  readonly title: string;
  readonly iconSvg: string;
  readonly extensions: readonly string[];
  readonly mimeTypes: readonly string[];
  /** Its content rules, highest priority first (none: only the name tells the type). */
  readonly content: readonly ContentRuleSummary[];
  /** The plugin that declares the type. */
  readonly pluginName: string;
  readonly builtin: boolean;
  /**
   * The viewers that open its files, in the order they first come in "Open with…" for its
   * extensions. A type declared by MIME types only lists none: viewers are matched by file name.
   */
  readonly viewers: readonly FileTypeViewer[];
}

export interface FileTypesQuery {
  /** `coarse` leaves out viewers without touch layouts, as on this device. */
  readonly input: InputMode;
  /** The user's "Always use" choices: extension (`.log`) to viewer id. */
  readonly choices: Readonly<Record<string, string>>;
}

/**
 * What the system knows about files (OQ-11, owner decision 2026-12-22), read only: every file type
 * of the enabled plugins with its extensions, MIME types, content rules (ADR-0034) and plugin, and the viewers that open its
 * files, each marked with the extensions it opens by default. Defaults come from `viewersFor`, so
 * they follow the user's "Always use" choices exactly as opening a file does. Sorted by title.
 */
export function fileTypesOverview(plugins: readonly PluginDto[], query: FileTypesQuery): FileTypeOverview[] {
  const table = fileTypeTable(plugins);
  const names = new Map(plugins.map((plugin) => [plugin.id, plugin.name]));
  return table.types
    .map((type): FileTypeOverview => {
      const viewers = new Map<string, { readonly title: string; readonly defaultFor: string[] }>();
      for (const extension of type.extensions) {
        const matches = viewersFor(plugins, {
          name: `file${extension}`,
          input: query.input,
          fileTypes: table,
          choices: query.choices,
        });
        matches.viewers.forEach((viewer, index) => {
          const entry = viewers.get(viewer.id) ?? { title: viewer.title, defaultFor: [] };
          if (index === 0) entry.defaultFor.push(extension);
          viewers.set(viewer.id, entry);
        });
      }
      return {
        id: type.id,
        title: type.title,
        iconSvg: type.iconSvg,
        extensions: type.extensions,
        mimeTypes: type.mimeTypes,
        content: (type.content ?? [])
          .map(
            (rule): ContentRuleSummary =>
              rule.magic === undefined
                ? { kind: "text", priority: rule.priority }
                : { kind: "magic", priority: rule.priority, bytes: rule.magic },
          )
          .sort((a, b) => b.priority - a.priority),
        pluginName: names.get(type.pluginId) ?? type.pluginId,
        builtin: type.builtin,
        viewers: [...viewers].map(([id, viewer]) => ({ id, ...viewer })),
      };
    })
    .sort((a, b) => (a.title < b.title ? -1 : a.title > b.title ? 1 : a.id < b.id ? -1 : 1));
}
