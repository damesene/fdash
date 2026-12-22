import type { FormSchema, PluginId } from "@fdash-app/domain";

/**
 * A plugin manifest as the core reads it (brief 8.2), mapped from the `@fdash-app/contracts` schema by
 * the discovery adapter. Defaults are applied; ids are as written. Form schemas of operations and
 * `forms` stay opaque JSON here; the settings schema is typed, because the core checks settings
 * against it. Optional fields may be `undefined`, as zod reads them.
 */
export interface PluginManifestInfo {
  readonly id: PluginId;
  readonly name: string;
  readonly version: string;
  /** SDK range the plugin works with (`^0.1.0`). */
  readonly sdk: string;
  readonly description?: string | undefined;
  readonly entry: { readonly server?: string | undefined; readonly runtime: "js" | "wasm" };
  readonly capabilities: { readonly requires: readonly string[]; readonly uses: readonly string[] };
  readonly activation: readonly string[];
  readonly permissions: PluginPermissions;
  readonly contributes: PluginContributions;
}

export interface PluginPermissions {
  readonly fs: "none" | "read";
  readonly network: readonly string[];
}

interface Contribution {
  readonly id: string;
  readonly title: string;
}

export interface PluginContributions {
  readonly commands: readonly (Contribution & {
    readonly placements: readonly string[];
    readonly when?: string | undefined;
    readonly keys: readonly string[];
    /** The icon file in the plugin folder, and its sanitised markup once the discovery read it. */
    readonly icon?: string | undefined;
    readonly iconSvg?: string | undefined;
    readonly variants: readonly {
      readonly when: string;
      readonly title?: string | undefined;
      readonly icon?: string | undefined;
      readonly iconSvg?: string | undefined;
    }[];
    /** The menu category it is listed in (owner decision 2026-12-21). */
    readonly category?: string | undefined;
  })[];
  /** Command categories it declares, with the icon's sanitised markup once the discovery read it. */
  readonly categories: readonly (Contribution & {
    readonly icon?: string | undefined;
    readonly iconSvg?: string | undefined;
  })[];
  readonly columns: readonly (Contribution & { readonly type: string })[];
  readonly forms: readonly (Contribution & { readonly schema: unknown })[];
  readonly reports: readonly (Contribution & { readonly columns: readonly unknown[] })[];
  readonly fileTypes: readonly (Contribution & {
    readonly extensions: readonly string[];
    readonly mimeTypes: readonly string[];
    readonly icon: string;
    /** Sanitised markup of `icon`, once the discovery read it. */
    readonly iconSvg?: string | undefined;
    readonly badge?: string | undefined;
    /** Content rules (ADR-0034, content probe); empty when the type declares none. */
    readonly content: readonly ManifestContentRule[];
  })[];
  /** The rendition role (ADR-0034): the files the plugin makes renditions of. */
  readonly renditions: readonly {
    readonly id: string;
    readonly fileTypes: readonly string[];
    readonly extensions: readonly string[];
  }[];
  readonly vfsProviders: readonly {
    readonly id: string;
    readonly label: string;
    readonly extensions: readonly string[];
    readonly signatures: readonly { readonly offset: number; readonly bytes: Uint8Array }[];
  }[];
  readonly operations: readonly (Contribution & {
    readonly output: "file" | "directory";
    readonly form?: unknown;
    /** The download role (ADR-0033). */
    readonly download?:
      | { readonly label: string; readonly extension: string; readonly mime: string }
      | undefined;
  })[];
  readonly viewers: readonly (Contribution & {
    readonly page: string;
    readonly fileTypes: readonly string[];
    readonly extensions: readonly string[];
    readonly mimeTypes: readonly string[];
    readonly mobile: boolean;
  })[];
  readonly sidePanels: readonly (Contribution & { readonly page: string; readonly mobile: boolean })[];
  /** The plugin's settings, edited by the owner (brief 8.8); secret fields are write-only. */
  readonly settings?: FormSchema | undefined;
}

/** A content rule as the manifest declares it: magic bytes in lower-case hex, or the text test. */
export interface ManifestContentRule {
  readonly priority: number;
  readonly magic?: readonly { readonly offset: number; readonly hex: string }[] | undefined;
  readonly text?: true | undefined;
}
