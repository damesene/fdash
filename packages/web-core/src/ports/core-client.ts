import type {
  ErrorCode,
  JobAnswerDto,
  JobStatusDto,
  RestartMode,
  RouteBody,
  RouteResponse,
  routes,
  VfsPathDto,
  WsServerMessage,
} from "@fdash-app/contracts";
import type { ServerVersions } from "../sync/version-check.ts";

/**
 * Why a core call failed, as the UI needs to distinguish it:
 * - `api`: the core answered with an error envelope (a validated `ErrorCode`);
 * - `network`: the core could not be reached (offline, proxy down, timeout);
 * - `protocol`: the core answered something that does not match the contract (a bug or a version skew).
 */
export type CoreClientError =
  | {
      readonly kind: "api";
      readonly code: ErrorCode;
      readonly message: string;
      /** Structured details, e.g. `currentRevision` of a `CONFLICT`. */
      readonly details?: Readonly<Record<string, unknown>>;
    }
  | { readonly kind: "network"; readonly message: string }
  | { readonly kind: "protocol"; readonly message: string };

/**
 * Lets a caller give up on a request (a dialog closed while it waits). The browser's `AbortSignal`
 * fits; web-core declares only what it uses, so it stays free of DOM types.
 */
export interface CallSignal {
  readonly aborted: boolean;
  addEventListener(type: "abort", listener: () => void): void;
  removeEventListener(type: "abort", listener: () => void): void;
}

/**
 * Options of a call a user can give up on. Aborting ends the wait at once with a `network` error
 * and the client does not send the request again; whether the core already acted on it is
 * unknown (a submitted job may still run and is listed with the user's jobs).
 */
export interface CallOptions {
  readonly signal?: CallSignal;
}

export type ClientResult<T> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: CoreClientError };

/**
 * The only way the web UI talks to the core (brief 14). The browser implementation uses HTTP and a
 * WebSocket; a desktop shell can implement it over IPC. Every method validates the response against
 * its contract and never throws for expected failures.
 *
 * Grows milestone by milestone: listing and plans in M1, jobs in M3, the clipboard in M4, the
 * per-user data store of feature modules in M5.
 */
export interface CoreClient {
  /**
   * Called with the versions from every response (HTTP headers, WebSocket `welcome`); the app
   * decides with `checkServerVersions` whether to reload.
   */
  onServerVersions(listener: (versions: ServerVersions) => void): void;
  health(): Promise<ClientResult<RouteResponse<typeof routes.health>>>;
  me(): Promise<ClientResult<RouteResponse<typeof routes.me>>>;
  listRoots(): Promise<ClientResult<RouteResponse<typeof routes.listRoots>>>;
  /** The root a path is in (`path` in text form, `VfsPath.toString` on the server). */
  /** Which VFS providers open the file (`onEnter` on Enter, `openAs` for "Open as"). */
  listMountProviders(source: string): Promise<ClientResult<RouteResponse<typeof routes.listMountProviders>>>;
  /** Opens a file as a folder; the mount stays open while a tab reports it ({@link reportMountsInUse}). */
  openMount(
    source: VfsPathDto,
    providerId?: string,
  ): Promise<ClientResult<RouteResponse<typeof routes.openMount>>>;
  /** The locations inside mounts the tabs show (`mounts.inUse`), sent again after a reconnect. */
  reportMountsInUse(paths: readonly VfsPathDto[]): void;
  getRoot(path: string, options?: CallOptions): Promise<ClientResult<RouteResponse<typeof routes.getRoot>>>;
  /** One page of a directory listing; pass the previous page's `cursor` while `complete` is false. */
  /**
   * One page of a folder; `filter` keeps only names that match it (API 2.3.0, type to filter),
   * applied by the core before paging.
   */
  listDirectory(
    path: string,
    options?: { readonly showHidden?: boolean; readonly cursor?: string; readonly filter?: string },
  ): Promise<ClientResult<RouteResponse<typeof routes.listDirectory>>>;
  stat(path: string, options?: CallOptions): Promise<ClientResult<RouteResponse<typeof routes.stat>>>;
  /** The structured form of a path text; the core parses it without looking at the filesystem. */
  parsePath(
    path: string,
    options?: CallOptions,
  ): Promise<ClientResult<RouteResponse<typeof routes.parsePath>>>;
  /** The caller's settings with their revision. */
  getSettings(): Promise<ClientResult<RouteResponse<typeof routes.getSettings>>>;
  /**
   * Changes some settings, based on the revision last read (`If-Match`). A change made elsewhere
   * meanwhile fails with `CONFLICT` (`details.currentRevision`): reload, reapply, send again.
   */
  updateSettings(
    patch: RouteBody<typeof routes.updateSettings>,
    baseRevision: number,
  ): Promise<ClientResult<RouteResponse<typeof routes.updateSettings>>>;
  /**
   * A feature's per-user data (ADR-0032): the document with its revision, or the collection's
   * items. The value is still unchecked: `user-data/` in web-core checks it with the declaration.
   */
  getUserData(key: string): Promise<ClientResult<RouteResponse<typeof routes.getUserData>>>;
  /** Replaces a document, based on the revision last read (`CONFLICT` when stale). */
  saveUserDocument(
    key: string,
    value: unknown,
    baseRevision: number,
  ): Promise<ClientResult<RouteResponse<typeof routes.saveUserDocument>>>;
  /** Stores an item: without `baseRevision` it creates it, with it it replaces that revision. */
  saveUserDataItem(
    key: string,
    id: string,
    value: unknown,
    baseRevision?: number,
  ): Promise<ClientResult<RouteResponse<typeof routes.saveUserDataItem>>>;
  deleteUserDataItem(key: string, id: string, baseRevision: number): Promise<ClientResult<null>>;
  /** URL that downloads a file (or shows it inline in a viewer); the browser streams it. */
  contentUrl(path: string, disposition: "inline" | "attachment"): string;

  // Plans and jobs (M3). Mutating calls carry an idempotency key, so a retry after a lost
  // response never runs twice (ADR-0017).
  transferPlan(
    request: RouteBody<typeof routes.transferPlan>,
    options?: CallOptions,
  ): Promise<ClientResult<RouteResponse<typeof routes.transferPlan>>>;
  mkdirPlan(
    request: RouteBody<typeof routes.mkdirPlan>,
    options?: CallOptions,
  ): Promise<ClientResult<RouteResponse<typeof routes.mkdirPlan>>>;
  /** A folder tree in one plan (folders dropped from the computer). */
  foldersPlan(
    request: RouteBody<typeof routes.foldersPlan>,
    options?: CallOptions,
  ): Promise<ClientResult<RouteResponse<typeof routes.foldersPlan>>>;
  renamePlan(
    request: RouteBody<typeof routes.renamePlan>,
    options?: CallOptions,
  ): Promise<ClientResult<RouteResponse<typeof routes.renamePlan>>>;
  deletePlan(
    request: RouteBody<typeof routes.deletePlan>,
    options?: CallOptions,
  ): Promise<ClientResult<RouteResponse<typeof routes.deletePlan>>>;
  discardPlan(id: string): Promise<ClientResult<null>>;
  /** A pending plan (a plugin's proposal shown for confirmation). */
  getPlan(id: string): Promise<ClientResult<RouteResponse<typeof routes.getPlan>>>;
  /** Runs a prepared plan as a job; submitting the same plan twice returns the same job. */
  submitJob(
    request: RouteBody<typeof routes.submitJob>,
    options?: CallOptions,
  ): Promise<ClientResult<RouteResponse<typeof routes.submitJob>>>;
  /**
   * Clipboard (M4, brief 11.5): Copy or Cut stores a draft job on the server; adding appends
   * sources; pasting runs it into a folder (the draft itself becomes the job, with its id).
   * Clearing a draft is `discardJob`.
   */
  createDraft(
    request: RouteBody<typeof routes.createDraft>,
    options?: CallOptions,
  ): Promise<ClientResult<RouteResponse<typeof routes.createDraft>>>;
  addToDraft(
    id: string,
    request: RouteBody<typeof routes.addToDraft>,
    options?: CallOptions,
  ): Promise<ClientResult<RouteResponse<typeof routes.addToDraft>>>;
  pasteDraft(
    id: string,
    request: RouteBody<typeof routes.pasteDraft>,
    options?: CallOptions,
  ): Promise<ClientResult<RouteResponse<typeof routes.pasteDraft>>>;
  /** Start on any job waiting for it (ADR-0027). */
  startDraft(
    id: string,
    request: RouteBody<typeof routes.startDraft>,
    options?: CallOptions,
  ): Promise<ClientResult<RouteResponse<typeof routes.startDraft>>>;
  listJobs(statuses?: readonly JobStatusDto[]): Promise<ClientResult<RouteResponse<typeof routes.listJobs>>>;
  getJob(id: string): Promise<ClientResult<RouteResponse<typeof routes.getJob>>>;
  cancelJob(id: string): Promise<ClientResult<RouteResponse<typeof routes.cancelJob>>>;
  answerJob(
    id: string,
    answer: JobAnswerDto,
    options?: CallOptions,
  ): Promise<ClientResult<RouteResponse<typeof routes.answerJob>>>;
  resumeJob(id: string): Promise<ClientResult<RouteResponse<typeof routes.resumeJob>>>;
  /** Runs a failed job again as a new job; answers the new job. */
  retryJob(id: string): Promise<ClientResult<RouteResponse<typeof routes.retryJob>>>;
  discardJob(id: string): Promise<ClientResult<null>>;
  /** "Clear finished": removes the done and cancelled jobs; answers how many went. */
  clearFinishedJobs(): Promise<ClientResult<RouteResponse<typeof routes.clearFinishedJobs>>>;
  /** The report a plugin task produced (`NOT_FOUND` when it has none). */
  getJobReport(id: string): Promise<ClientResult<RouteResponse<typeof routes.getJobReport>>>;

  // Plugins (M5, brief 8): the installed plugins with their commands, and running a command.
  listPlugins(): Promise<ClientResult<RouteResponse<typeof routes.listPlugins>>>;
  invokePluginCommand(
    pluginId: string,
    commandId: string,
    request: RouteBody<typeof routes.invokePluginCommand>,
    options?: CallOptions,
  ): Promise<ClientResult<RouteResponse<typeof routes.invokePluginCommand>>>;
  /** Answers a form a plugin command opened (API 5.1.0); the outcome is that of the command it runs. */
  submitPluginForm(
    pluginId: string,
    formId: string,
    answer: RouteBody<typeof routes.submitPluginForm>,
  ): Promise<ClientResult<RouteResponse<typeof routes.submitPluginForm>>>;
  /** Values of a plugin's column for listed entries (API 5.1.0), one per path, in order. */
  computePluginColumn(
    pluginId: string,
    columnId: string,
    request: RouteBody<typeof routes.computePluginColumn>,
  ): Promise<ClientResult<RouteResponse<typeof routes.computePluginColumn>>>;
  /**
   * Placeholders, rendition states and content probes for the rows a list shows (ADR-0034, API
   * 5.3.0): one batch per block of rows, never part of the listing.
   */
  fileHints(
    request: RouteBody<typeof routes.fileHints>,
  ): Promise<ClientResult<RouteResponse<typeof routes.fileHints>>>;
  /**
   * The URL of a rendition a hint's token names (immutable: it changes with the file); absolute,
   * as viewer pages read it too (ADR-0034, viewer use).
   */
  renditionUrl(token: string): string;
  /** Closes a plugin form unanswered. */
  cancelPluginForm(pluginId: string, formId: string): Promise<ClientResult<null>>;
  /**
   * The URL of a file of a plugin's pages (brief 8.7, 14.1 item 6), for a sandboxed iframe: over
   * HTTP `/api/v1/plugins/<id>/<version>/assets/<file>`, in a desktop shell a custom protocol.
   * Plugin pages never build URLs to the core themselves.
   */
  pluginAssetUrl(pluginId: string, version: string, file: string): string;
  /**
   * A capability URL for reading one file, for a plugin page (`file.url`, C-33): absolute, valid
   * for `expiresInSeconds`, readable without cookies. `PERMISSION_DENIED` when the plugin may not
   * read files.
   */
  pluginFileUrl(
    pluginId: string,
    path: string,
  ): Promise<ClientResult<{ readonly url: string; readonly expiresInSeconds: number }>>;
  /**
   * Plugin administration (brief 8.4, 11.11; API 4.2.0). Enabling and disabling act at once;
   * installs, upgrades and removals wait for a restart. Installing is two calls: the package is
   * uploaded and checked (`installPlugin` answers what it asks for), then confirmed.
   */
  enablePlugin(id: string): Promise<ClientResult<RouteResponse<typeof routes.enablePlugin>>>;
  disablePlugin(id: string): Promise<ClientResult<RouteResponse<typeof routes.disablePlugin>>>;
  installPlugin(
    file: UploadFile,
    options?: CallOptions,
  ): Promise<ClientResult<RouteResponse<typeof routes.installPlugin>>>;
  confirmPluginInstall(
    token: string,
  ): Promise<ClientResult<RouteResponse<typeof routes.confirmPluginInstall>>>;
  /** Stages a removal; `deleteData` also deletes its settings and stored data. */
  removePlugin(
    id: string,
    deleteData: boolean,
  ): Promise<ClientResult<RouteResponse<typeof routes.removePlugin>>>;
  /** Drops a plugin's staged install, upgrade or removal. */
  cancelPluginChange(id: string): Promise<ClientResult<null>>;
  /** A plugin's settings (API 5.1.0): secrets only as "set or not". */
  getPluginSettings(id: string): Promise<ClientResult<RouteResponse<typeof routes.getPluginSettings>>>;
  /** Changes a plugin's settings based on the revision shown; `CONFLICT` when they changed meanwhile. */
  updatePluginSettings(
    id: string,
    patch: RouteBody<typeof routes.updatePluginSettings>,
    baseRevision: number,
  ): Promise<ClientResult<RouteResponse<typeof routes.updatePluginSettings>>>;
  /** The controlled restart (brief 8.4): its state, a request, cancelling a scheduled one. */
  getRestartState(): Promise<ClientResult<RouteResponse<typeof routes.getRestartState>>>;
  requestRestart(mode: RestartMode): Promise<ClientResult<RouteResponse<typeof routes.requestRestart>>>;
  cancelRestart(): Promise<ClientResult<RouteResponse<typeof routes.cancelRestart>>>;
  /**
   * Starts an upload as one job (ADR-0029): the files and folders of one user action. Answers the
   * job, or (policy `ask`) the files whose names exist, nothing created.
   */
  createUploadJob(
    request: RouteBody<typeof routes.createUploadJob>,
    options?: CallOptions,
  ): Promise<ClientResult<RouteResponse<typeof routes.createUploadJob>>>;
  /**
   * Creates a download job (ADR-0033): `sources` packed into one file by a plugin operation of the
   * download role. Nothing runs until the browser fetches {@link downloadJobUrl}.
   */
  createDownloadJob(
    request: RouteBody<typeof routes.createDownloadJob>,
    options?: CallOptions,
  ): Promise<ClientResult<RouteResponse<typeof routes.createDownloadJob>>>;
  /** URL of a download job's file; fetching it starts the job, closing it cancels the job. */
  downloadJobUrl(id: string): string;
  /**
   * Streams file `index` of upload job `id` (in the order given when it was created); the file
   * comes from `Platform.pickFiles`, a drop or a share. Answers the job after the file.
   */
  sendUploadFile(
    id: string,
    index: number,
    file: UploadFile,
    options?: CallOptions,
  ): Promise<ClientResult<RouteResponse<typeof routes.sendUploadFile>>>;

  /**
   * Live events of the core (WebSocket in the browser). The client keeps the connection, numbers
   * and resumes it; a listener gets events in order, `resync` whenever state must be reloaded over
   * HTTP (a reconnect, a gap, a restarted server) and the connection state. Returns a function that
   * stops listening; the connection closes with the last listener.
   */
  subscribe(listener: (signal: CoreSignal) => void): () => void;
}

/** A file chosen by the user, as the environment gives it (a browser `File`); opaque to web-core. */
export interface UploadFile {
  readonly name: string;
  readonly size: number;
}

export type CoreSignal =
  | { readonly type: "event"; readonly message: WsServerMessage }
  | { readonly type: "resync" }
  | { readonly type: "connection"; readonly connected: boolean };
