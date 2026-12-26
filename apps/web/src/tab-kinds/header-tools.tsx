import { Icon, IconButton } from "@fdash-app/ui-kit";
import { commandTitle } from "@fdash-app/web-core";
import { useTranslation } from "react-i18next";
import { useViewersView } from "../features/viewers/viewers-context.ts";

/** The buttons in the header of a tab: commands by their ids; those that cannot run are left out. */
export function HeaderTools({
  tabId,
  commandIds,
}: {
  readonly tabId: string;
  readonly commandIds: readonly string[];
}) {
  const { t } = useTranslation();
  const { run, commandOn } = useViewersView();
  return commandIds.map((id) => {
    const command = commandOn(tabId, id);
    if (command?.icon === undefined) return null;
    return (
      <IconButton
        key={id}
        label={commandTitle(t, command, id)}
        variant="ghost"
        onClick={() => run(tabId, id)}
      >
        <Icon name={command.icon} />
      </IconButton>
    );
  });
}
