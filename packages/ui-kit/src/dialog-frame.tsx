import * as RadixDialog from "@radix-ui/react-dialog";
import type { ReactNode } from "react";
import { cn } from "./cn.ts";
import { ACTIONS_ATTRIBUTE } from "./dialog-primary.ts";

/** What every modal view (`Dialog`, `Sheet`, `Modal`) offers besides its title and body. */
export interface DialogSlots {
  /**
   * The buttons of the dialog. The dialog draws them in a bar pinned to its bottom edge, below the
   * scrolling body, so they stay in view at any height (owner 2026-12-21). Never put them in the body.
   */
  readonly actions?: ReactNode;
  /**
   * Makes body and actions one form: a `type="submit"` action submits it. The dialog prevents the
   * page navigation; the owner only decides what submitting does. Enter anywhere in the view runs
   * the primary action, form or not (`dialog-primary.ts`).
   */
  readonly onSubmit?: () => void;
  /**
   * The view opened without the user asking for it, perhaps while they typed: the focus starts on the view
   * itself, not on a control, and Enter runs the primary action only on its button.
   */
  readonly unasked?: boolean;
  /** Marks the form busy (`aria-busy`) while an answer is on its way. */
  readonly busy?: boolean;
}

interface DialogFrameProps extends DialogSlots {
  readonly title: string;
  readonly titleClassName: string;
  /** The horizontal padding of every part (title, body, actions), so they line up. */
  readonly inset: string;
  readonly children: ReactNode;
}

/**
 * The inside of a modal view: the title at the top, the body scrolling between, the actions bar at
 * the bottom. The container (`Dialog`, `Sheet`) is a column limited to the viewport height (in
 * `dvh`, which the on-screen keyboard shrinks), so only the body ever scrolls.
 */
export function DialogFrame(props: DialogFrameProps) {
  const { actions, onSubmit, busy, inset } = props;
  const parts = (
    <>
      <div
        className={cn(
          "grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)] content-start gap-3 overflow-auto py-1",
          actions === undefined && "pb-[calc(var(--spacing)*4+var(--fd-safe-bottom))]",
          inset,
        )}
      >
        {props.children}
      </div>
      {actions === undefined ? null : (
        // A fieldset (role group) without a legend: the bar groups the buttons, the title names the dialog.
        <fieldset
          {...{ [ACTIONS_ATTRIBUTE]: "" }}
          className={cn(
            "m-0 flex min-w-0 shrink-0 flex-wrap justify-end gap-2 coarse:gap-(--fd-control-gap)",
            "border-0 border-t border-border pt-3 pb-[calc(var(--spacing)*3+var(--fd-safe-bottom))]",
            inset,
          )}
        >
          {actions}
        </fieldset>
      )}
    </>
  );
  return (
    <>
      <RadixDialog.Title className={cn("m-0 shrink-0 pb-2", inset, props.titleClassName)}>
        {props.title}
      </RadixDialog.Title>
      {onSubmit === undefined ? (
        parts
      ) : (
        <form
          className="flex min-h-0 flex-1 flex-col"
          aria-label={props.title}
          aria-busy={busy}
          onSubmit={(event) => {
            event.preventDefault();
            onSubmit();
          }}
        >
          {parts}
        </form>
      )}
    </>
  );
}
