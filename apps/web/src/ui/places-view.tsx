import type { RootDto, TabSetDto, VfsPathDto } from "@fdash/contracts";
import { type Choice, ChoiceList, FieldGroup } from "@fdash/ui-kit";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

export interface PlacesViewProps {
  readonly roots: readonly RootDto[];
  readonly tabSets: readonly TabSetDto[];
  /** Shows a root in the shown tab. */
  readonly onOpen: (path: VfsPathDto) => void;
  /** Opens a saved tab set in place of the open tabs. */
  readonly onOpenTabSet: (tabSetId: string) => void;
  /** What feature modules add after the roots (`placesSection`, e.g. the bookmarks). */
  readonly sections: ReactNode;
}

/**
 * Where to go (brief 11.7 item 2): the roots, what modules add (bookmarks) and the saved tab sets.
 * The single layout shows it as the phantom page before the first tab; the dual layout in a dialog.
 */
export function PlacesView(props: PlacesViewProps) {
  const { t } = useTranslation();
  return (
    <div className="grid content-start gap-2 overflow-auto px-3 py-2">
      <Group
        label={t("places.roots")}
        choices={props.roots.map((root) => ({
          id: root.path.rootId,
          label: root.label,
          onSelect: () => props.onOpen(root.path),
        }))}
      />
      {props.sections}
      <Group
        label={t("places.tabSets")}
        empty={t("places.noTabSets")}
        choices={props.tabSets.map((set) => ({
          id: set.id,
          label: set.name,
          onSelect: () => props.onOpenTabSet(set.id),
        }))}
      />
    </div>
  );
}

function Group({
  label,
  empty,
  choices,
}: {
  readonly label: string;
  readonly empty?: string;
  readonly choices: readonly Choice[];
}) {
  return (
    <FieldGroup label={label}>
      {choices.length === 0 && empty !== undefined ? (
        <p className="m-0">{empty}</p>
      ) : (
        <ChoiceList choices={choices} />
      )}
    </FieldGroup>
  );
}
