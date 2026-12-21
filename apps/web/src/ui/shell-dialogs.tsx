import type {
  BookmarkDto,
  ConflictPolicyDto,
  RootDto,
  TabSetDto,
  UserSettingsDto,
  VfsPathDto,
} from "@fdash/contracts";
import { Dialog, Menu } from "@fdash/ui-kit";
import {
  activeTab,
  allTabs,
  type CommandRegistry,
  categorizedTitle,
  commandTitle,
  type DeviceSettings,
  type Keymap,
  pluginBarCommandIds,
  type SelectionInfo,
} from "@fdash/web-core";
import type { TFunction } from "i18next";
import type { useClipboard } from "../features/clipboard/use-clipboard.ts";
import type { useFileActions } from "../features/files/use-file-actions.ts";
import type { useFolderPicker } from "../features/folder-picker/use-folder-picker.ts";
import { jobLabelTexts } from "../features/jobs/job-label-text.ts";
import type { Formatters } from "../features/panel/format.ts";
import type { ActionBarState } from "../features/shell/use-action-bar.ts";
import type { RunExtra } from "../features/shell/use-shell-context.ts";
import type { useShellDialogActions } from "../features/shell/use-shell-dialog-actions.ts";
import { ActionBarDialog } from "./action-bar-dialog.tsx";
import { type AppContext, menuItems, type ShellMenu } from "./app-shell-parts.ts";
import { bookmarkRowActions } from "./bookmark-rows.tsx";
import { BookmarksView } from "./bookmarks-view.tsx";
import { iconOf } from "./command-icon.ts";
import { DraftChoiceDialog } from "./draft-choice-dialog.tsx";
import { FileDialogs } from "./file-action-dialog.tsx";
import { FolderPicker } from "./folder-picker.tsx";
import { hotlistMenu } from "./hotlist-menu.ts";
import { InfoSheet } from "./info-sheet.tsx";
import { NameDialog } from "./name-dialog.tsx";
import { tabTitle } from "./panel-parts.tsx";
import { SettingsDialog } from "./settings-dialog.tsx";
import { ShortcutsDialog } from "./shortcuts-dialog.tsx";

export interface ShellDialogsProps {
  readonly t: TFunction;
  readonly registry: CommandRegistry<AppContext>;
  readonly commandContext: AppContext;
  /** Whether a clipboard draft waits to be pasted (the app shell reads the drafts once). */
  readonly hasDraft: boolean;
  readonly run: (commandId: string, extra?: RunExtra) => void;
  readonly keymap: Keymap;
  /** The phone's action bar lists and slots (what More lists follows them). */
  readonly actionBar: ActionBarState;
  readonly menu: ShellMenu | null;
  readonly onMenuClose: () => void;
  readonly files: ReturnType<typeof useFileActions>;
  readonly defaultPolicy: ConflictPolicyDto;
  readonly picker: ReturnType<typeof useFolderPicker>;
  readonly roots: readonly RootDto[];
  readonly bookmarks: readonly BookmarkDto[];
  readonly tabSets: readonly TabSetDto[];
  readonly onOpenFolder: (path: VfsPathDto) => void;
  /** The question which clipboard draft to add to. */
  readonly clipboard: Pick<ReturnType<typeof useClipboard>, "choice" | "answer">;
  /** The settings dialog and the tab set name dialog. */
  readonly dialogs: ReturnType<typeof useShellDialogActions>;
  readonly settings: UserSettingsDto;
  readonly deviceSettings: DeviceSettings;
  readonly saving: boolean;
  /** The properties shown (`selection.info`), or `null`. */
  readonly info: SelectionInfo | null;
  readonly formats: Formatters;
  readonly onInfoClose: () => void;
}

/** Whether one of the shell's own dialogs or menus is open (`ShellDialogs`; file dialogs aside). */
export function shellDialogOpen(
  open: Pick<ShellDialogsProps, "menu" | "picker" | "clipboard" | "dialogs" | "info">,
): boolean {
  return (
    open.menu !== null ||
    open.picker.request !== null ||
    open.clipboard.choice !== null ||
    open.dialogs.settingsOpen ||
    open.dialogs.shortcutsOpen ||
    open.dialogs.actionBarOpen ||
    open.dialogs.savingTabSet !== null ||
    open.info !== null
  );
}

/** The dialogs and menus of the shell; at most one of them is open at a time. */
export function ShellDialogs(props: ShellDialogsProps) {
  const { t, menu, commandContext: context, clipboard, dialogs } = props;
  const workspace = context.workspace;
  const openTabs = allTabs(workspace).flatMap((tab) => (tab.location === null ? [] : [tab.location]));
  const { hasDraft } = props;
  // The file menu acts on the selection or on the cursor row alone (a menu on an unmarked row).
  const scope = menu !== null && "scope" in menu && menu.scope !== undefined ? { menuScope: menu.scope } : {};
  const hotlist = menu?.kind === "hotlist" ? hotlistMenu(t, props.registry, context) : null;
  return (
    <>
      <FileDialogs files={props.files} defaultPolicy={props.defaultPolicy} />
      {menu === null ? null : menu.kind === "bookmarks" ? (
        <Dialog title={t("bookmarks.title")} onClose={props.onMenuClose}>
          <BookmarksView
            roots={props.roots}
            bookmarks={props.bookmarks}
            tabSets={props.tabSets}
            onOpen={(path) => {
              props.onMenuClose();
              props.onOpenFolder(path);
            }}
            onOpenTabSet={(tabSetId) => {
              props.onMenuClose();
              props.run("tabSet.open", { targetTabSetId: tabSetId });
            }}
            bookmarkActions={bookmarkRowActions(t, props.registry, context, props.run)}
          />
        </Dialog>
      ) : menu.kind === "hotlist" ? (
        <Menu
          label={t("hotlist.title")}
          items={hotlist?.items ?? []}
          onSelect={(id) => {
            const chosen = hotlist?.select(id);
            if (chosen !== undefined && chosen !== null) props.run(...chosen);
          }}
          onClose={props.onMenuClose}
          {...(menu.anchor === undefined ? {} : { anchor: menu.anchor })}
        />
      ) : (
        <Menu
          label={
            menu.kind === "tab"
              ? t("tabMenu.title", {
                  name: tabTitle(activeTab(workspace).location, props.roots, t("panel.roots")),
                })
              : t(`menus.${menu.kind}`)
          }
          items={menuItems(
            t,
            menu.kind,
            props.registry,
            { ...context, ...scope },
            hasDraft,
            props.keymap,
            props.actionBar,
          )}
          onSelect={(commandId) => props.run(commandId, scope)}
          onClose={props.onMenuClose}
          backLabel={(name) => t("menus.backFrom", { name })}
          {...(menu.anchor === undefined ? {} : { anchor: menu.anchor })}
        />
      )}
      {props.picker.request === null ? null : (
        <FolderPicker
          request={props.picker.request}
          openTabs={openTabs}
          roots={props.roots}
          bookmarks={props.bookmarks}
          tabSets={props.tabSets}
          onChoose={props.picker.finish}
          onCancel={() => props.picker.finish(null)}
        />
      )}
      {clipboard.choice === null ? null : (
        <DraftChoiceDialog
          request={clipboard.choice}
          existingTitle={jobLabelTexts(t, clipboard.choice.existing.label).short}
          onAnswer={clipboard.answer}
        />
      )}
      {dialogs.savingTabSet === null ? null : (
        <NameDialog
          title={t("tabSets.saveTitle")}
          confirmLabel={t("tabSets.save")}
          busy={dialogs.savingTabSet.busy}
          error={dialogs.savingTabSet.error}
          onConfirm={dialogs.saveTabSet}
          onClose={dialogs.closeTabSet}
        />
      )}
      {dialogs.settingsOpen ? (
        <SettingsDialog
          settings={props.settings}
          deviceSettings={props.deviceSettings}
          saving={props.saving}
          onClose={dialogs.closeSettings}
          onSave={dialogs.saveSettings}
          onOpenShortcuts={dialogs.openShortcuts}
          onOpenActionBar={dialogs.openActionBar}
          {...(dialogs.settingsDraft === null ? {} : { draft: dialogs.settingsDraft })}
        />
      ) : null}
      {dialogs.shortcutsOpen ? (
        <ShortcutsDialog
          commands={props.registry
            .all()
            .map((command) => ({ id: command.id, title: categorizedTitle(t, command, command.id) }))}
          keymap={props.settings.keymap}
          saving={props.saving}
          onClose={dialogs.closeShortcuts}
          onSave={dialogs.saveShortcuts}
        />
      ) : null}
      {dialogs.actionBarOpen ? (
        <ActionBarDialog
          order={props.actionBar.order}
          slots={props.actionBar.slots}
          hasDraft={hasDraft}
          titleOf={(commandId) => commandTitle(t, props.registry.get(commandId), commandId)}
          iconOf={(commandId) => iconOf(props.registry.get(commandId))}
          pluginCommandIds={pluginBarCommandIds(props.registry.all())}
          registered={(commandId) => props.registry.get(commandId) !== undefined}
          saving={props.saving}
          onClose={dialogs.closeActionBar}
          onSave={dialogs.saveActionBar}
        />
      ) : null}
      {props.info === null ? null : (
        <InfoSheet info={props.info} formats={props.formats} onClose={props.onInfoClose} />
      )}
    </>
  );
}
