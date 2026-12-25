/** What the host of a page is made with. */
import type { HostToFrame, ViewState } from "@fdash-app/contracts";
import type { DeviceKind } from "../settings/device-kind.ts";
import type { FrameCalls } from "./frame-calls.ts";

type Init = Extract<HostToFrame, { type: "init" }>;
export type FrameFiles = readonly NonNullable<Init["files"]>[number][];

/** The page's start: what `init` tells it. */
export interface FrameStart {
  readonly pluginId: string;
  readonly slot: Init["slot"];
  readonly theme: Readonly<Record<string, string>>;
  readonly locale: string;
  /** Shortcuts the app owns; the page forwards them (`key`). Canonical chords. */
  readonly appKeys: readonly string[];
  /** The kind of device: whose settings hold here (ADR-0053). */
  readonly device: DeviceKind;
  /** The page is on the screen, not behind another tab (ADR-0052). */
  readonly shown: boolean;
  readonly file?: Init["file"];
  /** Slot `tab`: what was marked when the page was opened; absent when that is not known any more. */
  readonly files?: FrameFiles;
  /** What the viewer saved for `file`, or the page of a tab for its tab, before (`state.save`). */
  readonly state?: ViewState;
  /** The page is in a window of its own. */
  readonly detached?: true;
}

/** Where the page is now: what `init` tells of it may change later. */
export type FrameSituation = Pick<FrameStart, "locale" | "appKeys" | "device" | "shown">;

/** What may change while the page is open: its situation and the plugin's settings. */
export interface FrameContext extends FrameSituation {
  /** Absent when the app does not know them: the host reads them for a plugin that uses them. */
  readonly settings?: Readonly<Record<string, unknown>>;
}

export interface FrameHostDeps {
  readonly start: FrameStart;
  /**
   * The channel's random per-page token (frame protocol 2, M5-7), from the app's frame connection:
   * sent in `init`, required on every later message from the page.
   */
  readonly token: string;
  /** The plugin's manifest grants `permissions.fs: "read"`: file calls are allowed. */
  readonly readsFiles: boolean;
  /**
   * The plugin uses `frame.settings`: its settings are read while the frame loads, for the page's first
   * call, and are part of what the page hears when its context changes.
   */
  readonly usesSettings?: boolean;
  /** The plugin uses `frame.tasks`: its page may start and cancel its tasks. */
  readonly runsTasks?: boolean;
  /**
   * The frame's CSS size and the device pixel ratio, given when the plugin uses
   * `frame.renditions`: a viewer's host asks for the shown file's rendition fitted to it while the
   * frame loads (`defaultFittedEdge`, the shared rule).
   */
  readonly renditionFrame?: {
    readonly width: number;
    readonly height: number;
    readonly devicePixelRatio: number;
  };
  readonly calls: FrameCalls;
  /** Sends a message to the page (the app posts it to the frame's window). */
  readonly post: (message: HostToFrame) => void;
  /** The page forwarded one of the app's keys. */
  readonly onKey: (chord: string) => void;
  /** The page hands focus back to the app. */
  readonly onFocusLeave: () => void;
}
