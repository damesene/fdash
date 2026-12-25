/**
 * The commands with a button in a viewer's header, in its order (owner decision 2026-12-25: no Close, the tab has its
 * own X). A button is there only while its command can run, so the header never asks where the viewer is.
 */
export const VIEWER_HEADER_COMMANDS: readonly string[] = ["viewer.switch", "tab.detach", "viewer.attach"];
