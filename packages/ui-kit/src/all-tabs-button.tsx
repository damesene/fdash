import { useState } from "react";
import { IconButton } from "./icon-button.tsx";
import { Icon } from "./icons.tsx";
import { Menu, type MenuItem, useMenuPopup } from "./menu.tsx";

export interface AllTabsButtonProps {
  /** The button's name and the menu's ("All tabs"). */
  readonly label: string;
  readonly items: readonly MenuItem[];
  /** A tab was chosen (its id). */
  readonly onSelect: (tabId: string) => void;
}

/**
 * The "All tabs" button at the end of a tab strip whose tabs do not all fit (owner decision
 * 2026-12-22): a menu of every tab of the strip (a popup at the button, a sheet on touch).
 */
export function AllTabsButton(props: AllTabsButtonProps) {
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  const [open, setOpen] = useState(false);
  const popup = useMenuPopup();
  return (
    <>
      <IconButton
        ref={setAnchor}
        label={props.label}
        variant="ghost"
        aria-haspopup={popup}
        aria-expanded={open}
        onClick={() => setOpen(true)}
        className="shrink-0 self-center"
      >
        <Icon name="allTabs" />
      </IconButton>
      {open ? (
        <Menu
          label={props.label}
          items={props.items}
          onSelect={props.onSelect}
          onClose={() => setOpen(false)}
          {...(anchor === null ? {} : { anchor })}
        />
      ) : null}
    </>
  );
}
