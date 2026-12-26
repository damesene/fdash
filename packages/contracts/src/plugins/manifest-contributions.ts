import { z } from "zod";
import { FormSchemaSchema } from "./manifest-forms.ts";

/**
 * Declarative contributions of a plugin manifest (brief 8.6, OQ-7). Ids of commands, columns, forms,
 * reports, viewers and pages are prefixed with the plugin id (`movie-organizer.organize`); VFS
 * provider and operation ids are joined with it by the core (`<plugin>.<id>`); file type ids are
 * shared between plugins (`text`, `archive`), so a viewer of one plugin can open a type another
 * declares. The prefix and uniqueness rules are checked by the core after parsing, because they
 * relate fields to each other.
 */

/** A plugin id: also a folder name and the prefix of contribution ids. */
export const PLUGIN_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;

/** A VFS provider, operation, file type or command category id: the same rule as a plugin id. */
const ShortIdSchema = z.string().regex(PLUGIN_ID_PATTERN);

/** `<pluginId>.<name>`, lower case: `movie-organizer.year`. */
const QualifiedIdSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}\.[a-z0-9][a-z0-9.-]{0,63}$/);

/** A file extension with its dot, lower case; several parts are allowed (`.tar.gz`). */
const FileExtensionSchema = z.string().regex(/^(?:\.[a-z0-9]+)+$/, "Lower-case extension with dot expected");

/** A MIME type or a type with a wildcard subtype (`image/*`). */
const MimeTypeSchema = z.string().regex(/^[a-z0-9][a-z0-9!#$&^_.+-]*\/(?:\*|[a-z0-9][a-z0-9!#$&^_.+-]*)$/);

/** A file inside the plugin folder: relative, `/`-separated, no `..`, with the given extensions. */
export function pluginFile(extensions: string, what: string) {
  return z
    .string()
    .regex(
      new RegExp(`^(?!/)(?!.*\\.\\.)[A-Za-z0-9._/-]+\\.(?:${extensions})$`),
      `Relative ${what} path expected`,
    );
}

/**
 * A key chord in canonical keymap notation: modifiers in the order Ctrl, Alt, Shift, Meta, each at
 * most once, then the key (`Alt+F5`, `Ctrl+Shift+K`). Matched on the physical key. Canonical form
 * makes equal chords equal strings, so "take the recommended key only when it is free" is a plain
 * comparison.
 */
export const KeyChordSchema = z
  .string()
  .regex(
    /^(?:Ctrl\+)?(?:Alt\+)?(?:Shift\+)?(?:Meta\+)?[^+\s]+$/,
    "Expected a key chord such as 'Ctrl+Alt+F5'",
  );

/** A command icon: an SVG file in the plugin folder, checked and sanitised when the plugin loads. */
const CommandIconSchema = pluginFile("svg", "SVG icon");

/**
 * A title and icon the command takes while `when` holds (ADR-0025): the first matching variant
 * wins, else the command's own. A toggle reads "Hide ..." while it is on.
 */
const CommandVariantSchema = z.strictObject({
  when: z.string().min(1),
  title: z.string().min(1).optional(),
  icon: CommandIconSchema.optional(),
});

const CommandContributionSchema = z.strictObject({
  id: QualifiedIdSchema,
  title: z.string().min(1),
  placements: z.array(z.enum(["contextMenu", "toolbar", "actionDialog", "palette"])).min(1),
  /**
   * Where the command shows (ADR-0025): a when clause over context keys (`WHEN_CONTEXT_KEYS`). A
   * syntax error makes the plugin `failed`; while the clause is false the command is hidden and its
   * keys do nothing.
   */
  when: z.string().optional(),
  /** Its icon (ADR-0026); without one the generic plugin icon. Drawn with the plugin badge. */
  icon: CommandIconSchema.optional(),
  variants: z.array(CommandVariantSchema).max(8).default([]),
  /**
   * Recommended default keys. Only a recommendation: the keymap owns key bindings, the user can
   * remap them, and a chord already bound to another command is not taken (conflict shown).
   */
  keys: z.array(KeyChordSchema).default([]),
  /**
   * The menu category it is listed in (owner decision 2026-12-21): a shared short id, not prefixed
   * with the plugin id, so commands of several plugins with the same category (`archive`) share
   * one submenu. Its title and icon come from fdash's well-known categories, else from a
   * plugin's `categories` contribution, else from the id.
   */
  category: ShortIdSchema.optional(),
  /**
   * The id of a page of `contributes.pages` or a screen of `contributes.screens`: fdash opens it in a tab with the
   * marked files, and the command handler of the plugin is not asked (ADR-0038).
   */
  page: QualifiedIdSchema.optional(),
});

/**
 * A command category a plugin names (owner decision 2026-12-21): the title and icon of the submenu
 * its commands are listed in. A well-known category of fdash (`archive`, `checksum`) keeps its own
 * title and icon; between plugins declaring the same id, the first by plugin id wins.
 */
const CategoryContributionSchema = z.strictObject({
  id: ShortIdSchema,
  title: z.string().min(1),
  icon: CommandIconSchema.optional(),
});

const ColumnContributionSchema = z.strictObject({
  id: QualifiedIdSchema,
  title: z.string().min(1),
  type: z.enum(["text", "number", "date", "badge"]),
});

/** A form a command opens with `openForm` by id; its result goes to the command's follow-up. */
const FormContributionSchema = z.strictObject({
  id: QualifiedIdSchema,
  title: z.string().min(1),
  schema: FormSchemaSchema,
});

/** The table shape of a report a task returns, rendered by the core's table component. */
const ReportContributionSchema = z.strictObject({
  id: QualifiedIdSchema,
  title: z.string().min(1),
  columns: z
    .array(
      z.strictObject({
        id: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,63}$/),
        title: z.string().min(1),
        type: z.enum(["text", "number", "date", "badge", "path"]),
      }),
    )
    .min(1),
});

/** `PK\x03\x04` at offset 0 is `{ "offset": 0, "hex": "504b0304" }`. */
const FileSignatureSchema = z.strictObject({
  offset: z.int().nonnegative().max(65_536),
  hex: z.string().regex(/^(?:[0-9a-f]{2}){1,64}$/, "Lower-case hex bytes expected"),
});

/**
 * One content rule of a file type (ADR-0034): `magic`, bytes at offsets within the first 8 KiB that
 * must all match, or `text: true`, the core's text test (no NUL byte, almost no control
 * characters). Exactly one of the two (checked with the manifest). Overlapping rules are decided by
 * `priority` (higher wins, default 50), then by the longer match.
 */
const ContentRuleSchema = z.strictObject({
  magic: z.array(FileSignatureSchema).min(1).max(8).optional(),
  text: z.literal(true).optional(),
  priority: z.int().min(0).max(100).default(50),
});

/**
 * Opens matching files as read-only folders (archives browsed like directories). Detection: the
 * extension, confirmed by a signature when any is declared. The provider is implemented in the
 * plugin's server code.
 */
const VfsProviderContributionSchema = z.strictObject({
  id: ShortIdSchema,
  label: z.string().min(1),
  extensions: z.array(FileExtensionSchema).min(1),
  signatures: z.array(FileSignatureSchema).default([]),
});

/**
 * Work the plugin does inside a job as a `pluginOperation` plan step (pack, unpack). `form` holds
 * the options the user fills in; the plugin's command builds the plan with the declared outputs.
 */
const OperationContributionSchema = z.strictObject({
  id: ShortIdSchema,
  title: z.string().min(1),
  /**
   * What each declared output of the operation is: one `file` written exactly (pack), or a
   * `directory` the operation fills below (unpack). The core validates plans with it (a directory
   * output is a merge scope, a file output must not be an input or a root) and confines writes to it.
   */
  output: z.enum(["file", "directory"]),
  form: FormSchemaSchema.optional(),
  /**
   * The download role (ADR-0033): the operation packs its inputs into one file of this type, which
   * the core streams to a browser ("Download" on a folder or several items). Only with `output:
   * "file"`; the plugin names the capability `operation.download` in `requires` or `uses`.
   * `label` names the format in "Download as…", `extension` (`.zip`) ends the file name.
   */
  download: z
    .strictObject({
      label: z.string().min(1).max(64),
      extension: FileExtensionSchema,
      mime: MimeTypeSchema,
    })
    .optional(),
});

/**
 * A file type with its icon (OQ-7): the core knows only folders, files and links; plugins name
 * types and draw their icons. `icon` is an SVG file in the plugin folder, shown as an image or a CSS
 * mask (never inline), `badge` a short text over it. At least one extension or MIME type.
 */
const FileTypeContributionSchema = z.strictObject({
  id: ShortIdSchema,
  title: z.string().min(1),
  extensions: z.array(FileExtensionSchema).default([]),
  mimeTypes: z.array(MimeTypeSchema).default([]),
  icon: pluginFile("svg", "SVG icon"),
  badge: z.string().min(1).max(4).optional(),
  /**
   * Content rules (ADR-0034, content probe): the core reads the first 8 KiB of a file whose
   * extension is missing or claimed by several types and evaluates them itself; a match outranks
   * the extension.
   */
  content: z.array(ContentRuleSchema).max(16).default([]),
});

/**
 * The rendition role (ADR-0034): the plugin makes smaller raster images (thumbnails, screen sizes)
 * of the files it names by file type or extension (listings carry no MIME type), in its `renditions` export
 * (capability `renditions`). The core finds providers by this role, never by plugin id.
 */
const RenditionContributionSchema = z.strictObject({
  id: ShortIdSchema,
  fileTypes: z.array(ShortIdSchema).default([]),
  extensions: z.array(FileExtensionSchema).default([]),
});

/**
 * Plugin UI is a plain HTML page shown in a sandboxed iframe (brief 8.7). `page` is relative to the
 * plugin folder and served through `CoreClient.pluginAssetUrl`.
 */
const PageSchema = pluginFile("html", ".html");

/** A viewer (F3) opens the file types it names (OQ-7), plus files matched by extension or MIME type. */
const ViewerContributionSchema = z.strictObject({
  id: QualifiedIdSchema,
  title: z.string().min(1),
  page: PageSchema,
  fileTypes: z.array(ShortIdSchema).default([]),
  extensions: z.array(FileExtensionSchema).default([]),
  mimeTypes: z.array(MimeTypeSchema).default([]),
  mobile: z.boolean(),
});

/** A page in a tab of its own, opened by a command that names it (capability `frame.tab`, ADR-0038). */
const PageContributionSchema = z.strictObject({
  id: QualifiedIdSchema,
  title: z.string().min(1),
  page: PageSchema,
  mobile: z.boolean(),
});

/**
 * A screen in a tab of its own that fdash draws from the description of the plugin's server code (`definePlugin({
 * screens })`, capability `screens`, ADR-0050), opened by a command that names it in `page`.
 */
const ScreenContributionSchema = z.strictObject({
  id: QualifiedIdSchema,
  title: z.string().min(1),
});

export const ContributionsSchema = z
  .strictObject({
    commands: z.array(CommandContributionSchema).default([]),
    categories: z.array(CategoryContributionSchema).default([]),
    columns: z.array(ColumnContributionSchema).default([]),
    forms: z.array(FormContributionSchema).default([]),
    reports: z.array(ReportContributionSchema).default([]),
    fileTypes: z.array(FileTypeContributionSchema).default([]),
    vfsProviders: z.array(VfsProviderContributionSchema).default([]),
    operations: z.array(OperationContributionSchema).default([]),
    viewers: z.array(ViewerContributionSchema).default([]),
    pages: z.array(PageContributionSchema).default([]),
    // Optional, not empty by default, so that manifests of 0.6.0 read the same.
    screens: z.array(ScreenContributionSchema).optional(),
    renditions: z.array(RenditionContributionSchema).default([]),
    /** The plugin's settings, edited by the owner (secret string fields are write-only). */
    settings: FormSchemaSchema.optional(),
  })
  .default({
    commands: [],
    categories: [],
    columns: [],
    forms: [],
    reports: [],
    fileTypes: [],
    vfsProviders: [],
    operations: [],
    viewers: [],
    pages: [],
    renditions: [],
  });
