import { SettingsSetQuery } from "../device-kind.ts";
import { JobSchema } from "../jobs.ts";
import {
  CapabilityQuery,
  ClosePluginScreenQuery,
  ConfirmPluginInstallQuery,
  InstallPluginQuery,
  InvokePluginCommandRequestSchema,
  ListPluginsResponseSchema,
  OpenPluginScreenRequestSchema,
  PluginAssetParams,
  PluginChangeResponseSchema,
  PluginColumnParams,
  PluginColumnRequestSchema,
  PluginColumnResponseSchema,
  PluginCommandParams,
  PluginCommandResultSchema,
  PluginDataEntrySchema,
  PluginDataKeyQuery,
  PluginDataKeysQuery,
  PluginDataKeysSchema,
  PluginFileUrlQuery,
  PluginFileUrlResponseSchema,
  PluginFormAnswerSchema,
  PluginFormParams,
  PluginIdParams,
  PluginSchema,
  PluginScreenParams,
  PluginTaskParams,
  RemovePluginQuery,
  SendScreenMessagesRequestSchema,
  SetPluginDataRequestSchema,
  StagedPluginParams,
  StagedPluginSchema,
  StartPluginTaskRequestSchema,
} from "../plugins/plugin-dto.ts";
import {
  ListPluginSettingsResponseSchema,
  PluginSettingsPatchSchema,
  PluginSettingsResponseSchema,
} from "../plugins/plugin-settings-dto.ts";
import { LARGE_BODY_LIMIT_BYTES, type RouteContract } from "./route.ts";

/**
 * Plugin management (brief 9, part of `routes`). Enabling and disabling take effect at once (brief
 * 8.4), are idempotent by nature (enabling an enabled plugin changes nothing) and answer the plugin
 * as it is afterwards; `plugins.changed` tells every client to reload the list.
 */
export const pluginRoutes = {
  listPlugins: { method: "GET", path: "/plugins", response: ListPluginsResponseSchema, mutating: false },
  enablePlugin: {
    method: "POST",
    path: "/plugins/:id/enable",
    params: PluginIdParams,
    response: PluginSchema,
    mutating: true,
  },
  disablePlugin: {
    method: "POST",
    path: "/plugins/:id/disable",
    params: PluginIdParams,
    response: PluginSchema,
    mutating: true,
  },
  /**
   * Installs or upgrades a plugin, first step (OQ-4, API 4.2.0): the body is a `.fdplug`
   * package (a zip) as raw bytes, like `PUT /fs/upload`. The core unpacks and checks it and answers
   * what it asks for; nothing is installed until the owner confirms.
   */
  installPlugin: {
    method: "POST",
    path: "/plugins",
    query: InstallPluginQuery,
    response: StagedPluginSchema,
    mutating: true,
    streaming: "request",
  },
  /**
   * Installs or upgrades a staged package, second step (OQ-4): it becomes active at the next start
   * (brief 8.4, `effective: "afterRestart"`); until then the plugin lists its pending change.
   */
  confirmPluginInstall: {
    method: "POST",
    path: "/plugins/staged/:token/confirm",
    params: StagedPluginParams,
    query: ConfirmPluginInstallQuery,
    response: PluginChangeResponseSchema,
    mutating: true,
  },
  /**
   * Removes an installed plugin at the next start (brief 8.4); it keeps working until then. Its
   * data is kept unless `deleteData=true`. Built-in plugins cannot be removed (`CONFLICT`).
   */
  removePlugin: {
    method: "DELETE",
    path: "/plugins/:id",
    params: PluginIdParams,
    query: RemovePluginQuery,
    response: PluginChangeResponseSchema,
    mutating: true,
  },
  /** Discards a plugin's pending install, upgrade or removal (`NOT_FOUND` when it has none). */
  cancelPluginChange: {
    method: "DELETE",
    path: "/plugins/:id/pending",
    params: PluginIdParams,
    response: null,
    mutating: true,
  },
  /**
   * A plugin's settings (brief 8.8, 9; API 5.1.0), for the owner: values of the fields that are not
   * secret, and whether each secret is set. The revision is also the `ETag`.
   */
  getPluginSettings: {
    method: "GET",
    path: "/plugins/:id/settings",
    params: PluginIdParams,
    response: PluginSettingsResponseSchema,
    mutating: false,
  },
  /** The settings of all plugins at once (API 6.3.0), each as `getPluginSettings` answers it. */
  listPluginSettings: {
    method: "GET",
    path: "/plugins/settings",
    response: ListPluginSettingsResponseSchema,
    mutating: false,
  },
  /**
   * Changes a plugin's settings based on the revision the client saw (`If-Match`, ADR-0019),
   * checked against the manifest's settings schema; idempotent with `Idempotency-Key` (ADR-0017).
   */
  updatePluginSettings: {
    method: "PATCH",
    path: "/plugins/:id/settings",
    params: PluginIdParams,
    query: SettingsSetQuery,
    body: PluginSettingsPatchSchema,
    response: PluginSettingsResponseSchema,
    mutating: true,
    revision: "required",
  },
  /**
   * Runs a plugin command (brief 9) and resolves its action: a task starts a job, a plan is
   * validated and stored for the preview. Not idempotent by nature: a repeat with the same
   * `Idempotency-Key` returns the first outcome (ADR-0017).
   */
  invokePluginCommand: {
    method: "POST",
    path: "/plugins/:id/commands/:commandId",
    params: PluginCommandParams,
    body: InvokePluginCommandRequestSchema,
    response: PluginCommandResultSchema,
    mutating: true,
    bodyLimitBytes: LARGE_BODY_LIMIT_BYTES,
  },
  /**
   * Starts a task of a plugin for one of its pages (API 6.1, ADR-0045): a job that is `quiet`. Only for an enabled
   * plugin that lists the capability `frame.tasks` (`PERMISSION_DENIED` otherwise), with an input within the
   * limits of `checkTaskInput` (`VALIDATION_ERROR`). A repeat with the same `Idempotency-Key` answers the job of
   * the first one.
   */
  startPluginTask: {
    method: "POST",
    path: "/plugins/:id/tasks/:taskId",
    params: PluginTaskParams,
    body: StartPluginTaskRequestSchema,
    response: JobSchema,
    mutating: true,
    bodyLimitBytes: LARGE_BODY_LIMIT_BYTES,
  },
  /**
   * Opens a described screen of an enabled plugin (API 6.3, ADR-0050) under the `session` the client chose
   * (`ALREADY_EXISTS` for one in use). What it shows comes with the event `screen.changed`. The core closes a session
   * it has not heard of for two minutes.
   */
  openPluginScreen: {
    method: "POST",
    path: "/plugins/:id/screens/:screenId",
    params: PluginScreenParams,
    body: OpenPluginScreenRequestSchema,
    response: null,
    mutating: true,
    bodyLimitBytes: LARGE_BODY_LIMIT_BYTES,
  },
  /** What happened on an open screen, in order; without messages it only says that somebody still looks. */
  sendScreenMessages: {
    method: "POST",
    path: "/plugins/:id/screens/:screenId/messages",
    params: PluginScreenParams,
    body: SendScreenMessagesRequestSchema,
    response: null,
    mutating: true,
    bodyLimitBytes: LARGE_BODY_LIMIT_BYTES,
  },
  /** Closing a screen that is not open is no error. */
  closePluginScreen: {
    method: "DELETE",
    path: "/plugins/:id/screens/:screenId",
    params: PluginScreenParams,
    query: ClosePluginScreenQuery,
    response: null,
    mutating: true,
  },
  /**
   * What a plugin stored for the user (`t.kv` with the scope `user`), for its pages (API 6.1, ADR-0046): never what
   * it stored for all users, nor its settings. These four are only for an enabled plugin that lists the capability
   * `frame.kv` (`PERMISSION_DENIED` otherwise), with the limits of `t.kv` (`VALIDATION_ERROR`).
   */
  getPluginData: {
    method: "GET",
    path: "/plugins/:id/kv",
    params: PluginIdParams,
    query: PluginDataKeyQuery,
    response: PluginDataEntrySchema,
    mutating: false,
  },
  setPluginData: {
    method: "PUT",
    path: "/plugins/:id/kv",
    params: PluginIdParams,
    body: SetPluginDataRequestSchema,
    response: null,
    mutating: true,
  },
  /** Removing an entry that is not there is no error. */
  deletePluginData: {
    method: "DELETE",
    path: "/plugins/:id/kv",
    params: PluginIdParams,
    query: PluginDataKeyQuery,
    response: null,
    mutating: true,
  },
  listPluginData: {
    method: "GET",
    path: "/plugins/:id/kv/keys",
    params: PluginIdParams,
    query: PluginDataKeysQuery,
    response: PluginDataKeysSchema,
    mutating: false,
  },
  /**
   * Answers a form a plugin command opened (API 5.1.0, brief 8.6): `VALIDATION_ERROR` with
   * `details.problems` keeps it open; otherwise the plugin's command runs and its outcome is the
   * answer, as for `invokePluginCommand`. `NOT_FOUND` once the form is closed or expired.
   */
  submitPluginForm: {
    method: "POST",
    path: "/plugins/:id/forms/:formId",
    params: PluginFormParams,
    body: PluginFormAnswerSchema,
    response: PluginCommandResultSchema,
    mutating: true,
    bodyLimitBytes: LARGE_BODY_LIMIT_BYTES,
  },
  /**
   * Values of a plugin's column for entries the client shows (API 5.1.0, brief 8.6), computed in
   * one plugin call within its timeout and cached by path, size and modification time. Mutating
   * only in that it runs plugin code: it needs the CSRF header.
   */
  computePluginColumn: {
    method: "POST",
    path: "/plugins/:id/columns/:columnId",
    params: PluginColumnParams,
    body: PluginColumnRequestSchema,
    response: PluginColumnResponseSchema,
    mutating: true,
  },
  /** Closes a plugin form unanswered; closing a closed form is fine. */
  cancelPluginForm: {
    method: "DELETE",
    path: "/plugins/:id/forms/:formId",
    params: PluginFormParams,
    response: null,
    mutating: true,
  },
  /**
   * A file of an enabled plugin's pages (brief 8.7, 14.1 item 6; API 4.1.0): only below the folder
   * of a declared page or in `assets/`, only for the plugin's current version. Served with the
   * sandbox CSP, `Access-Control-Allow-Origin: *` (the page has an opaque origin) and immutable
   * caching. Clients never build this URL themselves: `CoreClient.pluginAssetUrl`.
   */
  pluginAsset: {
    method: "GET",
    path: "/plugins/:id/:version/assets/*",
    params: PluginAssetParams,
    response: null,
    mutating: false,
    streaming: "response",
  },
  /**
   * A capability for reading one file through `GET /fs/cap?token=` (brief 8.7 `file.url`, C-33;
   * API 4.1.0): for an enabled plugin whose manifest grants `permissions.fs: "read"`, a file the
   * caller may read. Nothing is stored: the token is signed and expires.
   */
  pluginFileUrl: {
    method: "GET",
    path: "/plugins/:id/file-url",
    params: PluginIdParams,
    query: PluginFileUrlQuery,
    response: PluginFileUrlResponseSchema,
    mutating: false,
  },
  /**
   * File content by capability (brief 8.7, C-33; API 4.1.0): no identity and no cookies, the token
   * names the file, the user and the plugin. `Range` support, `Access-Control-Allow-Origin: *`, the
   * sandbox CSP and `nosniff`; `PERMISSION_DENIED` once the token expired or its plugin was
   * disabled.
   */
  capabilityContent: {
    method: "GET",
    path: "/fs/cap",
    query: CapabilityQuery,
    response: null,
    mutating: false,
    streaming: "response",
    identity: "none",
  },
} as const satisfies Record<string, RouteContract>;
