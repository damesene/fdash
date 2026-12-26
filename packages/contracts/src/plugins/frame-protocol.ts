import { z } from "zod";
import { ErrorBodySchema, IdSchema, VfsPathSchema } from "../common.ts";
import { DirectoryListingSchema, EntrySchema } from "../entries.ts";
import { PixelSizeSchema, PlaceholderSchema } from "../http/rendition-routes.ts";
import { JobProgressSchema, JobStatusSchema } from "../jobs.ts";
import { KeyChordSchema } from "./manifest.ts";
import { PageDataKeySchema } from "./page-data.ts";
import { FormValuesSchema } from "./plugin-settings-dto.ts";
import { ViewStateSchema } from "./view-state.ts";

/**
 * DRAFT for M5: messages between fdash and a plugin page shown in a sandboxed iframe (viewer, or
 * a tab of its own; brief 8.7, ADR-0038). `postMessage` only; `@fdash-app/plugin-sdk/web` wraps them for plugin authors.
 * Both sides validate every message, including the params and result of every RPC method
 * (`FRAME_RPC`), and drop invalid ones; the host accepts a message only when `event.source` is the
 * frame's window, because an opaque origin (`null`) identifies nobody.
 *
 * The iframe has `sandbox="allow-scripts"` (opaque origin). File content never travels in messages:
 * `file.url` returns a short-lived, read-only capability URL for one file, served by the core with
 * HTTP Range support, `Access-Control-Allow-Origin: *` and no cookies, so a viewer streams even a
 * large video directly over HTTP (ADR-0014). The plugin page routes serve
 * `Content-Security-Policy: sandbox allow-scripts` plus the strict CSP, so a top-level visit to a
 * page URL never runs plugin code with the app's origin. Frame RPC that reads files is allowed only
 * when the plugin's manifest grants `permissions.fs`.
 *
 * Protocol 2 (M5-7) binds the channel to the page that said `ready`: `init` carries a random
 * `token` and the page sends it with every later message (`rpc.call`, `key`, `focus.leave`). A
 * frame's window stays the same object when the frame navigates, so `event.source` cannot tell the
 * first document from a page a link led to; the token can, because only the first document received
 * it. The host answers nothing without the token and closes the channel on a wrong or missing one.
 * Protocol 1 pages (capability `frame.v1`, withdrawn) are not served.
 */
export const FRAME_PROTOCOL_VERSION = 2;

/** The per-page secret of a frame channel (protocol 2): random, at least 128 bits, as text. */
export const FrameTokenSchema = z.string().min(22).max(128);

const FRAME_THEME_NAME = /^--fd-[a-z0-9-]+$/;
const FRAME_THEME_VALUE_MAX = 200;

/** Theme as CSS custom properties (`--fd-color-bg: #fff`), applied by the SDK to the page root. */
export const FrameThemeSchema = z.record(
  z.string().regex(FRAME_THEME_NAME),
  z.string().max(FRAME_THEME_VALUE_MAX),
);

/**
 * The theme in the fragment of a plugin page's URL (m6-plan item 17), so the page is styled from
 * its first paint: `#--fd-fg=...&--fd-surface=...`, names and values URI-encoded, read by the SDK's
 * head script (`@fdash-app/plugin-sdk/page/fdash-theme.js`) as URL search parameters. A fragment
 * never reaches a server, and the page URL stays the cached one. Tokens `FrameThemeSchema` refuses
 * are left out; "" when none is left. Only the theme travels here: the channel's token never does.
 */
export function frameThemeFragment(theme: Readonly<Record<string, string>>): string {
  const pairs = Object.entries(theme)
    .filter(([name, value]) => FRAME_THEME_NAME.test(name) && value.length <= FRAME_THEME_VALUE_MAX)
    .map(([name, value]) => `${encodeURIComponent(name)}=${encodeURIComponent(value)}`);
  return pairs.length === 0 ? "" : `#${pairs.join("&")}`;
}

export const FrameFileSchema = z.object({
  path: VfsPathSchema,
  /** The name for display (`\xNN` for bytes that are not UTF-8); the name itself is in `path`. */
  displayName: z.string().min(1),
  size: z.int().nonnegative().optional(),
  mimeType: z.string().optional(),
});

/**
 * A file or folder handed to a page in a tab of its own; `kind` as in listings, since such a page cannot
 * ask with `stat`.
 */
const HandedFileSchema = FrameFileSchema.extend({ kind: EntrySchema.shape.kind });

/**
 * A rendition of a file for a viewer page (capability `frame.renditions`, ADR-0034 viewer use):
 * a smaller image the page shows instead of the original until zoom needs more pixels. `url` is a
 * capability URL of the rendition (immutable bytes, readable without cookies, changes with the
 * file); absent when no rendition plugin covers the file or it could not make one: the page
 * shows the original. `edge` is the longest edge of the size fdash chose for the asked one (its
 * size buckets), with `url`; the image may be smaller, never enlarged. `pixelSize` is the source
 * image's own size and `placeholder` an image to show at once (`thumbhash`, base64), when fdash
 * holds them.
 */
export const FrameRenditionSchema = z.strictObject({
  url: z.string().min(1).optional(),
  edge: z.int().positive().optional(),
  pixelSize: PixelSizeSchema.optional(),
  placeholder: PlaceholderSchema.optional(),
});

/**
 * A job as the page of its plugin sees it: a `task`, or the `plan` a task or command of the plugin proposed and
 * the user confirmed. Both carry the same `planId`, a task from its success on.
 */
export const FrameJobSchema = z.object({
  jobId: IdSchema,
  kind: z.enum(["task", "plan"]),
  /** The task's id, of a `task`. */
  taskId: z.string().min(1).optional(),
  planId: IdSchema.optional(),
  status: JobStatusSchema,
  progress: JobProgressSchema,
  error: ErrorBodySchema.optional(),
});

/** Core calls a plugin page may make: params and result of each, validated on both sides. */
export const FRAME_RPC = {
  listDirectory: {
    params: z.strictObject({ path: VfsPathSchema, cursor: z.string().min(1).optional() }),
    result: DirectoryListingSchema,
  },
  stat: { params: z.strictObject({ path: VfsPathSchema }), result: EntrySchema },
  /** A capability URL for reading one file, valid for `expiresInSeconds` (at most 3600). */
  "file.url": {
    params: z.strictObject({ path: VfsPathSchema }),
    result: z.strictObject({ url: z.string().min(1), expiresInSeconds: z.int().positive().max(3600) }),
  },
  /**
   * A capability URL for asking about the text of one file without reading it (plugin API 0.6.1, capability
   * `frame.text`, ADR-0051): the SDK's `page.text` makes the addresses of the questions from it. Valid like
   * that of `file.url`, with the same rules.
   */
  "text.url": {
    params: z.strictObject({ path: VfsPathSchema }),
    result: z.strictObject({ url: z.string().min(1), expiresInSeconds: z.int().positive().max(3600) }),
  },
  /**
   * Runs one of the page's own plugin commands, like a menu does, on the file the page shows.
   * Fire and forget: `null` says fdash took the call, not that the command succeeded; its outcome
   * (a message, a plan to confirm, a job) shows in fdash as from a menu (M5-8).
   */
  invokeCommand: {
    params: z.strictObject({ commandId: z.string().min(1) }),
    result: z.null(),
  },
  openPath: { params: z.strictObject({ path: VfsPathSchema }), result: z.null() },
  showMessage: {
    params: z.strictObject({
      level: z.enum(["info", "warning", "error"]),
      text: z.string().min(1).max(2000),
    }),
    result: z.null(),
  },
  /**
   * A viewer reports the file it shows now (OQ-12, plugin API 0.4, capability `frame.viewer.showing`):
   * a file of the folder the viewer was opened in. fdash names the viewer after it and puts the
   * panel's cursor on it; any other path is refused (`PERMISSION_DENIED`).
   */
  "viewer.showing": { params: z.strictObject({ path: VfsPathSchema }), result: z.null() },
  /**
   * A rendition of a file the page may read, for an image shown `edge` device pixels long (its
   * CSS size times `devicePixelRatio`); fdash picks the nearest size it makes (capability
   * `frame.renditions`, ADR-0034 viewer use). Needs `permissions.fs: "read"`. Never makes the
   * rendition itself: reading `url` does.
   */
  "rendition.url": {
    params: z.strictObject({ path: VfsPathSchema, edge: z.int().min(1).max(16_384) }),
    result: FrameRenditionSchema,
  },
  /**
   * The page's own plugin's settings for the user (capability `frame.settings`): the values of
   * the fields that are not secret, as the plugins page shows them (a field never saved has its
   * default); secrets never reach a page. A page reads them when it starts and hears of a change
   * by `context.changed`. The values are those for the device the page is shown on (ADR-0053).
   */
  "settings.get": { params: z.strictObject({}), result: FormValuesSchema },
  /**
   * Changes settings of the page's own plugin (plugin API 0.6.1, capability `frame.settings.set`, ADR-0052):
   * only the named fields, declared ones that are not secret; anything else is `VALIDATION_ERROR` and changes
   * nothing. On a phone the values are for the phone, elsewhere for everywhere (ADR-0053). Answers all values,
   * as `settings.get` does.
   */
  "settings.set": { params: z.strictObject({ values: FormValuesSchema }), result: FormValuesSchema },
  /**
   * A viewer saves where the user is in `path`, the file it shows (capability `frame.state`, ADR-0038), at most
   * `VIEW_STATE_MAX_BYTES` (`VALIDATION_ERROR` beyond that; `checkViewState` is the check of `state`, as a
   * schema of any JSON calls itself at every level); `null` forgets it. The page gets it as
   * `init.state` when it is loaded again. It belongs to its file: fdash drops it when
   * the viewer shows another one (`viewer.showing`), and takes none for a file it does not show. A page in a
   * tab of its own saves without `path`: the state is the tab's, and from then on it replaces `init.files`.
   */
  "state.save": {
    params: z.strictObject({ path: VfsPathSchema.optional(), state: z.unknown() }),
    result: z.null(),
  },
  /**
   * Starts a task of the page's own plugin as a job (capability `frame.tasks`, ADR-0045). `input` is any JSON of
   * at most `TASK_INPUT_MAX_BYTES` (`checkTaskInput`), `title` what the job is called while it runs. The job's
   * states come as `job.changed`, the first one right after this answer.
   */
  "task.start": {
    params: z.strictObject({
      taskId: z.string().min(1).max(130),
      input: z.unknown(),
      title: z.string().min(1).max(200).optional(),
    }),
    result: z.strictObject({ jobId: IdSchema }),
  },
  /** Asks a task of the page's own plugin to stop (`NOT_FOUND` for any other job); `job.changed` says when it did. */
  "task.cancel": { params: z.strictObject({ jobId: IdSchema }), result: z.null() },
  /**
   * What the page's own plugin stored for the user, the scope `user` of `t.kv` (capability `frame.kv`, ADR-0046);
   * `value` is absent when there is nothing under the key. A page reaches neither the scope `global` nor secrets.
   */
  "kv.get": {
    params: z.strictObject({ key: PageDataKeySchema }),
    result: z.strictObject({ value: z.unknown().optional() }),
  },
  /** Any JSON of at most `PAGE_DATA_MAX_BYTES` (`checkPageData`); all data of a plugin together have a limit too. */
  "kv.set": { params: z.strictObject({ key: PageDataKeySchema, value: z.unknown() }), result: z.null() },
  "kv.delete": { params: z.strictObject({ key: PageDataKeySchema }), result: z.null() },
  /** The keys, sorted, only those that start with `prefix` when there is one. */
  "kv.list": {
    params: z.strictObject({ prefix: z.string().max(256).optional() }),
    result: z.strictObject({ keys: z.array(z.string()) }),
  },
} as const;

export type FrameRpcMethod = keyof typeof FRAME_RPC;
export const FRAME_RPC_METHODS = Object.keys(FRAME_RPC) as [FrameRpcMethod, ...FrameRpcMethod[]];

/**
 * Frame calls added after protocol 1's first set, each behind a capability (ADR-0020): a host
 * lists the ones it answers in `init.capabilities`, so a page can tell an older fdash, which drops
 * such a call, from one that takes it. Append only.
 */
export const FRAME_CALL_CAPABILITIES = {
  "viewer.showing": "frame.viewer.showing",
  "rendition.url": "frame.renditions",
  "settings.get": "frame.settings",
  "settings.set": "frame.settings.set",
  "text.url": "frame.text",
  "state.save": "frame.state",
  "task.start": "frame.tasks",
  "task.cancel": "frame.tasks",
  "kv.get": "frame.kv",
  "kv.set": "frame.kv",
  "kv.delete": "frame.kv",
  "kv.list": "frame.kv",
} as const satisfies Partial<Record<FrameRpcMethod, string>>;

/** What a page cannot find out by itself (plugin API 0.6.1); absent from older hosts. */
const PAGE_SITUATION = {
  /** `phone` (ADR-0053); treat anything else as a computer: other kinds may come. */
  device: z.string().min(1).optional(),
  /** Whether the page is on the screen, not behind another tab (ADR-0052). */
  shown: z.boolean().optional(),
};

export const HostToFrameSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("init"),
    protocolVersion: z.literal(FRAME_PROTOCOL_VERSION),
    /** The channel's token: the page sends it with every message after `ready` (M5-7). */
    token: FrameTokenSchema,
    pluginId: z.string().min(1),
    /** `viewer`: it shows `file`. `tab`: a page of `contributes.pages` in a tab of its own (`frame.tab`). */
    slot: z.enum(["viewer", "tab"]),
    theme: FrameThemeSchema,
    locale: z.string().min(2),
    /** Shortcuts owned by fdash (Escape, F3, tab switching); the SDK forwards them as `key`. */
    appKeys: z.array(KeyChordSchema),
    file: FrameFileSchema.optional(),
    /**
     * Slot `tab`: the files and folders marked when the page was opened, else the one under the cursor;
     * empty when there were none. Absent when fdash does not have them any more: the page saved a state,
     * which it gets instead, or fdash was started again before it saved one. They are never stored.
     */
    files: z.array(HandedFileSchema).optional(),
    /**
     * What a page of this viewer saved for `file`, or a page of slot `tab` for its tab, with `state.save`
     * before it was loaded again.
     */
    state: ViewStateSchema.optional(),
    /**
     * The page is in a window of its own (ADR-0038), which has neither fdash's dialogs nor its jobs and
     * folders: `invokeCommand` and `openPath` are refused with `UNSUPPORTED` until the user attaches the
     * tab back. A page can hide what needs them. Absent otherwise; it never changes for a loaded page.
     */
    detached: z.literal(true).optional(),
    /**
     * A capability URL of `file`, as `file.url` answers it, when fdash had it by `ready` (m6-plan
     * item 17): fdash asks for it while the frame loads, so a viewer fetches at once. Absent when
     * the plugin may not read files or the URL came later; `file.url` is then answered from the
     * same request. The SDK hands it to the page's first `fileUrl` call for that file.
     */
    fileUrl: FRAME_RPC["file.url"].result.optional(),
    /**
     * The rendition of `file` fdash asked for while the frame loaded, sized to the frame (its longer
     * edge times the device pixel ratio), when it had the answer by `ready` and the plugin uses
     * `frame.renditions`: its placeholder shows at once, its `pixelSize` sizes the picture before
     * any image arrived. Otherwise the page's first `rendition.url` for `file` gets the same answer.
     */
    rendition: FrameRenditionSchema.optional(),
    /**
     * Capabilities of the frame calls this host answers beyond protocol 1's first set
     * (`FRAME_CALL_CAPABILITIES`); absent from hosts before plugin API 0.4. Plain strings, so a page
     * built for an older plugin API accepts names it does not know.
     */
    capabilities: z.array(z.string().min(1)).optional(),
    ...PAGE_SITUATION,
  }),
  z.object({ type: z.literal("theme"), theme: FrameThemeSchema }),
  /**
   * Something `init` or `settings.get` said has changed while the page lives on (a tab may stay open for
   * hours). The message is the whole context as it is now, not what changed: the language, the keys
   * fdash owns, the kind of device, whether the page is shown and, for a page that uses `frame.settings`, its plugin's settings (absent only when
   * fdash could not read them). A page built for a plugin API that does not know the message drops it; no
   * capability announces it, as the page asks for nothing and cannot do otherwise without it.
   */
  z.object({
    type: z.literal("context.changed"),
    locale: z.string().min(2),
    appKeys: z.array(KeyChordSchema),
    settings: FormValuesSchema.optional(),
    ...PAGE_SITUATION,
  }),
  /**
   * A job of the page's own plugin is new to the page or changed (capability `frame.tasks`). Right after `init`
   * the page gets those fdash still has, so a page that was loaded again finds the task it left.
   */
  z.object({ type: z.literal("job.changed"), job: FrameJobSchema }),
  /** Files and folders were dragged from a list and dropped on the page (slot `tab`, capability `frame.drop`). */
  z.object({ type: z.literal("files.dropped"), files: z.array(HandedFileSchema).min(1) }),
  /** `result` is validated against `FRAME_RPC[method].result` of the call with this `id`. */
  z.object({ type: z.literal("rpc.result"), id: z.int().nonnegative(), result: z.json() }),
  z.object({ type: z.literal("rpc.error"), id: z.int().nonnegative(), error: ErrorBodySchema }),
  /** fdash moved focus into the iframe. */
  z.object({ type: z.literal("focus.enter") }),
]);

export const FrameToHostSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("ready"), protocolVersion: z.literal(FRAME_PROTOCOL_VERSION) }),
  z.object({
    type: z.literal("rpc.call"),
    token: FrameTokenSchema,
    id: z.int().nonnegative(),
    method: z.enum(FRAME_RPC_METHODS),
    /** Validated against `FRAME_RPC[method].params`, and there alone: any page may send anything. */
    params: z.unknown(),
  }),
  /** An app-owned shortcut pressed inside the iframe (physical key code plus modifiers). */
  z.object({
    type: z.literal("key"),
    token: FrameTokenSchema,
    code: z.string().min(1),
    ctrl: z.boolean(),
    alt: z.boolean(),
    shift: z.boolean(),
    meta: z.boolean(),
  }),
  /** The page gives focus back to fdash (for example on Tab past its last control). */
  z.object({ type: z.literal("focus.leave"), token: FrameTokenSchema }),
]);

export type FrameJob = z.infer<typeof FrameJobSchema>;
export type HostToFrame = z.infer<typeof HostToFrameSchema>;
export type FrameToHost = z.infer<typeof FrameToHostSchema>;

/** Validates the params of a frame RPC call; `undefined` when invalid. */
export function parseFrameRpcParams<M extends FrameRpcMethod>(
  method: M,
  params: unknown,
): z.output<(typeof FRAME_RPC)[M]["params"]> | undefined {
  const parsed = FRAME_RPC[method].params.safeParse(params);
  return parsed.success ? (parsed.data as z.output<(typeof FRAME_RPC)[M]["params"]>) : undefined;
}
