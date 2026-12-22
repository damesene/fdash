import { AppIcon } from "./app-icon.tsx";
import { AttentionDot } from "./attention-dot.tsx";
import { Button } from "./button.tsx";
import { Icon } from "./icons.tsx";
import { useMenuPopup } from "./menu.tsx";

export interface AppMenuButtonProps {
  /** URL of the app icon (the favicon). */
  readonly iconSrc: string;
  /** The app's name: the button's accessible name (the icon's when the name is not shown). */
  readonly label: string;
  /** Shows the name after the icon (a desktop); otherwise the icon and chevron stand alone. */
  readonly showName?: boolean;
  /** Whether the menu it opens is open. */
  readonly expanded: boolean;
  /** Opens the app menu at the button. */
  readonly onOpen: (anchor: HTMLElement) => void;
  /** Something in the menu waits for the user (`MenuItem.attention`): a dot, this its description. */
  readonly attention?: string;
}

/**
 * The logo at the start of the header that opens the app menu (owner decision 2026-12-21): the app
 * icon, optionally the app's name, and a chevron that says a menu opens. It fills the width its
 * parent gives it. The popup it announces follows the input (`useMenuPopup`: a menu, or the sheet
 * of a coarse input).
 */
export function AppMenuButton({
  iconSrc,
  label,
  showName = false,
  expanded,
  onOpen,
  attention,
}: AppMenuButtonProps) {
  const popup = useMenuPopup();
  return (
    <Button
      variant="ghost"
      aria-haspopup={popup}
      aria-expanded={expanded}
      {...(attention === undefined ? {} : { "aria-description": attention })}
      onClick={(event) => onOpen(event.currentTarget)}
      className="w-full min-w-0 justify-start gap-1.5 px-1.5 font-semibold aria-expanded:bg-hover-bg"
    >
      {/* Named by its content, so the heading around it is named "fdash" too. */}
      {showName ? <AppIcon src={iconSrc} /> : <AppIcon src={iconSrc} label={label} />}
      {showName ? <span className="min-w-0 truncate text-base">{label}</span> : null}
      <Icon name="expand" className="size-inline-icon shrink-0 text-muted-fg" />
      {attention === undefined ? null : <AttentionDot />}
    </Button>
  );
}
