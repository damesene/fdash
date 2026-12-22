import { formatPathText, TAB_SETS_DATA } from "@fdash-app/contracts";
import { type StoredTabSet, type TabSetContent, tabSetCommands } from "@fdash-app/web-core";
import { createElement, type ReactNode } from "react";
import { errorText } from "../../features/errors/error-text.ts";
import type { FolderGroup, ModuleHost, ModuleInstance, PlacesSectionProps } from "../web-module.ts";
import { SaveTabSetDialog } from "./save-tab-set-dialog.tsx";
import { TabSetsSection } from "./tab-sets-section.tsx";
import type { SavingTabSet, TabSetsState } from "./tab-sets-state.ts";

/**
 * Saved tab sets in the shell (ADR-0031): the sets (a collection of the per-user data store), the
 * dialog that names a new one, their section of the places view and one folder picker group per
 * set. Behaviour is web-core's (`modules/tab-sets`); this class keeps the state.
 */
export class TabSetsRuntime implements ModuleInstance, TabSetsState {
  readonly host: ModuleHost;
  readonly #sets;
  readonly #listeners = new Set<() => void>();
  #stopSets: (() => void) | null = null;
  #saving: (SavingTabSet & { readonly content: TabSetContent }) | null = null;
  readonly commands: ReturnType<typeof tabSetCommands>;

  constructor(host: ModuleHost) {
    this.host = host;
    this.#sets = host.userData.collection(TAB_SETS_DATA);
    this.commands = tabSetCommands({
      sets: () => this.sets,
      save: (content) => {
        this.#saving = { content, busy: false, error: null };
        this.#changed();
      },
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

  readonly overlay = (): ReactNode =>
    this.#saving === null ? null : createElement(SaveTabSetDialog, { runtime: this });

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

  #changed(): void {
    for (const listener of this.#listeners) listener();
  }
}
