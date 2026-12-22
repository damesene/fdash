import { formatPathText, TAB_SETS_DATA } from "@fdash-app/contracts";
import { type StoredTabSet, type TabSetContent, tabSetCommands } from "@fdash-app/web-core";
import { createElement, type ReactNode } from "react";
import { errorText } from "../../features/errors/error-text.ts";
import type { FolderGroup, ModuleHost, ModuleInstance, PlacesSectionProps } from "../web-module.ts";
import { SaveTabSetDialog } from "./save-tab-set-dialog.tsx";
import { TabSetsMenu } from "./tab-sets-menu.tsx";
import { TabSetsSection } from "./tab-sets-section.tsx";
import type { SavingTabSet, TabSetsState } from "./tab-sets-state.ts";

/**
 * Saved tab sets in the shell (ADR-0031): the sets (a collection of the per-user data store), the
 * dialog that names a new one, the menu "Tab sets…", their section of the places view, one folder
 * picker group per set and the messages after opening (with Undo) or adding a set. Behaviour is web-core's (`modules/tab-sets`); this class keeps the state.
 */
export class TabSetsRuntime implements ModuleInstance, TabSetsState {
  readonly host: ModuleHost;
  readonly #sets;
  readonly #listeners = new Set<() => void>();
  #stopSets: (() => void) | null = null;
  #saving: (SavingTabSet & { readonly content: TabSetContent }) | null = null;
  #menuOpen = false;
  readonly commands: ReturnType<typeof tabSetCommands>;

  constructor(host: ModuleHost) {
    this.host = host;
    this.#sets = host.userData.collection(TAB_SETS_DATA);
    const { t } = host;
    this.commands = tabSetCommands({
      sets: () => this.sets,
      save: (content) => {
        this.#saving = { content, busy: false, error: null };
        this.#changed();
      },
      openMenu: () => {
        this.#menuOpen = true;
        this.#changed();
      },
      opened: (set) =>
        host.notify(t("tabSets.opened", { name: set.value.name }), "info", {
          label: t("tabSets.undo"),
          commandId: "tabSet.undo",
        }),
      added: (set, count) =>
        host.notify(
          count === 0
            ? t("tabSets.addedNone", { name: set.value.name })
            : t("tabSets.added", { count, name: set.value.name }),
        ),
      restored: () => host.notify(t("tabSets.restored")),
    });
  }

  get sets(): readonly StoredTabSet[] {
    return [...this.#sets.items].sort((a, b) => a.value.name.localeCompare(b.value.name));
  }

  get saving(): SavingTabSet | null {
    return this.#saving;
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    this.#stopSets ??= this.#sets.subscribe(() => this.#changed());
    return () => {
      this.#listeners.delete(listener);
      if (this.#listeners.size === 0) {
        this.#stopSets?.();
        this.#stopSets = null;
      }
    };
  };

  readonly placesSection = (props: PlacesSectionProps): ReactNode =>
    createElement(TabSetsSection, { runtime: this, ...props });

  readonly folderGroups = (): readonly FolderGroup[] =>
    this.sets.map((set) => ({
      id: `tab-set-${set.id}`,
      label: this.host.t("tabSets.picker", { name: set.value.name }),
      folders: [...set.value.panels[0], ...set.value.panels[1]].map((path) => ({
        path,
        name: formatPathText(path),
      })),
    }));

  /** The name dialog while saving, else the menu of the saved sets while it is open. */
  readonly overlay = (): ReactNode => {
    if (this.#saving !== null) return createElement(SaveTabSetDialog, { runtime: this });
    return this.#menuOpen ? createElement(TabSetsMenu, { runtime: this }) : null;
  };

  save(name: string): void {
    const saving = this.#saving;
    if (saving === null || saving.busy) return;
    this.#saving = { ...saving, busy: true, error: null };
    this.#changed();
    const { panels } = saving.content;
    void this.#sets
      .save(this.host.newId(), { name, panels: [[...panels[0]], [...panels[1]]] })
      .then((error) => {
        if (error === null) {
          this.#saving = null;
          this.host.notify(this.host.t("tabSets.saved", { name }));
        } else this.#saving = { ...saving, busy: false, error: errorText(this.host.t, error) };
        this.#changed();
      });
  }

  closeSave(): void {
    this.#saving = null;
    this.#changed();
  }

  closeMenu(): void {
    this.#menuOpen = false;
    this.#changed();
  }

  #changed(): void {
    for (const listener of this.#listeners) listener();
  }
}
