import {
  AddList,
  Glyph,
  Icon,
  IconButton,
  type IconSource,
  type SettingRowProps,
  SettingSection,
  SortableList,
} from "@fdash-app/ui-kit";
import {
  ACTION_BAR_MODES,
  type ActionBarMode,
  type ActionBarOrder,
  actionBarCandidates,
  addToActionBar,
  isPluginCommandId,
  moreStartsAt,
  presentActionBarList,
  removeFromActionBar,
  reorderPresentActionBar,
  sameActionBarOrder,
  shownOnBar,
} from "@fdash-app/web-core";
import { useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { PageReset } from "./page-reset.tsx";

/** A change of the lists, made on whatever they are when it is stored. */
export type ActionBarMove = (order: ActionBarOrder) => ActionBarOrder;

export interface ActionBarPageProps {
  /** The lists of the values shown. */
  readonly order: ActionBarOrder;
  /** Whether they are the user's own; then `onReset` puts them back. */
  readonly changed: boolean;
  readonly onReset: () => void;
  /** What the phone's own order and the other one are told by. */
  readonly difference?: Pick<SettingRowProps, "mark" | "note">;
  /** The bar's button slots per mode on this device (measured, or estimated from the width). */
  readonly slots: Readonly<Record<ActionBarMode, number>>;
  /** Whether a clipboard draft exists (Paste shows on the bar only then). */
  readonly hasDraft: boolean;
  /** The title of a command. */
  readonly titleOf: (commandId: string) => string;
  /** The icon of a command. */
  readonly iconOf: (commandId: string) => IconSource;
  /**
   * Plugin commands the user may add to the lists (web-core `pluginBarCommandIds`, enabled plugins
   * only). A plugin command in a list that is not registered now (its plugin is disabled or
   * uninstalled) is not shown but keeps its place.
   */
  readonly pluginCommandIds: readonly string[];
  /** Whether a command is registered now (a plugin command: its plugin is enabled). */
  readonly registered: (commandId: string) => boolean;
  /** Stores the lists with the move made; `onEnd` hears whether that worked. */
  readonly onSave: (move: ActionBarMove, onEnd: (stored: boolean) => void) => void;
  /** What the button that puts the lists back says. */
  readonly resetText: string;
}

/**
 * The "Action bar" settings page (owner decision 2026-12-20): the two lists of the phone's action
 * bar, reordered by the handle before each item (ui-kit `SortableList`, owner decision 2026-12-22:
 * dragged with a mouse or a finger, or moved with the keyboard, like the bookmarks); a line marks
 * which items this screen shows as icons and which go to More. Plugin commands can be added under each list and removed
 * again (owner 2026-12-21). Every change is saved at once. The model is web-core's (`action-bar-order.ts`, `action-bar-plugins.ts`).
 */
export function ActionBarPage({
  order: saved,
  changed,
  onReset,
  difference,
  slots,
  hasDraft,
  titleOf,
  iconOf,
  pluginCommandIds,
  registered,
  onSave,
  resetText,
}: ActionBarPageProps) {
  const { t } = useTranslation();
  // A move shows before the settings bring it back, so a dropped item stays where it was dropped. Making it once more
  // on lists that have it changes nothing. One that could not be stored shows no longer.
  const [moves, setMoves] = useState<readonly ActionBarMove[]>([]);
  const order = useMemo(() => moves.reduce((now, move) => move(now), saved), [moves, saved]);
  const last = useRef(0);
  const change = (move: ActionBarMove) => {
    if (sameActionBarOrder(move(order), order)) return;
    // With those still on their way, so that none is lost when one of them fails.
    const all = [...moves, move];
    last.current += 1;
    const own = last.current;
    setMoves(all);
    onSave(
      (now) => all.reduce((next, one) => one(next), now),
      (stored) => {
        if (stored || own === last.current) setMoves((now) => now.filter((one) => !all.includes(one)));
      },
    );
  };
  const item = (id: string) => ({ id, label: titleOf(id), icon: iconOf(id) });
  const list = (mode: ActionBarMode) => {
    const shown = presentActionBarList(order[mode], registered);
    return (
      <SettingSection key={mode} title={t(`actionBarSettings.${mode}`)}>
        <SortableList
          label={t(`actionBarSettings.${mode}`)}
          items={shown.map((id) => {
            const { label, icon } = item(id);
            return {
              id,
              label,
              content: (
                <>
                  <Glyph source={icon} className="size-(--fd-icon-size) shrink-0" />
                  <span className="min-w-0 flex-1 truncate">{label}</span>
                  {isPluginCommandId(id) ? (
                    <IconButton
                      label={t("actionBarSettings.remove", { item: label })}
                      variant="ghost"
                      onClick={() => change((now) => removeFromActionBar(now, mode, id))}
                    >
                      <Icon name="remove" />
                    </IconButton>
                  ) : null}
                </>
              ),
            };
          })}
          onMove={(id, to) =>
            change((now) => {
              const from = presentActionBarList(now[mode], registered).indexOf(id);
              return from < 0 ? now : reorderPresentActionBar(now, mode, registered, from, to);
            })
          }
          strings={{
            handle: (label) => t("actionBarSettings.sort.handle", { item: label }),
            instructions: t("actionBarSettings.sort.instructions"),
            pickedUp: (label, position, count) =>
              t("actionBarSettings.sort.pickedUp", { item: label, position, count }),
            movedTo: (label, position, count) =>
              t("actionBarSettings.sort.movedTo", { item: label, position, count }),
            dropped: (label, position, count) =>
              t("actionBarSettings.sort.dropped", { item: label, position, count }),
            cancelled: (label, position, count) =>
              t("actionBarSettings.sort.cancelled", { item: label, position, count }),
            move: {
              label: (label) => t("actionBarSettings.sort.handle", { item: label }),
              up: t("sortMenu.up"),
              down: t("sortMenu.down"),
              top: t("sortMenu.top"),
              bottom: t("sortMenu.bottom"),
            },
          }}
          divider={{
            index: moreStartsAt(shown, slots[mode], (id) => !shownOnBar(id, hasDraft)),
            above: t("actionBarSettings.icons"),
            below: t("actionBarSettings.more"),
          }}
        />
        <AddList
          label={t("actionBarSettings.pluginCommands")}
          items={actionBarCandidates(order, mode, pluginCommandIds).map(item)}
          addLabel={(label) => t("actionBarSettings.add", { item: label })}
          onAdd={(id) => change((now) => addToActionBar(now, mode, id))}
        />
      </SettingSection>
    );
  };
  return (
    <>
      <PageReset
        help={t("actionBarSettings.help")}
        {...difference}
        reset={{
          text: resetText,
          disabled: !changed && moves.length === 0,
          onReset: () => {
            last.current += 1;
            setMoves([]);
            onReset();
          },
        }}
      />
      {ACTION_BAR_MODES.map(list)}
    </>
  );
}
