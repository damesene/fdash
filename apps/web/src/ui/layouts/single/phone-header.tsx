import { Icon, IconButton } from "@fdash/ui-kit";
import { HeaderNotices } from "../header-notices.tsx";
import type { HeaderModel } from "../layout-props.ts";

/**
 * The phone header: the title and the header's commands as icon buttons (named by their labels)
 * share one row; the notice gets a row of its own only when it has text.
 */
export function PhoneHeader({ notice, connected, actions, run }: HeaderModel) {
  return (
    <header className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-border bg-header-bg px-2 py-1">
      <HeaderNotices notice={notice} connected={connected} className="order-1 flex-[1_1_8rem] basis-full" />
      <div className="ml-auto flex min-w-0 flex-1 items-center justify-end gap-(--fd-control-gap)">
        {actions.map((action) => (
          <IconButton
            key={action.commandId}
            label={action.label}
            variant="ghost"
            disabled={!action.enabled}
            aria-expanded={action.expanded}
            aria-controls={action.controls}
            aria-haspopup={action.hasPopup}
            onClick={() => run(action.commandId)}
          >
            <Icon name={action.icon} />
            {action.badge === undefined ? null : (
              <span className="absolute top-0 right-0 min-w-4 rounded-full bg-accent px-1 text-meta leading-4 text-accent-fg">
                {action.badge}
              </span>
            )}
          </IconButton>
        ))}
      </div>
    </header>
  );
}
