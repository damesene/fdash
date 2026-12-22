import {
  API_PREFIX,
  encodeQuery,
  type JobAnswerDto,
  type JobStatusDto,
  type RestartMode,
  type RouteBody,
  routes,
  type VfsPathDto,
} from "@fdash-app/contracts";
import type { CallOptions, CoreClient, CoreSignal, ServerVersions, UploadFile } from "@fdash-app/web-core";
import { randomUuid } from "./random-uuid.ts";
import { type FetchFunction, RouteCaller } from "./route-caller.ts";

/** Where live events come from; `BrowserEventStream` in the browser. */
export interface EventStream {
  subscribe(listener: (signal: CoreSignal) => void): () => void;
  onVersions(listener: (versions: ServerVersions) => void): void;
  /** Sends `mounts.inUse` now and after every reconnect. */
  reportMountsInUse(paths: readonly VfsPathDto[]): void;
}

export interface HttpCoreClientOptions {
  readonly baseUrl?: string;
  readonly fetch?: FetchFunction;
  readonly events?: EventStream;
  /** A fresh idempotency key (ADR-0017); {@link randomUuid} by default. */
  readonly newKey?: () => string;
  /**
   * The page's address, against which URLs handed to plugin pages are made absolute (a sandboxed
   * page resolves relative URLs against its own); `location.href` by default.
   */
  readonly pageUrl?: string;
}

/**
 * `CoreClient` over HTTP (and, from M1, a WebSocket). Every request goes through a
 * {@link RouteCaller}, which validates the response against the same contract the server uses.
 */
export class HttpCoreClient implements CoreClient {
  readonly #baseUrl: string;
  readonly #caller: RouteCaller;
  readonly #versionListeners: ((versions: ServerVersions) => void)[] = [];
  readonly #events: EventStream | undefined;
  readonly #pageUrl: string | undefined;

  constructor(options: HttpCoreClientOptions = {}) {
    this.#pageUrl = options.pageUrl ?? globalThis.location?.href;
    const onVersions = (versions: ServerVersions) => {
      for (const listener of this.#versionListeners) listener(versions);
    };
    this.#baseUrl = options.baseUrl ?? "";
    this.#caller = new RouteCaller({
      baseUrl: this.#baseUrl,
      fetch: options.fetch ?? ((input, init) => fetch(input, init)),
      newKey: options.newKey ?? (() => randomUuid()),
      onVersions,
    });
    this.#events = options.events;
    this.#events?.onVersions(onVersions);
  }

  onServerVersions(listener: (versions: ServerVersions) => void): void {
    this.#versionListeners.push(listener);
  }

  subscribe(listener: (signal: CoreSignal) => void): () => void {
    return this.#events?.subscribe(listener) ?? (() => undefined);
  }

  health() {
    return this.#caller.call(routes.health);
  }

  me() {
    return this.#caller.call(routes.me);
  }

  listRoots() {
    return this.#caller.call(routes.listRoots);
  }

  listMountProviders(source: string) {
    return this.#caller.call(routes.listMountProviders, { query: { source } });
  }

  openMount(source: VfsPathDto, providerId?: string) {
    return this.#caller.call(routes.openMount, {
      body: providerId === undefined ? { source } : { source, providerId },
    });
  }

  reportMountsInUse(paths: readonly VfsPathDto[]): void {
    this.#events?.reportMountsInUse(paths);
  }

  getRoot(path: string, options: CallOptions = {}) {
    return this.#caller.call(routes.getRoot, { query: { path }, signal: options.signal });
  }

  listDirectory(
    path: string,
    options: { readonly showHidden?: boolean; readonly cursor?: string; readonly filter?: string } = {},
  ) {
    return this.#caller.call(routes.listDirectory, {
      query: {
        path,
        hidden: options.showHidden === true ? "true" : undefined,
        cursor: options.cursor,
        filter: options.filter,
      },
    });
  }

  stat(path: string, options: CallOptions = {}) {
    return this.#caller.call(routes.stat, { query: { path }, signal: options.signal });
  }

  parsePath(path: string, options: CallOptions = {}) {
    return this.#caller.call(routes.parsePath, { query: { path }, signal: options.signal });
  }

  getSettings() {
    return this.#caller.call(routes.getSettings);
  }

  updateSettings(patch: RouteBody<typeof routes.updateSettings>, baseRevision: number) {
    return this.#caller.call(routes.updateSettings, { body: patch, revision: baseRevision });
  }

  getUserData(key: string) {
    return this.#caller.call(routes.getUserData, { params: { key } });
  }

  saveUserDocument(key: string, value: unknown, baseRevision: number) {
    return this.#caller.call(routes.saveUserDocument, {
      params: { key },
      body: { value },
      revision: baseRevision,
    });
  }

  saveUserDataItem(key: string, id: string, value: unknown, baseRevision?: number) {
    return this.#caller.call(routes.saveUserDataItem, {
      params: { key, id },
      body: { value },
      ...(baseRevision === undefined ? {} : { revision: baseRevision }),
    });
  }

  deleteUserDataItem(key: string, id: string, baseRevision: number) {
    return this.#caller.call(routes.deleteUserDataItem, { params: { key, id }, revision: baseRevision });
  }

  contentUrl(path: string, disposition: "inline" | "attachment"): string {
    return `${this.#baseUrl}${API_PREFIX}${routes.content.path}${encodeQuery({ path, disposition })}`;
  }

  pluginAssetUrl(pluginId: string, version: string, file: string): string {
    const parts = [pluginId, version].map(encodeURIComponent).join("/");
    const encodedFile = file.split("/").map(encodeURIComponent).join("/");
    return `${this.#baseUrl}${API_PREFIX}/plugins/${parts}/assets/${encodedFile}`;
  }

  async pluginFileUrl(pluginId: string, path: string) {
    const granted = await this.#caller.call(routes.pluginFileUrl, {
      params: { id: pluginId },
      query: { path },
    });
    if (!granted.ok) return granted;
    const relative = `${this.#baseUrl}${API_PREFIX}${routes.capabilityContent.path}${encodeQuery({ token: granted.value.token })}`;
    const url = this.#pageUrl === undefined ? relative : new URL(relative, this.#pageUrl).href;
    return { ok: true as const, value: { url, expiresInSeconds: granted.value.expiresInSeconds } };
  }

  transferPlan(request: RouteBody<typeof routes.transferPlan>, options: CallOptions = {}) {
    return this.#caller.call(routes.transferPlan, { body: request, signal: options.signal });
  }

  mkdirPlan(request: RouteBody<typeof routes.mkdirPlan>, options: CallOptions = {}) {
    return this.#caller.call(routes.mkdirPlan, { body: request, signal: options.signal });
  }

  foldersPlan(request: RouteBody<typeof routes.foldersPlan>, options: CallOptions = {}) {
    return this.#caller.call(routes.foldersPlan, { body: request, signal: options.signal });
  }

  renamePlan(request: RouteBody<typeof routes.renamePlan>, options: CallOptions = {}) {
    return this.#caller.call(routes.renamePlan, { body: request, signal: options.signal });
  }

  deletePlan(request: RouteBody<typeof routes.deletePlan>, options: CallOptions = {}) {
    return this.#caller.call(routes.deletePlan, { body: request, signal: options.signal });
  }

  discardPlan(id: string) {
    return this.#caller.call(routes.discardPlan, { params: { id } });
  }

  getPlan(id: string) {
    return this.#caller.call(routes.getPlan, { params: { id } });
  }

  getJobReport(id: string) {
    return this.#caller.call(routes.getJobReport, { params: { id } });
  }

  listPlugins() {
    return this.#caller.call(routes.listPlugins);
  }

  invokePluginCommand(
    pluginId: string,
    commandId: string,
    request: RouteBody<typeof routes.invokePluginCommand>,
    options: CallOptions = {},
  ) {
    return this.#caller.call(routes.invokePluginCommand, {
      params: { id: pluginId, commandId },
      body: request,
      signal: options.signal,
    });
  }

  submitPluginForm(pluginId: string, formId: string, answer: RouteBody<typeof routes.submitPluginForm>) {
    return this.#caller.call(routes.submitPluginForm, { params: { id: pluginId, formId }, body: answer });
  }

  cancelPluginForm(pluginId: string, formId: string) {
    return this.#caller.call(routes.cancelPluginForm, { params: { id: pluginId, formId } });
  }

  submitJob(request: RouteBody<typeof routes.submitJob>, options: CallOptions = {}) {
    return this.#caller.call(routes.submitJob, { body: request, signal: options.signal });
  }

  createDraft(request: RouteBody<typeof routes.createDraft>, options: CallOptions = {}) {
    return this.#caller.call(routes.createDraft, { body: request, signal: options.signal });
  }

  addToDraft(id: string, request: RouteBody<typeof routes.addToDraft>, options: CallOptions = {}) {
    return this.#caller.call(routes.addToDraft, { params: { id }, body: request, signal: options.signal });
  }

  pasteDraft(id: string, request: RouteBody<typeof routes.pasteDraft>, options: CallOptions = {}) {
    return this.#caller.call(routes.pasteDraft, { params: { id }, body: request, signal: options.signal });
  }

  startDraft(id: string, request: RouteBody<typeof routes.startDraft>, options: CallOptions = {}) {
    return this.#caller.call(routes.startDraft, { params: { id }, body: request, signal: options.signal });
  }

  listJobs(statuses?: readonly JobStatusDto[]) {
    return this.#caller.call(routes.listJobs, { query: { status: statuses?.join(",") } });
  }

  getJob(id: string) {
    return this.#caller.call(routes.getJob, { params: { id } });
  }

  cancelJob(id: string) {
    return this.#caller.call(routes.cancelJob, { params: { id } });
  }

  answerJob(id: string, answer: JobAnswerDto, options: CallOptions = {}) {
    return this.#caller.call(routes.answerJob, { params: { id }, body: answer, signal: options.signal });
  }

  resumeJob(id: string) {
    return this.#caller.call(routes.resumeJob, { params: { id } });
  }

  retryJob(id: string) {
    return this.#caller.call(routes.retryJob, { params: { id } });
  }

  discardJob(id: string) {
    return this.#caller.call(routes.discardJob, { params: { id } });
  }

  clearFinishedJobs() {
    return this.#caller.call(routes.clearFinishedJobs, {});
  }

  enablePlugin(id: string) {
    return this.#caller.call(routes.enablePlugin, { params: { id } });
  }

  disablePlugin(id: string) {
    return this.#caller.call(routes.disablePlugin, { params: { id } });
  }

  async installPlugin(file: UploadFile, options: CallOptions = {}) {
    if (!(file instanceof Blob)) {
      return { ok: false as const, error: { kind: "protocol" as const, message: "Not a browser file" } };
    }
    return this.#caller.call(routes.installPlugin, {
      query: { name: file.name },
      raw: file,
      signal: options.signal,
    });
  }

  confirmPluginInstall(token: string) {
    return this.#caller.call(routes.confirmPluginInstall, { params: { token } });
  }

  removePlugin(id: string, deleteData: boolean) {
    return this.#caller.call(routes.removePlugin, {
      params: { id },
      query: { deleteData: deleteData ? "true" : "false" },
    });
  }

  cancelPluginChange(id: string) {
    return this.#caller.call(routes.cancelPluginChange, { params: { id } });
  }

  getPluginSettings(id: string) {
    return this.#caller.call(routes.getPluginSettings, { params: { id } });
  }

  updatePluginSettings(
    id: string,
    patch: RouteBody<typeof routes.updatePluginSettings>,
    baseRevision: number,
  ) {
    return this.#caller.call(routes.updatePluginSettings, {
      params: { id },
      body: patch,
      revision: baseRevision,
    });
  }

  getRestartState() {
    return this.#caller.call(routes.getRestartState);
  }

  requestRestart(mode: RestartMode) {
    return this.#caller.call(routes.requestRestart, { body: { mode } });
  }

  cancelRestart() {
    return this.#caller.call(routes.cancelRestart, {});
  }

  createUploadJob(request: RouteBody<typeof routes.createUploadJob>, options: CallOptions = {}) {
    return this.#caller.call(routes.createUploadJob, { body: request, signal: options.signal });
  }

  createDownloadJob(request: RouteBody<typeof routes.createDownloadJob>, options: CallOptions = {}) {
    return this.#caller.call(routes.createDownloadJob, { body: request, signal: options.signal });
  }

  downloadJobUrl(id: string): string {
    return `${this.#baseUrl}${API_PREFIX}/jobs/${encodeURIComponent(id)}/download`;
  }

  async sendUploadFile(id: string, index: number, file: UploadFile, options: CallOptions = {}) {
    if (!(file instanceof Blob)) {
      return { ok: false as const, error: { kind: "protocol" as const, message: "Not a browser file" } };
    }
    return this.#caller.call(routes.sendUploadFile, {
      params: { id, index: String(index) },
      raw: file,
      signal: options.signal,
    });
  }
}
