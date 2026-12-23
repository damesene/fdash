import { type RefObject, useCallback, useLayoutEffect, useRef } from "react";
import { Button } from "./button.tsx";
import { cn } from "./cn.ts";
import { Glyph, type IconSource } from "./glyph.tsx";
import { IconButton } from "./icon-button.tsx";
import { Icon } from "./icons.tsx";
import { useMenuPopup } from "./menu.tsx";
import { Toolbar, ToolbarItem } from "./toolbar.tsx";

export interface ActionBarButton {
  /** The button's id (what pressing it does), passed back to `onSelect`. */
  readonly id: string;
  /** The accessible name and tooltip (the command's title). */
  readonly label: string;
  readonly icon: IconSource;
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
  /** Accessible name of the count button, e.g. "3, 20.0 MiB selected: selection options". */
  readonly menuLabel: string;
  readonly onDone: () => void;
  /** Opens the selection menu, at the count button on fine input. */
  readonly onMenu: (anchor: HTMLElement) => void;
}

export interface ActionBarProps {
  readonly label: string;
  /** The buttons in order; the last one is More, which is always there. */
  readonly buttons: readonly ActionBarButton[];
  /** A button was pressed; `anchor` is the button (where a menu it opens drops down). */
  readonly onSelect: (id: string, anchor: HTMLElement) => void;
  /** Present in selection mode (brief 11.7 items 5 and 7). */
  readonly selection?: ActionBarSelection;
  /**
   * How many button slots the bar has, More included: measured from its width, the room Done and
   * the selected count take and the width of a button with its gap (`--fd-hit-area` on touch).
   * Reported after every render and resize (repeats included); the app shows that many and lists
   * the rest in More.
   */
  readonly onSlotsChange?: (slots: number) => void;
}

const px = (value: string) => Number.parseFloat(value) || 0;

/**
 * Button slots that fit: the bar's inner width less the selection part (Done, the count and the
 * gap of the spacer after them), by one button and its gap.
 */
function measureSlots(bar: HTMLElement, slotButton: HTMLElement, reserved: readonly (HTMLElement | null)[]) {
  const style = getComputedStyle(bar);
  const gap = px(style.columnGap);
  const inner = bar.clientWidth - px(style.paddingLeft) - px(style.paddingRight);
  const parts = reserved.filter((part) => part !== null);
  const spacer = parts.length === 0 ? 0 : gap;
  const taken = parts.reduce((sum, part) => sum + part.offsetWidth + gap, spacer);
  const slot = slotButton.offsetWidth + gap;
  if (slot <= 0) return undefined;
  return Math.max(1, Math.floor((inner - taken + gap) / slot));
}

/**
 * Measures the bar's slots after every render (the selection part may have changed) and whenever
 * the bar changes size, and reports them; the receiver ignores a repeated value.
 */
function useSlots(
  bar: RefObject<HTMLDivElement | null>,
  slotButton: RefObject<HTMLButtonElement | null>,
  reserved: readonly RefObject<HTMLElement | null>[],
  onSlotsChange: ((slots: number) => void) | undefined,
) {
  const latest = useRef({ reserved, onSlotsChange });
  useLayoutEffect(() => {
    latest.current = { reserved, onSlotsChange };
  });
  const measure = useCallback(() => {
    const element = bar.current;
    const button = slotButton.current;
    const report = latest.current.onSlotsChange;
    if (report === undefined || element === null || button === null) return;
    const parts = latest.current.reserved.map((part) => part.current);
    const slots = measureSlots(element, button, parts);
    if (slots !== undefined) report(slots);
  }, [bar, slotButton]);
  useLayoutEffect(measure);
  useLayoutEffect(() => {
    const element = bar.current;
    if (element === null || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [bar, measure]);
}

/**
 * The bottom bar of the single layout (brief 11.7 item 7): icon buttons named by their commands,
 * with tooltips; in selection mode it starts with Done and the selected count and size. Buttons are
 * at most 36 px tall in a 48 px bar, with 44 px hit areas. It reports how many buttons fit
 * (`onSlotsChange`), so the app moves the rest into More; should it still be narrower than its
 * buttons it scrolls sideways inside (the page never does).
 */
export function ActionBar({ label, buttons, onSelect, selection, onSlotsChange }: ActionBarProps) {
  const bar = useRef<HTMLDivElement>(null);
  const last = useRef<HTMLButtonElement>(null);
  const done = useRef<HTMLButtonElement>(null);
  const count = useRef<HTMLButtonElement>(null);
  useSlots(bar, last, [done, count], onSlotsChange);
  const popup = useMenuPopup();
  return (
    <Toolbar
      ref={bar}
      label={label}
      className={cn(
        "h-bar shrink-0 overflow-x-auto overflow-y-hidden border-t border-border bg-statusbar-bg px-2 [scrollbar-width:none]",
        selection === undefined && "justify-between",
      )}
    >
      {selection === undefined ? null : (
        <>
          <ToolbarItem>
            <IconButton ref={done} label={selection.doneLabel} variant="ghost" onClick={selection.onDone}>
              <Icon name="done" />
            </IconButton>
          </ToolbarItem>
          <ToolbarItem>
            <Button
              ref={count}
              variant="ghost"
              aria-label={selection.menuLabel}
              aria-haspopup={popup}
              onClick={(event) => selection.onMenu(event.currentTarget)}
              className="h-control gap-0.5 px-1 leading-none"
            >
              <span className="grid justify-items-start gap-0.5">
                <span className="font-semibold">{selection.count}</span>
                {/* Not drawn in the grid; keeps the two texts apart as words (its name starts with them). */}{" "}
                <span className="text-meta text-muted-fg">{selection.size}</span>
              </span>
              <Icon name="expand" className="size-4!" />
            </Button>
          </ToolbarItem>
          <span className="flex-1" />
        </>
      )}
      {buttons.map((button, index) => (
        <ToolbarItem key={button.id}>
          <IconButton
            {...(index === buttons.length - 1 ? { ref: last } : {})}
            label={button.label}
            variant="ghost"
            disabled={!button.enabled}
            aria-haspopup={button.menu === true ? popup : undefined}
            onClick={(event) => onSelect(button.id, event.currentTarget)}
          >
            <Glyph source={button.icon} />
          </IconButton>
        </ToolbarItem>
      ))}
    </Toolbar>
  );
}
