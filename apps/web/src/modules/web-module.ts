/**
 * The app's half of a feature module (AGENTS.md "Features are modules"): a folder under
 * `apps/web/src/modules/` with an `index.ts` exporting a {@link WebModule}, wired in at one place,
 * `modules/registry.ts`. It runs only while its web-core half (same id) is switched on in the
 * web-core registry. The shell knows modules only through the extension points below (ADR-0031):
 * commands, a narrowing of a tab's view, typing in a file list, a footer at the bottom of a panel,
 * the end of a path row, a section of the places view, folder groups of the folder picker,
 * overlays (menus and dialogs a module opens), details of a job's row in the jobs list, the
 * jobs list's heading row, the gestures on the shown list with an overlay over it (phone), a
 * section of the read-only "File types" page, a tab of the plugins page with what goes above its installed plugins and
 * into the entry of each, a row decoration of the file lists (a visual in
 * place of a row's icon), settings of this device (declared by the web-core half, read through
 * the decoration's props), and a start once the shell is up (members of the web
 * app manifest come from the web-core half, read when the app is built).
 */
import type { JobDto, PluginDto, StagedPluginDto, VfsPathDto } from "@fdash-app/contracts";
import type { IconSource, RowLeading } from "@fdash-app/ui-kit";
import type {
  Command,
  CoreClient,
  GestureEnd,
  GestureState,
  InputMode,
  ListingNarrowing,
  PanelIndex,
  Row,
  SharedFilesSource,
  StatusMessageAction,
  TabState,
  UploadFile,
} from "@fdash-app/web-core";
import type { TFunction } from "i18next";
import type { ReactNode } from "react";
import type { FolderPickerRequest } from "../features/folder-picker/use-folder-picker.ts";
import type { Formatters } from "../features/panel/format.ts";
import type { RunExtra } from "../features/shell/use-shell-context.ts";
import type { UserDataAccess } from "../features/user-data/user-data-sync.ts";
import type { WorkspaceStore } from "../features/workspace/workspace-store.ts";
import type { AppContext } from "../ui/app-shell-parts.ts";

/** What the shell offers a module. */
export interface ModuleHost {
  readonly store: WorkspaceStore;
  /** Runs a command by id (the module's own too), as keys and buttons do. */
  readonly run: (commandId: string, extra?: RunExtra) => void;
  /** Puts the focus in a panel's list. */
  readonly focusList: (panel: PanelIndex) => void;
  /** The rows a panel shows now. */
  readonly rowsOf: (panel: PanelIndex) => readonly Row[];
  /** The input `decideInput` decided, for the module's web-core rules. */
  readonly input: () => InputMode;
  /** The module's per-user data in the core's store (ADR-0032), by its `defineUserData` declaration. */
  readonly userData: UserDataAccess;
  /** The app's strings (the module's own are merged in). */
  readonly t: TFunction;
  /** Whether a command can run now (with `extra` added to the context) and its icon. */
  readonly commandState: (
    commandId: string,
    extra?: RunExtra,
  ) => { readonly enabled: boolean; readonly icon: IconSource };
  /**
   * Shows a message in the status line (an error stays until the user acts); `action` puts a
   * button on it that runs a command by id (Undo).
   */
  readonly notify: (message: string, tone?: "info" | "error", action?: StatusMessageAction) => void;
  /** A new unique id (for an item of a collection). */
  readonly newId: () => string;
  /** The core's API (ADR-0031: a module calls core APIs, the core has no code for it). */
  readonly client: CoreClient;
  /** The user's jobs as the shell knows them now. */
  readonly jobs: () => readonly JobDto[];
  /** Reads the user's jobs again (after a module changed them through `client`). */
  readonly reloadJobs: () => void;
  /** The installed plugins as the shell knows them now (empty until they are known). */
  readonly plugins: () => readonly PluginDto[];
  /** Has the browser download a URL (`Platform.download`), as the core's Download does. */
  readonly download: (url: string) => void;
  /** Files another app shared with fdash (`Platform.sharedFiles`). */
  readonly sharedFiles: SharedFilesSource;
  /** Opens the folder picker; the chosen folder, `null` when the user cancels. */
  readonly pickFolder: (request: FolderPickerRequest) => Promise<VfsPathDto | null>;
  /** Whether files may be written into a folder (its root is writable), by the roots known now. */
  readonly isWritable: (path: VfsPathDto) => boolean;
  /**
   * Uploads files into a folder through the core's upload path (its question about existing
   * names included); `false` when it cannot start now (another upload runs).
   */
  readonly upload: (dir: VfsPathDto, files: readonly UploadFile[]) => Promise<boolean>;
}

/** What a module's end of a path row gets: the panel and the tab the row shows. */
export interface PathRowEndProps {
  readonly panel: PanelIndex;
  readonly tabId: string;
}

/** What a module's section of the places view gets. */
export interface PlacesSectionProps {
  /** Shows a folder in the shown tab and closes the view. */
  readonly open: (path: VfsPathDto) => void;
  /** Closes the view (after a command that changed the tabs). */
  readonly done: () => void;
}

/** A group of folders a module offers in the folder picker (a label and the folders). */
export interface FolderGroup {
  readonly id: string;
  readonly label: string;
  readonly folders: readonly { readonly path: VfsPathDto; readonly name: string }[];
}

/** What the footer at the bottom of a panel gets (above its status line; on a phone above the action bar). */
export interface PanelFooterProps {
  readonly panel: PanelIndex;
  /** The tab the panel shows. */
  readonly tabId: string;
}

/** What a module's detail of a job's row gets: the job, the app's formatters and the time now. */
export interface JobDetailProps {
  readonly job: JobDto;
  readonly formats: Formatters;
  readonly now: number;
}

/** What a module's overlay over the shown list gets (the single layout's pages). */
export interface ListOverlayProps {
  /** Whether the shown list is being read. */
  readonly fetching: boolean;
}

/** The finger's gestures on the shown list of the single layout (`useTouchGestures`). */
export interface ListGestureListener {
  /** The gesture's state after each move; `null` once it ended or was cancelled. */
  readonly move: (state: GestureState | null) => void;
  /** How the gesture ended (a `refresh`: a pull at the list's top released past the threshold). */
  readonly end: (kind: GestureEnd) => void;
}

/** What a module draws in place of the icon of the row at an index; `undefined`: nothing. */
export type RowLeadingFor = (index: number) => RowLeading | undefined;

/**
 * What a module's row decorator gets: a file list's rows, which of them are in view, the module's
 * device settings, and where to report its decorations.
 */
export interface RowDecoratorProps {
  /** The list's rows in their order (the row decorated is found by its index). */
  readonly rows: readonly Row[];
  /** The blocks of `COLUMN_BLOCK_ROWS` rows in view: what to ask the core about, block by block. */
  readonly blocks: readonly number[];
  /** The module's device setting `key` (declared by its web-core half), on this device. */
  readonly setting: (key: string) => boolean;
  /**
   * Hands the list the module's decorations, again whenever they change; `undefined`: none. The
   * same function for as long as the list shows (safe as an effect's dependency).
   */
  readonly report: (leadingFor: RowLeadingFor | undefined) => void;
}

/** What a module's parts of the plugins page get. */
export interface PluginsPageProps {
  /** The installed plugins, and those that wait for the restart. */
  readonly plugins: readonly PluginDto[];
  readonly formats: Formatters;
}

/** What a module knows about the plugins; it says so for as long as the settings are open. */
export interface PluginOffers {
  /**
   * When the module learned it. The plugins with an update are listed first in an order taken once for each `asOf`, so
   * the list does not move while the user works in it.
   */
  readonly asOf: string;
  /** The ids of the plugins that can be updated. */
  readonly updates: readonly string[];
  /** How many things the module's tabs have, by the tab's id. */
  readonly tabCounts: Readonly<Record<string, number>>;
  /** Where plugins were installed from, by the plugin's id. */
  readonly sources: Readonly<Record<string, string>>;
}

export interface PluginsWatchProps extends PluginsPageProps {
  /** Takes a package the core has checked and staged: the page asks to confirm it, as after an upload. */
  readonly onStaged: (staged: StagedPluginDto) => void;
  /** The same function for as long as the settings are open. */
  readonly onOffers: (offers: PluginOffers) => void;
}

/** A tab a module adds to the plugins page, beside "Installed". */
export interface PluginsTab {
  readonly id: string;
  readonly label: string;
  readonly content: ReactNode;
}

/** What a module's part of an installed plugin's entry gets. */
export interface InstalledPluginProps extends PluginsPageProps {
  readonly plugin: PluginDto;
}

/** What a module adds to an installed plugin; each part draws nothing when there is nothing to say. */
export interface InstalledPluginParts {
  /** The one thing to do with it now (an update): a button in its row and on its page. */
  readonly action?: ReactNode;
  /** What went wrong or needs to be known, under its row and on its page. */
  readonly note?: ReactNode;
  /** More about it, on its page only. */
  readonly details?: ReactNode;
}

/** A module running in the shell. */
export interface ModuleInstance {
  /**
   * Calls the listener when what the module contributes changed (the shell renders again). A
   * module watches the shell (the workspace store) only while it has listeners.
   */
  readonly subscribe: (listener: () => void) => () => void;
  readonly commands?: readonly Command<AppContext>[];
  /** How a tab's view is narrowed, `null` when it is not; the same object while nothing changed. */
  readonly narrowing?: (tab: TabState) => ListingNarrowing | null;
  /** Text typed in a file list (a printable character); whether the module took it. */
  readonly type?: (text: string) => boolean;
  /** What the module shows at the bottom of a panel (`null`: nothing). */
  readonly panelFooter?: (props: PanelFooterProps) => ReactNode;
  /** What the module shows at the end of a tab's path row, before its menu button. */
  readonly pathRowEnd?: (props: PathRowEndProps) => ReactNode;
  /** The module's section of the places view, after the roots. */
  readonly placesSection?: (props: PlacesSectionProps) => ReactNode;
  /** Folder groups the folder picker lists after the roots. */
  readonly folderGroups?: () => readonly FolderGroup[];
  /** Menus and dialogs the module has open, drawn once by the shell. */
  readonly overlay?: () => ReactNode;
  /**
   * A part of a job row's second line in the jobs list, after the job's state (`null`: nothing).
   */
  readonly jobDetail?: (props: JobDetailProps) => string | null;
  /** What the module shows on the jobs list's heading row, before the layout's own controls. */
  readonly jobsHeading?: () => ReactNode;
  /** Follows the gestures on the shown list (single layout). */
  readonly listGesture?: ListGestureListener;
  /** What the module draws over the shown list (single layout), without moving it. */
  readonly listOverlay?: (props: ListOverlayProps) => ReactNode;
  /**
   * The module's decorator of a file list's rows: rendered inside each list (it draws nothing; it
   * may ask the core for data per block of rows in view) and reports what to draw in place of
   * rows' icons. The first module that decorates a row wins.
   */
  readonly rowDecorator?: (props: RowDecoratorProps) => ReactNode;
  /** What the module adds to the "File types" page after the file types, read only (`null`: nothing). */
  readonly fileTypesSection?: () => ReactNode;
  /** A tab of the plugins page; without any the page shows the installed plugins alone. */
  readonly pluginsTab?: (props: PluginsPageProps) => PluginsTab;
  /** One line under the title of the plugins page. */
  readonly pluginsSubtitle?: (props: PluginsPageProps) => ReactNode;
  /** What the module shows above the plugins on every tab (`null`: nothing). */
  readonly pluginsHeading?: (props: PluginsPageProps) => ReactNode;
  /** Is there while the settings are open, whatever page they show, and draws nothing. */
  readonly pluginsWatch?: (props: PluginsWatchProps) => ReactNode;
  /** What the module adds to an installed plugin. */
  readonly installedPlugin?: (props: InstalledPluginProps) => InstalledPluginParts;
  /**
   * Runs once the shell is up and the host's services are bound (each time the shell mounts; a
   * module that must act once per page load keeps its own flag).
   */
  readonly start?: () => void;
}

export interface WebModule {
  /** The id of the module, the same as its web-core half's. */
  readonly id: string;
  /** English strings, merged into the app's dictionary (commands' titles under `commands`). */
  readonly strings?: Readonly<Record<string, unknown>>;
  /** Starts the module once per app shell. */
  readonly create: (host: ModuleHost) => ModuleInstance;
}
