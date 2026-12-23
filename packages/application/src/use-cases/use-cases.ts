import { DEFAULT_RENDITION_LIMITS, type RenditionLimits } from "@fdash-app/domain";
import type { RootResolver } from "../mounts/root-resolver.ts";
import { PendingForms } from "../plugins/pending-forms.ts";
import type { AccessPolicy } from "../ports/access-policy.ts";
import type { DownloadScheduler } from "../ports/download-scheduler.ts";
import type { EventPublisher } from "../ports/event-publisher.ts";
import type { Logger } from "../ports/logger.ts";
import type { PluginAssetReader } from "../ports/plugin-asset-reader.ts";
import type { PluginSettingsRepository } from "../ports/plugin-settings-repository.ts";
import type { RenditionCache } from "../ports/rendition-cache.ts";
import type { RootRegistry } from "../ports/root-registry.ts";
import type { UploadScheduler } from "../ports/upload-scheduler.ts";
import type { UrlSigner } from "../ports/url-signer.ts";
import type { UserSettingsRepository } from "../ports/user-settings-repository.ts";
import { NO_RENDITION_CACHE, RenditionRenderer } from "../renditions/rendition-renderer.ts";
import { CreateUploadJob } from "./create-upload-job.ts";
import { CreateDownloadJob, OpenDownload } from "./download-jobs.ts";
import { AddToDraft, CreateDraft, PasteDraft } from "./drafts.ts";
import { GetFileHints } from "./file-hints.ts";
import { GetRoot } from "./get-root.ts";
import { GetSettings } from "./get-settings.ts";
import { AnswerJob, CancelJob, ClearFinishedJobs, DiscardJob, ResumeJob } from "./job-control.ts";
import type { JobDeps } from "./job-deps.ts";
import { GetJob, ListJobs } from "./job-queries.ts";
import { ListDirectory } from "./list-directory.ts";
import { ListRoots } from "./list-roots.ts";
import { ListMountProviders, OpenMount } from "./mounts.ts";
import { DiscardPlan, GetPlan } from "./pending-plans.ts";
import { ComputePluginColumn } from "./plugin-columns.ts";
import { GetJobReport, InvokePluginCommand, type PluginCaller } from "./plugin-commands.ts";
import { CancelPluginForm, SubmitPluginForm } from "./plugin-forms.ts";
import {
  CancelPluginChange,
  ConfirmPluginInstall,
  RemovePlugin,
  StagePluginInstall,
} from "./plugin-packages.ts";
import { CreateFileUrl, ReadContentByCapability, ReadPluginAsset } from "./plugin-pages.ts";
import { GetPluginSettings, UpdatePluginSettings } from "./plugin-settings.ts";
import { DisablePlugin, EnablePlugin, ListPlugins, type PluginUseCaseDeps } from "./plugins.ts";
import { PreparePlan } from "./prepare-plan.ts";
import { ReadContent } from "./read-content.ts";
import { ReadRendition } from "./read-rendition.ts";
import { CancelRestart, GetRestartState, RequestRestart, type RestartUseCaseDeps } from "./restart.ts";
import { RetryJob } from "./retry-job.ts";
import { SendUploadFile } from "./send-upload-file.ts";
import { StartDraft } from "./start-draft.ts";
import { StatEntry } from "./stat-entry.ts";
import { SubmitPlan } from "./submit-plan.ts";
import { UpdateSettings } from "./update-settings.ts";
import { UploadFile } from "./upload-file.ts";
import {
  DeleteUserDataItem,
  GetUserData,
  SaveUserDataItem,
  SaveUserDocument,
  type UserDataStoreDeps,
} from "./user-data-store.ts";

export interface UseCaseDeps
  extends Omit<JobDeps, "plugins">,
    PluginUseCaseDeps,
    Omit<UserDataStoreDeps, "access" | "events" | "clock">,
    RestartUseCaseDeps {
  /** Plugin hosts: stopped on disable, called for plugin commands, recycled after a failed render. */
  readonly pluginHosts: PluginCaller &
    PluginUseCaseDeps["pluginHosts"] & { recycle?(pluginId: string): Promise<void> };
  readonly roots: RootRegistry;
  /** Resolves any path, mounts included, to its provider. */
  readonly resolver: RootResolver;
  readonly access: AccessPolicy;
  readonly settings: UserSettingsRepository;
  readonly events: EventPublisher;
  /** Upload jobs (ADR-0029): the `JobCoordinator`'s `uploads`. */
  readonly uploads: UploadScheduler;
  /** Download jobs (ADR-0033): the `JobCoordinator`'s `downloads`. */
  readonly downloads: DownloadScheduler;
  /** Files of plugin pages (brief 8.7). */
  readonly pluginAssets: PluginAssetReader;
  /** Signs capability URLs for file content (C-33). */
  readonly urlSigner: UrlSigner;
  /** Plugin settings (brief 8.8); without it reading and changing them is `UNSUPPORTED`. */
  readonly pluginSettings?: PluginSettingsRepository;
  /** Renditions and their placeholders (ADR-0034); without it nothing is kept (tests). */
  readonly renditionCache?: RenditionCache;
  /** Warnings of the rendition cache and plugin failures; silent when absent. */
  readonly logger?: Logger;
  /** Limits of making renditions; `DEFAULT_RENDITION_LIMITS` when absent. */
  readonly renditionLimits?: RenditionLimits;
}

/**
 * Every use case of the core, built from the same dependencies. Transports reach use cases only
 * through this object, and the access test iterates over it, so a new use case cannot be added
 * without proving it asks the `AccessPolicy`.
 */
/** A logger that drops everything (use cases built without one: tests). */
const SILENT_LOGGER: Logger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => SILENT_LOGGER,
};

export function createUseCases(deps: UseCaseDeps) {
  // One writer of uploaded files: it knows the temporary files of uploads in progress.
  const uploadFile = new UploadFile(deps);
  // Plugin forms waiting for their answers (in memory), and the command runner they answer to.
  const forms = new PendingForms(deps);
  const invokePluginCommand = new InvokePluginCommand({ ...deps, forms });
  // One renderer: it serialises renders per plugin and shares a render between equal requests.
  const renditionCache = deps.renditionCache ?? NO_RENDITION_CACHE;
  const renditions = new RenditionRenderer({
    pluginHosts: deps.pluginHosts,
    cache: renditionCache,
    logger: deps.logger ?? SILENT_LOGGER,
    maxInputBytes: (deps.renditionLimits ?? DEFAULT_RENDITION_LIMITS).maxInputBytes,
  });
  return {
    listRoots: new ListRoots(deps),
    getRoot: new GetRoot(deps),
    listMountProviders: new ListMountProviders(deps),
    openMount: new OpenMount(deps),
    listDirectory: new ListDirectory(deps),
    statEntry: new StatEntry(deps),
    readContent: new ReadContent(deps),
    getSettings: new GetSettings(deps),
    updateSettings: new UpdateSettings(deps),
    getUserData: new GetUserData(deps),
    saveUserDocument: new SaveUserDocument(deps),
    saveUserDataItem: new SaveUserDataItem(deps),
    deleteUserDataItem: new DeleteUserDataItem(deps),
    preparePlan: new PreparePlan(deps),
    getPlan: new GetPlan(deps),
    discardPlan: new DiscardPlan(deps),
    submitPlan: new SubmitPlan(deps),
    listJobs: new ListJobs(deps),
    getJob: new GetJob(deps),
    cancelJob: new CancelJob(deps),
    answerJob: new AnswerJob(deps),
    resumeJob: new ResumeJob(deps),
    retryJob: new RetryJob(deps),
    discardJob: new DiscardJob(deps),
    clearFinishedJobs: new ClearFinishedJobs(deps),
    createDraft: new CreateDraft(deps),
    addToDraft: new AddToDraft(deps),
    pasteDraft: new PasteDraft(deps),
    startDraft: new StartDraft(deps),
    uploadFile,
    createUploadJob: new CreateUploadJob(deps),
    sendUploadFile: new SendUploadFile(deps, uploadFile),
    createDownloadJob: new CreateDownloadJob(deps),
    openDownload: new OpenDownload(deps),
    listPlugins: new ListPlugins(deps),
    enablePlugin: new EnablePlugin(deps),
    disablePlugin: new DisablePlugin(deps),
    stagePluginInstall: new StagePluginInstall(deps),
    confirmPluginInstall: new ConfirmPluginInstall(deps),
    removePlugin: new RemovePlugin(deps),
    cancelPluginChange: new CancelPluginChange(deps),
    invokePluginCommand,
    computePluginColumn: new ComputePluginColumn(deps),
    getFileHints: new GetFileHints({ ...deps, renditionCache, renditions }),
    readRendition: new ReadRendition({ ...deps, renditionCache, renditions }),
    submitPluginForm: new SubmitPluginForm({ access: deps.access, forms, commands: invokePluginCommand }),
    cancelPluginForm: new CancelPluginForm({ access: deps.access, forms }),
    getJobReport: new GetJobReport(deps),
    readPluginAsset: new ReadPluginAsset(deps),
    createFileUrl: new CreateFileUrl(deps),
    readContentByCapability: new ReadContentByCapability(deps),
    getPluginSettings: new GetPluginSettings(deps),
    updatePluginSettings: new UpdatePluginSettings(deps),
    getRestartState: new GetRestartState(deps),
    requestRestart: new RequestRestart(deps),
    cancelRestart: new CancelRestart(deps),
  } as const;
}

export type UseCases = ReturnType<typeof createUseCases>;
