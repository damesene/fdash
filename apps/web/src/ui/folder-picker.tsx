import {
  type BookmarkDto,
  formatPathText,
  formatSegmentDisplay,
  type RootDto,
  type TabSetDto,
  type VfsPathDto,
} from "@fdash/contracts";
import { Button, ChoiceList, Dialog, DialogActions, FieldGroup, FormError } from "@fdash/ui-kit";
import { parentOf, sameLocation } from "@fdash/web-core";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useCoreClient } from "../features/core-client-context.tsx";
import { failureText } from "../features/errors/error-text.ts";
import type { FolderPickerRequest } from "../features/folder-picker/use-folder-picker.ts";
import { fetchListing, listingQueryKey } from "../features/panel/use-panel-view.ts";

export interface FolderPickerProps {
  readonly request: FolderPickerRequest;
  /** Folders of the open tabs, listed first. */
  readonly openTabs: readonly VfsPathDto[];
  readonly roots: readonly RootDto[];
  readonly bookmarks: readonly BookmarkDto[];
  readonly tabSets: readonly TabSetDto[];
  readonly onChoose: (path: VfsPathDto) => void;
  readonly onCancel: () => void;
}

/**
 * Chooses a folder (brief 11.5): open tabs first, then roots, bookmarks and saved tab sets. Any of
 * them opens that folder in the picker, which lists its subfolders to go deeper; "Choose this
 * folder" returns the folder shown.
 */
export function FolderPicker(props: FolderPickerProps) {
  const { t } = useTranslation();
  const [folder, setFolder] = useState<VfsPathDto | null>(null);
  const choosable = folder !== null && props.request.canChoose(folder);
  return (
    <Dialog title={props.request.title} onClose={props.onCancel}>
      <div className="grid gap-3">
        {folder === null ? (
          <Start {...props} onOpen={setFolder} />
        ) : (
          <Browse folder={folder} onOpen={setFolder} />
        )}
        <DialogActions>
          <Button onClick={props.onCancel}>{t("picker.cancel")}</Button>
          {folder === null ? null : (
            <Button
              variant="primary"
              data-autofocus
              disabled={!choosable}
              onClick={() => props.onChoose(folder)}
            >
              {t("picker.choose")}
            </Button>
          )}
        </DialogActions>
      </div>
    </Dialog>
  );
}

function FolderButtons({
  label,
  folders,
  onOpen,
}: {
  readonly label: string;
  readonly folders: readonly { readonly path: VfsPathDto; readonly name: string }[];
  readonly onOpen: (path: VfsPathDto) => void;
}) {
  if (folders.length === 0) return null;
  return (
    <FieldGroup label={label}>
      <ChoiceList
        choices={folders.map((folder) => ({
          key: JSON.stringify(folder.path),
          label: folder.name,
          onSelect: () => onOpen(folder.path),
        }))}
      />
    </FieldGroup>
  );
}

function Start(props: FolderPickerProps & { readonly onOpen: (path: VfsPathDto) => void }) {
  const { t } = useTranslation();
  const tabs = props.openTabs.filter(
    (path, index) => props.openTabs.findIndex((other) => sameLocation(other, path)) === index,
  );
  return (
    <>
      <FolderButtons
        label={t("picker.openTabs")}
        folders={tabs.map((path) => ({ path, name: formatPathText(path) }))}
        onOpen={props.onOpen}
      />
      <FolderButtons
        label={t("picker.roots")}
        folders={props.roots.map((root) => ({ path: root.path, name: root.label }))}
        onOpen={props.onOpen}
      />
      <FolderButtons
        label={t("picker.bookmarks")}
        folders={props.bookmarks.map((bookmark) => ({
          path: bookmark.path,
          name: bookmark.label ?? formatPathText(bookmark.path),
        }))}
        onOpen={props.onOpen}
      />
      {props.tabSets.map((set) => (
        <FolderButtons
          key={set.id}
          label={t("picker.tabSet", { name: set.name })}
          folders={[...set.panels[0], ...set.panels[1]].map((path) => ({ path, name: formatPathText(path) }))}
          onOpen={props.onOpen}
        />
      ))}
    </>
  );
}

function Browse({
  folder,
  onOpen,
}: {
  readonly folder: VfsPathDto;
  readonly onOpen: (path: VfsPathDto | null) => void;
}) {
  const { t } = useTranslation();
  const client = useCoreClient();
  const text = formatPathText(folder);
  const listing = useQuery({ queryKey: listingQueryKey(text), queryFn: () => fetchListing(client, text) });
  const subfolders = (listing.data ?? []).filter((entry) => entry.kind === "directory" && !entry.isHidden);
  const parent = parentOf(folder);
  return (
    <>
      <p className="m-0 font-mono wrap-anywhere" role="status" aria-label={t("picker.folder")}>
        {text}
      </p>
      <Button className="justify-self-start" onClick={() => onOpen(parent?.location ?? null)}>
        {t("picker.up")}
      </Button>
      {listing.isError ? (
        <FormError>{failureText(t, listing.error)}</FormError>
      ) : (
        <FieldGroup label={t("picker.subfolders")}>
          <ChoiceList
            busy={listing.isPending}
            choices={subfolders.map((entry) => ({
              key: JSON.stringify(entry.path),
              label: formatSegmentDisplay(entry.path.segments.at(-1) ?? entry.displayName),
              onSelect: () => onOpen(entry.path),
            }))}
          />
          {listing.isSuccess && subfolders.length === 0 ? (
            <p className="m-0">{t("picker.noSubfolders")}</p>
          ) : null}
        </FieldGroup>
      )}
    </>
  );
}
