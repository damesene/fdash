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
  type CommandRegistry,
  clipboardDrafts,
  type DeviceSettings,
  type SelectionInfo,
} from "@fdash/web-core";
import type { TFunction } from "i18next";
import type { DraftChoiceRequest } from "../features/clipboard/use-clipboard.ts";
import type { useFileActions } from "../features/files/use-file-actions.ts";
import type { useFolderPicker } from "../features/folder-picker/use-folder-picker.ts";
import type { Formatters } from "../features/panel/format.ts";
import type { SettingsPatch } from "../features/settings/use-settings.ts";
import { type AppContext, menuItems, type ShellMenu } from "./app-shell-parts.ts";
import { BookmarksView } from "./bookmarks-view.tsx";
import { DraftChoiceDialog } from "./draft-choice-dialog.tsx";
import { FileDialogs } from "./file-action-dialog.tsx";
import { FolderPicker } from "./folder-picker.tsx";
import { InfoSheet } from "./info-sheet.tsx";
import { NameDialog } from "./name-dialog.tsx";
import { tabTitle } from "./panel-parts.tsx";
import { SettingsDialog } from "./settings-dialog.tsx";

export interface ShellDialogsProps {
  readonly t: TFunction;
  readonly registry: CommandRegistry<AppContext>;
  readonly commandContext: AppContext;
  readonly run: (commandId: string, extra?: Partial<Pick<AppContext, "targetTabSetId">>) => void;
  readonly menu: ShellMenu | null;
  readonly onMenuClose: () => void;
  readonly files: ReturnType<typeof useFileActions>;
  readonly defaultPolicy: ConflictPolicyDto;
  readonly picker: ReturnType<typeof useFolderPicker>;
  readonly roots: readonly RootDto[];
  readonly bookmarks: readonly BookmarkDto[];
  readonly tabSets: readonly TabSetDto[];
  readonly onOpenFolder: (path: VfsPathDto) => void;
  readonly clipboardChoice: DraftChoiceRequest | null;
  readonly choiceTitle: (request: DraftChoiceRequest) => string;
  readonly onChoice: (answer: "new" | "add" | null) => void;
  readonly savingTabSet: { readonly busy: boolean; readonly error: string | null } | null;
  readonly onSaveTabSet: (name: string) => void;
  readonly onTabSetClose: () => void;
  readonly settingsOpen: boolean;
  readonly settings: UserSettingsDto;
  readonly deviceSettings: DeviceSettings;
  readonly saving: boolean;
  readonly onSettingsClose: () => void;
  readonly onSettingsSave: (patch: SettingsPatch, device: DeviceSettings) => void;
  /** The properties shown (`selection.info`), or `null`. */
  readonly info: SelectionInfo | null;
  readonly formats: Formatters;
  readonly onInfoClose: () => void;
}

/** The dialogs and menus of the shell; at most one of them is open at a time. */
export function ShellDialogs(props: ShellDialogsProps) {
  const { t, menu, commandContext: context } = props;
  const workspace = context.workspace;
  const openTabs = [...workspace.panels[0].tabs, ...workspace.panels[1].tabs].flatMap((tab) =>
    tab.location === null ? [] : [tab.location],
  );
  const hasDraft = clipboardDrafts(context.jobs).length > 0;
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
          />
        </Dialog>
      ) : (
        <Menu
          title={
            menu.kind === "tab"
              ? t("tabMenu.title", {
                  name: tabTitle(activeTab(workspace).location, props.roots, t("panel.roots")),
                })
              : t(`menus.${menu.kind}`)
          }
          items={menuItems(t, menu.kind, props.registry, context, hasDraft)}
          onSelect={(commandId) => props.run(commandId)}
          onClose={props.onMenuClose}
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
      {props.clipboardChoice === null ? null : (
        <DraftChoiceDialog
          request={props.clipboardChoice}
          existingTitle={props.choiceTitle(props.clipboardChoice)}
          onAnswer={props.onChoice}
        />
      )}
      {props.savingTabSet === null ? null : (
        <NameDialog
          title={t("tabSets.saveTitle")}
          confirmLabel={t("tabSets.save")}
          busy={props.savingTabSet.busy}
          error={props.savingTabSet.error}
          onConfirm={props.onSaveTabSet}
          onClose={props.onTabSetClose}
        />
      )}
      {props.settingsOpen ? (
        <SettingsDialog
          settings={props.settings}
          deviceSettings={props.deviceSettings}
          saving={props.saving}
          onClose={props.onSettingsClose}
          onSave={props.onSettingsSave}
        />
      ) : null}
      {props.info === null ? null : (
        <InfoSheet info={props.info} formats={props.formats} onClose={props.onInfoClose} />
      )}
    </>
  );
}
