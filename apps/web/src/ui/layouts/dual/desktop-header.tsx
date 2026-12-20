import { Button } from "@fdash/ui-kit";
import { HeaderNotices } from "../header-notices.tsx";
import type { HeaderModel } from "../layout-props.ts";

/** The desktop header: title, notices and the header's commands as text buttons on one row. */
export function DesktopHeader({ notice, connected, actions, run }: HeaderModel) {
  return (
    <header className="flex flex-wrap items-center gap-4 border-b border-border bg-header-bg px-3 py-1">
      <HeaderNotices notice={notice} connected={connected} className="flex-[1_1_8rem]" />
      <div className="ml-auto flex min-w-0 items-center gap-4">
        {actions.map((action) => (
          <Button
            key={action.commandId}
            className="min-w-0"
            disabled={!action.enabled}
            aria-expanded={action.expanded}
            aria-controls={action.controls}
            aria-haspopup={action.hasPopup}
            onClick={() => run(action.commandId)}
          >
            <span className="block min-w-0 truncate">{action.label}</span>
          </Button>
        ))}
      </div>
    </header>
  );
}
