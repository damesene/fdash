import * as RovingFocus from "@radix-ui/react-roving-focus";
import { type ReactNode, useId } from "react";
import { Button } from "./button.tsx";
import { cn } from "./cn.ts";

export interface ViewTab {
  readonly id: string;
  readonly label: string;
  /** How many things the view has, shown after its name and read as its description. */
  readonly count?: number | undefined;
}

export interface ViewTabsProps {
  /** The accessible name of the row of tabs. */
  readonly label: string;
  readonly tabs: readonly ViewTab[];
  /** The id of the tab whose content is shown. */
  readonly shown: string;
  readonly onSelect: (id: string) => void;
  /** The content of the shown tab. */
  readonly children: ReactNode;
}

/**
 * Tabs inside a dialog that switch between views of one thing ("Installed" and "Available" plugins); the tabs of
 * folders and viewers are `TabStrip`. The arrow keys move the focus along the row, and only Enter, Space or a click
 * shows a tab, as showing one may load something.
 */
export function ViewTabs({ label, tabs, shown, onSelect, children }: ViewTabsProps) {
  const id = useId();
  return (
    <div className="grid min-w-0 gap-3">
      <RovingFocus.Root asChild orientation="horizontal" loop>
        <div role="tablist" aria-label={label} className="flex min-w-0 gap-1 border-b border-border">
          {tabs.map((tab) => {
            const selected = tab.id === shown;
            return (
              <RovingFocus.Item key={tab.id} asChild tabStopId={tab.id} active={selected}>
                <Button
                  variant="ghost"
                  role="tab"
                  id={`${id}-${tab.id}`}
                  aria-label={tab.label}
                  {...(tab.count === undefined ? {} : { "aria-description": String(tab.count) })}
                  aria-selected={selected}
                  {...(selected ? { "aria-controls": `${id}-panel` } : {})}
                  className={cn(
                    "rounded-none border-0 border-b-2",
                    selected ? "border-b-accent font-semibold" : "border-b-transparent text-muted-fg",
                  )}
                  onClick={() => onSelect(tab.id)}
                >
                  {tab.label}
                  {tab.count === undefined ? null : (
                    <span className="text-sm font-normal text-muted-fg">{tab.count}</span>
                  )}
                </Button>
              </RovingFocus.Item>
            );
          })}
        </div>
      </RovingFocus.Root>
      <div role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-${shown}`} className="min-w-0">
        {children}
      </div>
    </div>
  );
}
