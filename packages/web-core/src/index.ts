export { type Command, type CommandOutcome, CommandRegistry } from "./commands/command-registry.ts";
export { WORKSPACE_COMMANDS, type WorkspaceCommandContext } from "./commands/workspace-commands.ts";
export {
  activeTab,
  createTab,
  createWorkspace,
  type EntryNameDto,
  type PanelIndex,
  type PanelState,
  sameName,
  type TabLocation,
  type TabState,
  type WorkspaceAction,
  type WorkspaceState,
  workspaceReducer,
} from "./model/workspace.ts";
export type { ClientResult, CoreClient, CoreClientError } from "./ports/core-client.ts";
