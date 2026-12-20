import { Button } from "./button.tsx";
import { cn } from "./cn.ts";
import { IconButton } from "./icon-button.tsx";
import { Icon, type IconName } from "./icons.tsx";
import { Toolbar, ToolbarItem } from "./toolbar.tsx";

export interface ActionBarButton {
  /** What pressing it does (a command id or a menu); passed back to `onSelect`. */
  readonly key: string;
  /** The accessible name and tooltip (the command's title). */
  readonly label: string;
  readonly icon: IconName;
  readonly enabled: boolean;
  /** The button opens a menu (`aria-haspopup`). */
  readonly menu?: boolean;
}

/** The selection part of the bar: Done, then how much is selected, which opens the selection menu. */
export interface ActionBarSelection {
  readonly doneLabel: string;
  /** Items selected, formatted ("3"). */
  readonly count: string;
  /** Total size of the selected files, formatted ("20.0 MiB"). */
  readonly size: string;
  /** Accessible name of the count button, e.g. "3 selected, 20.0 MiB: selection options". */
  readonly menuLabel: string;
  readonly onDone: () => void;
  /** Opens the selection menu, at the count button on fine input. */
  readonly onMenu: (anchor: HTMLElement) => void;
}

export interface ActionBarProps {
  readonly label: string;
  readonly buttons: readonly ActionBarButton[];
  /** A button was pressed; `anchor` is the button (where a menu it opens drops down). */
  readonly onSelect: (key: string, anchor: HTMLElement) => void;
  /** Present in selection mode (brief 11.7 items 5 and 7). */
  readonly selection?: ActionBarSelection;
}

/**
 * The bottom bar of the single layout (brief 11.7 item 7): icon buttons named by their commands,
 * with tooltips; in selection mode it starts with Done and the selected count and size. Buttons are
 * at most 36 px tall in a 48 px bar, with 44 px hit areas; when the bar is narrower than its
 * buttons it scrolls sideways inside (the page never does).
 */
export function ActionBar({ label, buttons, onSelect, selection }: ActionBarProps) {
  return (
    <Toolbar
      label={label}
      className={cn(
        "h-bar shrink-0 overflow-x-auto overflow-y-hidden border-t border-border bg-statusbar-bg px-2 [scrollbar-width:none]",
        selection === undefined && "justify-between",
      )}
    >
      {selection === undefined ? null : (
        <>
          <ToolbarItem>
            <IconButton label={selection.doneLabel} variant="ghost" onClick={selection.onDone}>
              <Icon name="done" />
            </IconButton>
          </ToolbarItem>
          <ToolbarItem>
            <Button
              variant="ghost"
              aria-label={selection.menuLabel}
              aria-haspopup="dialog"
              onClick={(event) => selection.onMenu(event.currentTarget)}
              className="h-control gap-0.5 px-1 leading-none"
            >
              <span className="grid justify-items-start gap-0.5">
                <span className="font-semibold">{selection.count}</span>
                <span className="text-meta text-muted-fg">{selection.size}</span>
              </span>
              <Icon name="expand" className="size-4!" />
            </Button>
          </ToolbarItem>
          <span className="flex-1" />
        </>
      )}
      {buttons.map((button) => (
        <ToolbarItem key={button.key}>
          <IconButton
            label={button.label}
            variant="ghost"
            disabled={!button.enabled}
            aria-haspopup={button.menu === true ? "dialog" : undefined}
            onClick={(event) => onSelect(button.key, event.currentTarget)}
          >
            <Icon name={button.icon} />
          </IconButton>
        </ToolbarItem>
      ))}
    </Toolbar>
  );
}
