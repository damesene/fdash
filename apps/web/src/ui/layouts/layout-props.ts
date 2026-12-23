import type { RootDto, UserSettingsDto, VfsPathDto } from "@fdash-app/contracts";
import type { JobCardItem, JobsSection } from "@fdash-app/ui-kit";
import type {
  CommandRegistry,
  DeviceSettings,
  Keymap,
  ListingNarrowing,
  PanelIndex,
  StatusLineMessage,
  TabDefaults,
  TabState,
  WorkspaceState,
} from "@fdash-app/web-core";
import type { ReactNode } from "react";
import type { Formatters } from "../../features/panel/format.ts";
import type { PanelView } from "../../features/panel/use-panel-view.ts";
import type { ActionBarState } from "../../features/shell/use-action-bar.ts";
import type { LayoutSurfaceState } from "../../features/shell/use-layout-surface.ts";
import type { PanelHandlers } from "../../features/shell/use-panel-handlers.ts";
import type { usePanelSignals } from "../../features/shell/use-panel-signals.ts";
import type { RunExtra } from "../../features/shell/use-shell-context.ts";
import type { WorkspaceStore } from "../../features/workspace/workspace-store.ts";
import type { ListGestureListener, ListOverlayProps, PlacesSectionProps } from "../../modules/index.ts";
import type { AppContext, ShellMenu } from "../app-shell-parts.ts";
import type { JobsBarModel, JobsButtonModel } from "../jobs-bar-model.ts";
import type { ListEvents } from "../panel-parts.tsx";
import type { ShellFrameSlots } from "./shell-frame.tsx";

/** Runs a command by id with the shell's latest context (`useShellContext`). */
type RunCommand = (commandId: string, extra?: RunExtra) => void;

/**
 * What every header gets from the shell (owner decision 2026-12-21): the app menu at its logo (the
 * web-core command menu "app": Upload, Settings). The header also holds the tabs, which each
 * layout builds from the workspace; it shows no messages (they are in the status line).
 */
export interface HeaderModel {
  /** Whether the app menu is open. */
  readonly menuOpen: boolean;
  /** Opens the app menu at the logo. */
  readonly openMenu: (anchor: HTMLElement) => void;
  /** Something in the app menu waits for the user (a dot on the logo, brief 11.11), translated. */
  readonly attention?: string | undefined;
}

/** What every bottom bar can show: the commands now, the clipboard and the shown selection. */
export interface BarModel {
  readonly keymap: Keymap;
  readonly registry: CommandRegistry<AppContext>;
  readonly context: AppContext;
  readonly hasDraft: boolean;
  /** The phone's action bar: the user's lists and the bar's slots per mode. */
  readonly actionBar: ActionBarState;
  /** What the shown tab has selected (items, and bytes of the selected files); `null`: nothing. */
  readonly selection: { readonly count: number; readonly bytes: number } | null;
  readonly formats: Formatters;
  readonly run: RunCommand;
  readonly onMenu: (menu: ShellMenu) => void;
}

/**
 * The status line's message (owner decision 2026-12-21, web-core `statusLineMessage`): an info for
 * `STATUS_INFO_MS`, an error until the user acts (`status.openMessage`, `status.dismissMessage`).
 */
export interface StatusModel {
  readonly message: StatusLineMessage | null;
  readonly run: RunCommand;
}

/**
 * The user's jobs as every layout can show them (owner decisions 2026-12-21): the jobs row above
 * the status lines while something is pending (across both panels on a desktop), the jobs button
 * at the end of the status line, the jobs list it opens (the jobs panel rising from the jobs row and
 * status line in both layouts) and the cards in the desktop's corner. Buttons run job commands by id (`targetJobId` for one job).
 */
export interface JobsModel {
  readonly open: boolean;
  /** The corner panel stays open when the user clicks elsewhere. */
  readonly pinned: boolean;
  /** Id of the jobs list (the All jobs button's `aria-controls`). */
  readonly panelId: string;
  /** The job the list shows in view (a chip's details). */
  readonly focusJobId?: string;
  /** The list's row that has keyboard focus changed (`null`: focus left the list). */
  readonly onFocusRow: (jobId: string | null) => void;
  /** The jobs row; `null` while it has no chips (nothing pending, nothing just finished). */
  readonly bar: JobsBarModel | null;
  /** The jobs button at the end of the status line, always there. */
  readonly all: JobsButtonModel;
  /** The jobs list: pending jobs, then finished ones. */
  readonly sections: readonly JobsSection[];
  /** What the feature modules put on the jobs list's heading row, before the layout's controls. */
  readonly headingEnd?: ReactNode;
  /** A restart waits for the running jobs: the list offers "Cancel scheduled restart" (brief 11.11). */
  readonly restartScheduled?: boolean;
  readonly cards: readonly JobCardItem[];
  /** Cards that did not fit ("+N more"). */
  readonly more: number;
  readonly run: RunCommand;
}

/** The workspace model and the shell's services a layout shows the file panels with. */
interface WorkspaceModel {
  readonly store: WorkspaceStore;
  readonly workspace: WorkspaceState;
  readonly views: readonly [PanelView, PanelView];
  readonly roots: readonly RootDto[];
  readonly settings: UserSettingsDto;
  readonly deviceSettings: DeviceSettings;
  /** Keeps this device's settings (the dual layout's panel split). */
  readonly saveDeviceSettings: (settings: DeviceSettings) => void;
  readonly tabDefaults: TabDefaults;
  readonly collator: Intl.Collator;
  /** How a tab's view is narrowed (type to filter): pages beside the shown tab use it too. */
  readonly narrowing: (tab: TabState) => ListingNarrowing | null;
  /**
   * What feature modules show at the bottom of a panel (the filter input): above its status line,
   * on a phone above the action bar. A generic slot; layouts place it, never look into it.
   */
  readonly panelFooter: (panel: PanelIndex, tabId: string) => ReactNode;
  /** What feature modules show at the end of a tab's path row (the bookmark button). */
  readonly pathRowEnd: (panel: PanelIndex, tabId: string) => ReactNode;
  /** What feature modules add to the places view (the bookmarks). */
  readonly placesSections: (props: PlacesSectionProps) => ReactNode;
  /** Feature modules that follow the gestures on the shown list of a phone's pages (pull to refresh). */
  readonly listGesture: ListGestureListener;
  /** What feature modules draw over the shown list of a phone's pages (the pull spinner). */
  readonly listOverlay: (props: ListOverlayProps) => ReactNode;
  readonly signals: ReturnType<typeof usePanelSignals>;
  readonly listEvents: (panel: PanelIndex) => ListEvents;
  readonly onLongPress: () => void;
  readonly handlers: (panel: PanelIndex) => PanelHandlers;
  /** Width of the shell in CSS pixels, read when a gesture needs it. */
  readonly viewportWidth: () => number;
  readonly run: RunCommand;
  readonly openFolder: (path: VfsPathDto) => void;
  readonly onMenu: (menu: ShellMenu) => void;
}

/**
 * What a layout composition gets from the app shell (`LAYOUTS`): the same for every layout. A
 * composition decides how the header, the file panels and the bottom bar look; the shared parts
 * between them come in `frame`.
 */
export interface LayoutProps {
  readonly frame: ShellFrameSlots;
  readonly header: HeaderModel;
  readonly workspace: WorkspaceModel;
  readonly bar: BarModel;
  readonly status: StatusModel;
  readonly jobs: JobsModel;
  /** Which of its own views (drawers) a layout shows: one generic slot, never a field per view. */
  readonly surface: LayoutSurfaceState;
}
