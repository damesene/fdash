import type { RootDto, VfsPathDto } from "@fdash-app/contracts";
import { type Choice, ChoiceList, FieldGroup } from "@fdash-app/ui-kit";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

export interface PlacesViewProps {
  readonly roots: readonly RootDto[];
  /** Shows a root in the shown tab. */
  readonly onOpen: (path: VfsPathDto) => void;
  /** What feature modules add after the roots (`placesSection`: bookmarks, saved tab sets). */
  readonly sections: ReactNode;
}

/**
 * Where to go (brief 11.7 item 2): the roots and what modules add (bookmarks, saved tab sets).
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
          secondary: root.volumeName,
          onSelect: () => props.onOpen(root.path),
        }))}
      />
      {props.sections}
    </div>
  );
}

function Group({ label, choices }: { readonly label: string; readonly choices: readonly Choice[] }) {
  return (
    <FieldGroup label={label}>
      <ChoiceList choices={choices} />
    </FieldGroup>
  );
}
