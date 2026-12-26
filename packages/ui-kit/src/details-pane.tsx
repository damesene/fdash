import { type ReactNode, useEffect, useId, useRef } from "react";
import { cn } from "./cn.ts";
import { focusIsFree } from "./focus-return.ts";
import { IconButton } from "./icon-button.tsx";
import { Icon } from "./icons.tsx";

export interface DetailsPaneProps {
  /** The visible heading and accessible name. */
  readonly title: string;
  /** It lies over what it belongs to: it takes the focus, gives it back at its end, and has a way back. */
  readonly covers: { readonly backLabel: string; readonly onBack: () => void } | undefined;
  /** Small buttons at the end of the title. */
  readonly actions?: ReactNode;
  readonly children: ReactNode;
}

/** The details of what was chosen beside it, or over it where there is no room for both. */
export function DetailsPane({ title, covers, actions, children }: DetailsPaneProps) {
  const pane = useRef<HTMLElement>(null);
  const id = useId();
  const isCovering = covers !== undefined;
  useEffect(() => {
    const element = pane.current;
    if (!isCovering || element === null) return undefined;
    const before = element.ownerDocument.activeElement;
    element.focus({ preventScroll: true });
    return () => {
      if (focusIsFree(element) && before instanceof HTMLElement && before.isConnected)
        before.focus({ preventScroll: true });
    };
  }, [isCovering]);
  return (
    <section
      ref={pane}
      aria-labelledby={id}
      tabIndex={-1}
      onKeyDown={(event) => {
        if (covers === undefined || event.key !== "Escape" || event.defaultPrevented) return;
        event.preventDefault();
        event.stopPropagation();
        covers.onBack();
      }}
      className={cn(
        "flex min-h-0 min-w-0 flex-col bg-list-bg outline-none",
        isCovering ? "absolute inset-0 z-20" : "h-full",
      )}
    >
      <div className="flex min-h-control min-w-0 shrink-0 items-center gap-1 border-b border-border px-2 py-0.5">
        {covers === undefined ? null : (
          <IconButton label={covers.backLabel} variant="ghost" onClick={covers.onBack}>
            <Icon name="back" />
          </IconButton>
        )}
        <h3 id={id} className="m-0 min-w-0 flex-1 truncate px-1 text-base font-semibold">
          {title}
        </h3>
        {actions}
      </div>
      {children}
    </section>
  );
}
