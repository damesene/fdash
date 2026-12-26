/**
 * Test entry of the plugin SDK: a harness that runs a plugin's server module in memory with a fake
 * fdash (files, key-value store, settings, HTTP, streams) and records every message, so plugin
 * authors test their plugin in their own test runner without fdash. Like the other entries it
 * uses no Node or DOM types.
 */
export type { FakeFileTree } from "./testing/fake-files.ts";
export type {
  HarnessHttpRequest,
  HarnessHttpResponse,
  HarnessLogEntry,
  HarnessMessage,
} from "./testing/fake-host.ts";
export {
  createPluginHarness,
  type HarnessCommandRequest,
  type HarnessOperationRequest,
  type HarnessRendition,
  type HarnessRenditionRequest,
  type PluginHarness,
  type PluginHarnessOptions,
} from "./testing/harness.ts";
export type { HarnessMount } from "./testing/harness-mount.ts";
export { manifestProblem } from "./testing/manifest-check.ts";
export { type OpenedScreen, type OpenScreenOptions, openScreen } from "./testing/open-screen.ts";
export type { ScreenPreviews } from "./testing/screen-previews.ts";
export { utf8Bytes as textBytes, utf8Text as bytesText } from "./utf8.ts";
