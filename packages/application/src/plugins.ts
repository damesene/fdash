import type {
  ConflictPolicy,
  DomainError,
  FormSchema,
  FormValues,
  Operation,
  Plugin,
  ProviderId,
  TemplateOperation,
  VfsPath,
} from "@fdash-app/domain";
import type { ManifestContentRule, PluginPermissions } from "./plugins/plugin-manifest.ts";

/**
 * Plugin types as the core sees them. The plugin runtime interface (`pluginRuntime` in
 * `@fdash-app/contracts`, ADR-0023) is mapped to these by the adapters that cross the process boundary.
 */

/** A change staged for the next start (brief 8.4). */
export type PluginPendingChange =
  | { readonly kind: "install"; readonly version: string }
  | { readonly kind: "upgrade"; readonly version: string }
  | { readonly kind: "remove" };

/** A plugin as listed to the owner: its status plus what the manifest says about it. */
export interface PluginView extends Plugin {
  readonly name: string;
  readonly description?: string;
  readonly permissions: PluginPermissions;
  readonly pending?: PluginPendingChange;
  /** Set when applying the pending change at the last start failed. */
  readonly pendingError?: DomainError;
  readonly commands: readonly PluginCommandDeclaration[];
  /** Command categories it declares (owner decision 2026-12-21); none for an invalid manifest. */
  readonly categories: readonly PluginCategoryDeclaration[];
  /** The capabilities its manifest requires or uses (ADR-0020); none for an invalid manifest. */
  readonly capabilities: readonly string[];
  /** Viewer pages it contributes (brief 8.7); none for an invalid manifest. */
  readonly viewers: readonly PluginViewerDeclaration[];
  /** File types with icons it contributes (OQ-7); none for an invalid manifest. */
  readonly fileTypes: readonly PluginFileTypeDeclaration[];
  /** Download formats: its operations with the `download` role (ADR-0033); none for an invalid manifest. */
  readonly downloads: readonly (PluginDownloadRole & { readonly operationId: string })[];
  /** The schema of its settings (brief 8.8); absent when it has none. */
  readonly settings?: FormSchema;
  /** Columns of the details list it computes (brief 8.6); none for an invalid manifest. */
  readonly columns: readonly PluginColumnDeclaration[];
  /**
   * Its VFS providers (brief 8.6) as a client needs them to tell a file that may open as a folder
   * from one that cannot (m6-plan item 17); none for an invalid manifest.
   */
  readonly vfsProviders: readonly PluginVfsProviderSummary[];
  /** Its rendition role (ADR-0034); none for an invalid manifest. */
  readonly renditions: readonly PluginRenditionDeclaration[];
}

/** A VFS provider as listed: its full id, label and extensions (lower case, with the dot). */
interface PluginVfsProviderSummary {
  readonly id: string;
  readonly label: string;
  readonly extensions: readonly string[];
}

/** The files a plugin makes renditions of (ADR-0034): by file type id or extension. */
interface PluginRenditionDeclaration {
  /** The id from the manifest, without the plugin id. */
  readonly id: string;
  readonly fileTypes: readonly string[];
  readonly extensions: readonly string[];
}

/** A column a plugin computes for listed entries; `id` is the full manifest id. */
export interface PluginColumnDeclaration {
  readonly id: string;
  readonly title: string;
  readonly type: "text" | "number" | "date" | "badge";
}

/** A viewer page (brief 8.6, 8.7): the files it opens, and its page in the plugin folder. */
interface PluginViewerDeclaration {
  readonly id: string;
  readonly title: string;
  /** Relative to the plugin folder, `/`-separated (`dist/ui/index.html`). */
  readonly page: string;
  readonly fileTypes: readonly string[];
  readonly extensions: readonly string[];
  readonly mimeTypes: readonly string[];
  readonly mobile: boolean;
}

/** A file type (OQ-7): what it matches and its icon, sanitised SVG markup. */
interface PluginFileTypeDeclaration {
  readonly id: string;
  readonly title: string;
  readonly extensions: readonly string[];
  readonly mimeTypes: readonly string[];
  readonly iconSvg: string;
  readonly badge?: string;
  /** Content rules (ADR-0034); empty when the type declares none. */
  readonly content: readonly ManifestContentRule[];
}

/**
 * Where an enabled plugin's pages are (brief 8.7): its folder, the folders below it that hold page
 * files (each page's folder and `assets`) and whether its manifest grants reading files.
 */
export interface PluginPages {
  readonly pluginId: string;
  readonly version: string;
  readonly location: string;
  readonly folders: readonly (readonly string[])[];
  readonly readsFiles: boolean;
}

/** Where a plugin command shows up (brief 8.6). */
export const PLUGIN_COMMAND_PLACEMENTS = ["contextMenu", "toolbar", "actionDialog", "palette"] as const;
type PluginCommandPlacement = (typeof PLUGIN_COMMAND_PLACEMENTS)[number];

/** A command a plugin contributes (manifest `contributes.commands`, brief 8.6). */
export interface PluginCommandDeclaration {
  readonly id: string;
  readonly title: string;
  readonly placements: readonly PluginCommandPlacement[];
  readonly when?: string;
  /** Recommended keys; the keymap applies them only when free. */
  readonly keys: readonly string[];
  /** Sanitised SVG markup of its icon (ADR-0026). */
  readonly iconSvg?: string;
  /** Titles and icons by state (ADR-0025). */
  readonly variants: readonly PluginCommandVariant[];
  /** The menu category it is listed in (owner decision 2026-12-21). */
  readonly category?: string;
}

/** A command category a plugin declares: the submenu's title and icon. */
interface PluginCategoryDeclaration {
  readonly id: string;
  readonly title: string;
  /** Sanitised SVG markup of its icon (ADR-0026). */
  readonly iconSvg?: string;
}

interface PluginCommandVariant {
  readonly when: string;
  readonly title?: string;
  readonly iconSvg?: string;
}

/** Where a plugin command was invoked (brief 8.5). */
export interface PluginCommandContext {
  readonly selection: readonly VfsPath[];
  /** The folder of the active panel; absent in the roots overview. */
  readonly cwd?: VfsPath;
  /** `single` or `dual` today; open, so a new layout needs no new plugin API. */
  readonly layout: string;
  /** `fine` or `coarse`. */
  readonly pointer: string;
  /** The answer to a form the plugin opened (`openForm`), checked against its schema. */
  readonly formValues?: FormValues;
  /** The `context` the plugin gave that form. */
  readonly formContext?: unknown;
}

/** A form a plugin command opens (brief 8.6); answering it runs `submitCommand`. */
export interface PluginFormRequest {
  readonly title: string;
  readonly schema: FormSchema;
  readonly initialValues?: unknown;
  readonly submitCommand: string;
  readonly context?: unknown;
}

/**
 * A plan a plugin proposes (a command's `submitPlan`, a task's result), before the core gives it an
 * id and validates it. Paths and names are already core values; the plugin's operations run as
 * this plugin's (`pluginOperation.pluginId` is always the proposing plugin).
 */
export interface PluginPlanDraft {
  readonly title: string;
  readonly operations: readonly Operation[];
  readonly conflictPolicy: ConflictPolicy;
}

/**
 * A job a plugin's command creates to wait for Start (ADR-0027): its operations' outputs are names
 * below the folder chosen at Start. Paths and names are already core values; the operations run as
 * the proposing plugin's.
 */
export interface PluginPlanTemplate {
  readonly title: string;
  readonly operations: readonly TemplateOperation[];
  readonly conflictPolicy: ConflictPolicy;
}

/** What a plugin command answers (brief 8.5), as the plugin host adapter read it. */
export type PluginAction =
  | { readonly type: "none" }
  | { readonly type: "showMessage"; readonly level: "info" | "warning" | "error"; readonly text: string }
  /** A form in the JSON Schema subset (API 5.1.0, capability `forms`). */
  | { readonly type: "openForm"; readonly form: PluginFormRequest }
  | {
      readonly type: "startTask";
      readonly taskId: string;
      readonly input: unknown;
      readonly label?: string;
    }
  | { readonly type: "submitPlan"; readonly plan: PluginPlanDraft }
  | { readonly type: "openPath"; readonly path: VfsPath }
  /** A job that waits for Start (API 0.2, capability `jobs.drafts`). */
  | { readonly type: "createDraft"; readonly template: PluginPlanTemplate };

/** A table a plugin task produced (brief 8.6 reports); cells are text, numbers, booleans or null. */
export interface JobReport {
  readonly title?: string;
  readonly columns: readonly {
    readonly id: string;
    readonly title: string;
    readonly kind: "text" | "number" | "date" | "badge";
  }[];
  readonly rows: readonly Readonly<Record<string, string | number | boolean | null>>[];
}

/** What a succeeded plugin task returned (brief 8.5: `{ plan?, report? }`). */
export interface PluginTaskOutput {
  readonly plan?: PluginPlanDraft;
  readonly report?: JobReport;
}

/** A byte pattern at a fixed offset that identifies a file format (`PK\x03\x04` at 0 for zip). */
export interface FileSignature {
  readonly offset: number;
  readonly bytes: Uint8Array;
}

/**
 * A VFS provider an enabled plugin contributes (manifest `contributes.vfsProviders`): it opens
 * matching files as read-only folders (brief 8.6).
 */
export interface VfsProviderDeclaration {
  readonly providerId: ProviderId;
  readonly pluginId: string;
  readonly label: string;
  /** Lower-case, with the dot: `.zip`, `.tar.gz`. */
  readonly extensions: readonly string[];
  /** Any one matching confirms the format; none declared means extension only. */
  readonly signatures: readonly FileSignature[];
}

/**
 * An operation an enabled plugin contributes (manifest `contributes.operations`), run as a
 * `pluginOperation` step inside a job worker. `inputSchema` is the JSON Schema of its form.
 */
export interface PluginOperationDeclaration {
  readonly pluginId: string;
  readonly operationId: string;
  readonly title: string;
  /** Kind of each declared output; feeds `pluginOutputKind` of the plan validator. */
  readonly output: "file" | "directory";
  readonly inputSchema: unknown;
  /** Its download role (ADR-0033): the operation packs its inputs into one file of this type. */
  readonly download?: PluginDownloadRole;
}

/** What a download format is (manifest `operations[].download`, ADR-0033). */
export interface PluginDownloadRole {
  /** Names the format in "Download as…" ("Zip archive"). */
  readonly label: string;
  /** Ends the file name (`.zip`). */
  readonly extension: string;
  readonly mime: string;
}
