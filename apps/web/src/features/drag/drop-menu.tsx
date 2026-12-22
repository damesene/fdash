import type { VfsPathDto } from "@fdash-app/contracts";
import { Menu, pointAnchor } from "@fdash-app/ui-kit";
import { type ActionItem, dropChoices } from "@fdash-app/web-core";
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

/** How each choice of `dropChoices` is shown. */
const CHOICE = {
  copy: { label: "drag.copyHere", icon: "copy" },
  move: { label: "drag.moveHere", icon: "cut" },
  cancel: { label: "drag.cancel", icon: "dismiss" },
} as const;

/**
 * The menu after a finger's drop (owner decision 2026-12-21, "choose after the drop"): a popup at
 * the drop point with "Copy here", "Move here" and "Cancel" (`dropChoices`: Move only where the
 * items may move, the last choice preferred), not a bottom sheet.
 */
export function DropMenu({ question, onChoose, onClose }: DropMenuProps) {
  const { t } = useTranslation();
  const items = dropChoices(question).map((choice) => ({
    id: choice.mode,
    label: t(CHOICE[choice.mode].label),
    icon: CHOICE[choice.mode].icon,
    disabled: !choice.enabled,
    preferred: choice.preferred,
  }));
  return (
    <Menu
      label={t("drag.menuTitle", { count: question.items.length })}
      items={items}
      anchor={pointAnchor(question.x, question.y)}
      popupOnTouch
      onSelect={(id) => (id === "cancel" ? onClose() : onChoose(id === "move" ? "move" : "copy"))}
      onClose={onClose}
    />
  );
}
