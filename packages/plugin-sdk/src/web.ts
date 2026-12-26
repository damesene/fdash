/**
 * Web entry of the plugin SDK, bundled into a plugin's own HTML page that fdash shows in a sandboxed
 * iframe (viewer, or a tab of its own; brief 8.7). It wraps the `postMessage` protocol: core calls, the file
 * to show, theme variables, forwarded app shortcuts and focus hand-over (`connect`). No framework
 * is required or provided. A page never builds URLs to fdash: file content comes from `fileUrl`,
 * kept and renewed by `fileAccess`. `viewerChrome` and `openViewer` are the shell every built-in
 * viewer page shares (its header, its start), styled by `page/fdash-page.css`.
 */
export type {
  FrameJob,
  FrameRpcMethod,
  FrameToHost,
  HostToFrame,
  PluginManifest,
  ViewState,
} from "@fdash-app/contracts";
export {
  defaultFittedEdge,
  type FitSize,
  fitScale,
  fittedEdge,
  isSmallStage,
  MAX_RENDITION_PIXEL_RATIO,
  PAGE_DATA_MAX_BYTES,
  renditionPixelRatio,
  SMALL_STAGE_CSS_EDGE,
  SMALL_STAGE_EDGE,
  TASK_INPUT_MAX_BYTES,
  TEXT_MATCHES_MAX,
  TEXT_QUERY_MAX_LENGTH,
  VIEW_STATE_MAX_BYTES,
} from "@fdash-app/contracts";
export {
  contentRangeTotal,
  FILE_URL_MARGIN_MS,
  type FileAccess,
  fileAccess,
  type StatusAnswer,
} from "./file-access.ts";
export { connect, FRAME_CALL_TIMEOUT_MS } from "./frame-page.ts";
export type { FrameDragEvent, FrameKeyEvent, FrameMessageEvent, FrameWindow } from "./frame-window.ts";
export {
  FrameCallError,
  type FrameContext,
  type FrameFile,
  type FramePage,
  type FrameRendition,
  type HandedFile,
  type PageStore,
} from "./page-api.ts";
export { taskPath } from "./task-path.ts";
export type {
  PageText,
  TextAt,
  TextEncoding,
  TextLine,
  TextMatch,
  TextMatchCount,
  TextMatchCounts,
  TextMatches,
  TextMatchesSearch,
  TextScanOptions,
  TextScanProgress,
  TextSearch,
} from "./text-scans.ts";
export { PLUGIN_API_VERSION } from "./version.ts";
export {
  type ChromeButton,
  type ChromeText,
  openViewer,
  pageElement,
  READING_TEXT,
  type ViewerChrome,
  type ViewerChromeElements,
  type ViewerRegion,
  type ViewerWindow,
  viewerChrome,
} from "./viewer-chrome.ts";
