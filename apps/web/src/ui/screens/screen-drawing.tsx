import type { ScreenClient, ScreenOption, ScreenView } from "@fdash-app/web-core";
import {
  arranged,
  buttonOfShortcut,
  elementOf,
  isCovered,
  numberedCards,
  shortcutOf,
} from "@fdash-app/web-core";
import { type KeyboardEvent, useCallback, useState } from "react";
import { useScreenPictures } from "../../features/screens/use-screen-pictures.ts";
import { type Drawing, DrawingProvider, type Press } from "./drawing.ts";
import { ConfirmPress } from "./screen-buttons.tsx";
import { ScreenNotices } from "./screen-notices.tsx";
import { Blocks, ScreenDialog, ScreenFooter } from "./screen-parts.tsx";
import { ScrolledParts } from "./scrolled-parts.tsx";
import { SnippetFields } from "./snippet-fields.ts";

const isTyping = (target: EventTarget) =>
  target instanceof Element && target.closest("input, textarea, select") !== null;

/** Draws a described screen (ADR-0050): what stands where and what a key does comes from web-core, the controls from ui-kit. */
export function ScreenDrawing(props: {
  readonly tabId: string;
  readonly screen: ScreenOption;
  readonly client: ScreenClient;
  readonly view: ScreenView;
  /** The width of the tab in rem. */
  readonly width: number;
}) {
  const { tabId, screen, client, view, width } = props;
  const picture = useScreenPictures(screen);
  const [snippets] = useState(() => new SnippetFields());
  const [asked, setAsked] = useState<Press | null>(null);
  const session = useCallback(() => client.session, [client]);
  const { blocks, footer, dialog, primary } = arranged(view.screen);
  const numbered = numberedCards(view.screen);
  const say = ({ id, row, action }: Press) =>
    session()?.act({
      type: "press",
      id,
      ...(row === undefined ? {} : { row }),
      ...(action === undefined ? {} : { action }),
    });
  const drawing: Drawing = {
    tabId,
    screenKey: `${screen.pluginId}/${screen.id}`,
    plugin: screen.pluginName,
    view,
    session,
    typing: () => client.typing,
    primary,
    numbered,
    width,
    picture,
    snippets,
    press: (press) => (press.button.confirm === undefined ? say(press) : setAsked(press)),
  };
  const bar = isCovered(view.screen, width) ? undefined : elementOf(view.screen, footer ?? "", "footer");
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.altKey || event.repeat) return;
    const keys = { key: event.key, ctrl: event.ctrlKey || event.metaKey, shift: event.shiftKey };
    const shortcut = shortcutOf(keys, isTyping(event.target));
    const button = elementOf(view.screen, buttonOfShortcut(view.screen, shortcut) ?? "", "button");
    if (button !== undefined) {
      event.preventDefault();
      event.stopPropagation();
      drawing.press({ id: button.id, button });
      return;
    }
    if (keys.ctrl || isTyping(event.target)) return;
    const card = elementOf(view.screen, numbered ?? "", "cards")?.items[Number(event.key) - 1];
    if (numbered === undefined || !/^[1-9]$/.test(event.key) || card === undefined) return;
    event.preventDefault();
    event.stopPropagation();
    session()?.act({ type: "open", id: numbered, row: card.key });
  };
  const front = elementOf(view.screen, dialog ?? "", "dialog");
  return (
    <DrawingProvider value={drawing}>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: it only hears what the parts inside leave over. */}
      <div className="contents" onKeyDown={onKeyDown}>
        <ScrolledParts tabId={tabId} name="/main" blocks={blocks}>
          <ScreenNotices />
          <Blocks blocks={blocks} />
        </ScrolledParts>
        {bar === undefined ? null : <ScreenFooter element={bar} />}
        {front === undefined ? null : <ScreenDialog key={front.id} element={front} />}
        {asked === null ? null : (
          <ConfirmPress
            press={asked}
            onClose={() => setAsked(null)}
            onConfirm={() => {
              setAsked(null);
              say(asked);
            }}
          />
        )}
      </div>
    </DrawingProvider>
  );
}
