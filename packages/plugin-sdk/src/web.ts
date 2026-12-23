/**
 * Web entry of the plugin SDK, bundled into a plugin's own HTML page that fdash shows in a sandboxed
 * iframe (viewer, side panel; brief 8.7). It wraps the `postMessage` protocol: core calls, the file
 * to show, theme variables, forwarded app shortcuts and focus hand-over (`connect`). No framework
 * is required or provided. A page never builds URLs to fdash: file content comes from `fileUrl`.
 */
export type { FrameRpcMethod, FrameToHost, HostToFrame, PluginManifest } from "@fdash-app/contracts";
export {
  connect,
  FRAME_CALL_TIMEOUT_MS,
  FrameCallError,
  type FrameFile,
  type FrameKeyEvent,
  type FrameMessageEvent,
  type FramePage,
  type FrameRendition,
  type FrameWindow,
} from "./frame-page.ts";
export { PLUGIN_API_VERSION } from "./version.ts";
