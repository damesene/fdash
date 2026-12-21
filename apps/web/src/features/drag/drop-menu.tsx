import type { VfsPathDto } from "@fdash/contracts";
import { Menu, pointAnchor } from "@fdash/ui-kit";
import { type ActionItem, dropChoices } from "@fdash/web-core";
import { useTranslation } from "react-i18next";

/** A finger's drop waiting for "Copy here" or "Move here", at the point the finger left. */
export interface DropQuestion {
  readonly items: readonly ActionItem[];
  readonly targetDir: VfsPathDto;
  readonly canMove: boolean;
  readonly preferred: "copy" | "move";
  /** The tab whose selection was dragged (cleared once the job started), `null` for a row alone. */
  readonly selectionOf: string | null;
  readonly x: number;
  readonly y: number;
}

export interface DropMenuProps {
  readonly question: DropQuestion;
  readonly onChoose: (mode: "copy" | "move") => void;
  /** Tapping outside or Back: nothing is copied or moved. */
  readonly onClose: () => void;
}

/**
 * The menu after a finger's drop (owner decision 2026-12-21, "choose after the drop"): a popup at
 * the drop point with "Copy here" and "Move here" (`dropChoices`: Move only where the items may
 * move, the last choice preferred), not a bottom sheet.
 */
export function DropMenu({ question, onChoose, onClose }: DropMenuProps) {
  const { t } = useTranslation();
  const items = dropChoices(question).map((choice) => ({
    id: choice.mode,
    label: t(choice.mode === "copy" ? "drag.copyHere" : "drag.moveHere"),
    icon: choice.mode === "copy" ? ("copy" as const) : ("cut" as const),
    disabled: !choice.enabled,
    preferred: choice.preferred,
  }));
  return (
    <Menu
      title={t("drag.menuTitle", { count: question.items.length })}
      items={items}
      anchor={pointAnchor(question.x, question.y)}
      popupOnTouch
      onSelect={(id) => onChoose(id === "move" ? "move" : "copy")}
      onClose={onClose}
    />
  );
}
