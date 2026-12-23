import * as RadixDialog from "@radix-ui/react-dialog";
import { usePortalContainer } from "./ui-root.tsx";

export interface BusyOverlayProps {
  /** What is happening ("Restarting…"): the overlay's accessible name and its visible text. */
  readonly label: string;
}

/**
 * A short full-screen overlay over the whole app while it cannot be used (brief 11.11: a restart).
 * It takes no input and has no controls: it goes when its owner unmounts it. A modal dialog
 * (m6-accessibility L1): it takes the focus and keeps it, the rest of the app is hidden from
 * assistive technology and takes no pointer, and Escape or a click outside does nothing.
 */
export function BusyOverlay({ label }: BusyOverlayProps) {
  const container = usePortalContainer();
  return (
    <RadixDialog.Root open>
      <RadixDialog.Portal container={container}>
        <RadixDialog.Overlay className="fixed inset-0 z-50 bg-backdrop" />
        <RadixDialog.Content
          role="alertdialog"
          aria-describedby={undefined}
          aria-busy="true"
          tabIndex={-1}
          onEscapeKeyDown={(event) => event.preventDefault()}
          onPointerDownOutside={(event) => event.preventDefault()}
          onInteractOutside={(event) => event.preventDefault()}
          className="fixed inset-0 z-50 flex items-center justify-center text-lg font-semibold text-fg outline-none"
        >
          <RadixDialog.Title className="m-0 rounded-lg border border-border bg-surface px-5 py-4 text-lg">
            {label}
          </RadixDialog.Title>
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}
