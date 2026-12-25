/**
 * The core's commands, all of them: the app registers this list, and a test that must hold for every
 * command runs over it. Feature modules and plugins add theirs while the shell runs.
 */
import { CLIPBOARD_COMMANDS, type ClipboardContext } from "../clipboard/clipboard-commands.ts";
import { JOB_COMMANDS, type JobsContext } from "../jobs/job-commands.ts";
import { DISCARD_JOB_COMMAND, START_JOB_COMMAND } from "../jobs/start-job.ts";
import { VIEWER_COMMANDS, type ViewerCommandContext } from "../plugins/viewer-commands.ts";
import { STATUS_COMMANDS, type StatusCommandContext } from "../status/status-commands.ts";
import { PAGE_TAB_COMMANDS } from "../tab-kinds/page/commands.ts";
import { VIEWER_TAB_COMMANDS } from "../tab-kinds/viewer/commands.ts";
import { BROWSE_COMMANDS } from "./browse-commands.ts";
import type { Command } from "./command-registry.ts";
import { FILE_COMMANDS } from "./file-commands.ts";
import { SHELL_COMMANDS, type ShellCommandContext } from "./shell-commands.ts";
import { TAB_MENU_COMMANDS, type TabMenuContext } from "./tab-commands.ts";

/** What the core's commands see: the file panels, the jobs, the clipboard and the shell's services. */
export type CoreCommandContext = JobsContext &
  ClipboardContext &
  TabMenuContext &
  ShellCommandContext &
  StatusCommandContext &
  ViewerCommandContext;

export const CORE_COMMANDS: readonly Command<CoreCommandContext>[] = [
  ...BROWSE_COMMANDS,
  ...FILE_COMMANDS,
  ...JOB_COMMANDS,
  ...CLIPBOARD_COMMANDS,
  START_JOB_COMMAND,
  DISCARD_JOB_COMMAND,
  ...TAB_MENU_COMMANDS,
  ...SHELL_COMMANDS,
  ...STATUS_COMMANDS,
  ...VIEWER_COMMANDS,
  ...VIEWER_TAB_COMMANDS,
  ...PAGE_TAB_COMMANDS,
];
