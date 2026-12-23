import type { ConflictPolicyDto, RootDto, UserSettingsDto, VfsPathDto } from "@fdash-app/contracts";
import { Menu, Modal } from "@fdash-app/ui-kit";
import {
  activeTab,
  allTabs,
  type CommandRegistry,
  commandTitle,
  type DeviceSettings,
  groupedTitle,
  type Keymap,
  pluginBarCommandIds,
  type SelectionInfo,
} from "@fdash-app/web-core";
import type { TFunction } from "i18next";
import type { useClipboard } from "../features/clipboard/use-clipboard.ts";
import type { useFileActions } from "../features/files/use-file-actions.ts";
import type { useFolderPicker } from "../features/folder-picker/use-folder-picker.ts";
import { jobLabelTexts } from "../features/jobs/job-label-text.ts";
import type { Formatters } from "../features/panel/format.ts";
import type { ActionBarState } from "../features/shell/use-action-bar.ts";
import type { RunExtra } from "../features/shell/use-shell-context.ts";
import type { useShellDialogActions } from "../features/shell/use-shell-dialog-actions.ts";
import type { Modules } from "../modules/index.ts";
import { AboutDialog } from "./about-dialog.tsx";
import { ActionBarDialog } from "./action-bar-dialog.tsx";
import { type AppContext, menuItems, type ShellMenu } from "./app-shell-parts.ts";
import { iconOf } from "./command-icon.ts";
import { DraftChoiceDialog } from "./draft-choice-dialog.tsx";
import { FileDialogs } from "./file-action-dialog.tsx";
import { FileTypesDialog } from "./file-types-dialog.tsx";
import { FolderPicker } from "./folder-picker.tsx";
import { InfoSheet } from "./info-sheet.tsx";
import { tabTitle } from "./panel-parts.tsx";
import { PlacesView } from "./places-view.tsx";
import { PluginsDialog } from "./plugins-dialog.tsx";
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
  /** What modules add to the places view and the folder picker, and the menus they have open. */
  readonly modules: Pick<Modules, "placesSections" | "folderGroups" | "overlays" | "fileTypesSections">;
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
  open: Pick<ShellDialogsProps, "menu" | "picker" | "clipboard" | "dialogs" | "info"> & {
    readonly modules: Pick<Modules, "overlayOpen">;
  },
): boolean {
  return (
    open.modules.overlayOpen() ||
    open.menu !== null ||
    open.picker.request !== null ||
    open.clipboard.choice !== null ||
    open.dialogs.settingsOpen ||
    open.dialogs.shortcutsOpen ||
    open.dialogs.actionBarOpen ||
    open.dialogs.aboutOpen ||
    open.dialogs.pluginsOpen ||
    open.dialogs.fileTypesOpen ||
    open.info !== null
  );
}

/** The dialogs and menus of the shell; at most one of them is open at a time. */
export function ShellDialogs(props: ShellDialogsProps) {
  const { t, menu, commandContext: context, clipboard, dialogs } = props;
  const workspace = context.workspace;
  const openTabs = allTabs(workspace).flatMap((tab) => (tab.location === null ? [] : [tab.location]));
  const { hasDraft } = props;
  const pluginsAttention = context.restartPending === true ? t("plugins.restart.notice") : undefined;
  const open = (path: VfsPathDto) => {
    props.onMenuClose();
    props.onOpenFolder(path);
  };
  // The file menu acts on the selection or on the cursor row alone (a menu on an unmarked row).
  const scope = menu !== null && "scope" in menu && menu.scope !== undefined ? { menuScope: menu.scope } : {};
  return (
    <>
      <FileDialogs files={props.files} defaultPolicy={props.defaultPolicy} />
      {props.modules.overlays()}
      {menu === null ? null : menu.kind === "places" ? (
        <Modal title={t("places.title")} onClose={props.onMenuClose}>
          <PlacesView
            roots={props.roots}
            onOpen={open}
            sections={props.modules.placesSections({ open, done: props.onMenuClose })}
          />
        </Modal>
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
          groups={props.modules.folderGroups()}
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
      {dialogs.settingsOpen ? (
        <SettingsDialog
          settings={props.settings}
          deviceSettings={props.deviceSettings}
          saving={props.saving}
          onClose={dialogs.closeSettings}
          onSave={dialogs.saveSettings}
          onOpenShortcuts={dialogs.openShortcuts}
          onOpenActionBar={dialogs.openActionBar}
          onOpenPlugins={dialogs.openPlugins}
          onOpenFileTypes={dialogs.openFileTypes}
          {...(pluginsAttention === undefined ? {} : { pluginsAttention })}
          {...(dialogs.settingsDraft === null ? {} : { draft: dialogs.settingsDraft })}
        />
      ) : null}
      {dialogs.shortcutsOpen ? (
        <ShortcutsDialog
          commands={props.registry.all().map((command) => ({
            id: command.id,
            title: groupedTitle(t, command, command.id),
            ...(command.shortcutGroup === undefined ? {} : { group: command.shortcutGroup }),
          }))}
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
      {dialogs.aboutOpen ? (
        <AboutDialog onClose={dialogs.closeAbout} desktopVersion={dialogs.desktopVersion} />
      ) : null}
      {dialogs.pluginsOpen ? (
        <PluginsDialog onClose={dialogs.closePlugins} pickFiles={dialogs.pickFiles} notify={dialogs.notify} />
      ) : null}
      {dialogs.fileTypesOpen ? (
        <FileTypesDialog
          input={context.input}
          sections={props.modules.fileTypesSections()}
          onClose={dialogs.closeFileTypes}
        />
      ) : null}
      {props.info === null ? null : (
        <InfoSheet info={props.info} formats={props.formats} onClose={props.onInfoClose} />
      )}
    </>
  );
}
