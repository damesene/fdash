import { ModalDialog } from "./modal-dialog.tsx";

export interface CommandMenuItem {
  readonly commandId: string;
  readonly label: string;
  readonly enabled: boolean;
}

export interface CommandMenuProps {
  readonly title: string;
  readonly items: readonly CommandMenuItem[];
  /** Runs a command; the menu closes first. */
  readonly onRun: (commandId: string) => void;
  readonly onClose: () => void;
}

/**
 * A menu of commands (the tab menu, the path bar menu, the action bar's "More" and "Sort and
 * view"): a modal sheet of buttons, closed by Escape or by choosing one. Commands run by id through
 * the registry like keys and buttons.
 */
export function CommandMenu({ title, items, onRun, onClose }: CommandMenuProps) {
  return (
    <ModalDialog title={title} onClose={onClose}>
      <ul className="fd-menu">
        {items.map((item) => (
          <li key={item.commandId}>
            <button
              type="button"
              disabled={!item.enabled}
              onClick={() => {
                onClose();
                onRun(item.commandId);
              }}
            >
              {item.label}
            </button>
          </li>
        ))}
      </ul>
    </ModalDialog>
  );
}
