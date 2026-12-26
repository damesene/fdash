import type { ScreenElement, ScreenElementOf } from "@fdash-app/contracts";
import { Button, cn, FoldSection, Modal, OverflowBar, type OverflowBarItem } from "@fdash-app/ui-kit";
import {
  type Block,
  BlockKeys,
  blocksOf,
  drawnName,
  elementOf,
  fitting,
  footerParts,
  standBeside,
} from "@fdash-app/web-core";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { type Drawn, useDrawing } from "./drawing.ts";
import { PluginName, ScreenButton, ScreenButtons, ScreenLink } from "./screen-buttons.tsx";
import { ScreenCheckbox, ScreenFilter, ScreenSelect, ScreenTextField } from "./screen-fields.tsx";
import { ScreenSplit } from "./screen-split.tsx";
import { ScreenTable } from "./screen-table.tsx";
import {
  ScreenBanner,
  ScreenCards,
  ScreenFacts,
  ScreenImage,
  ScreenProgress,
  ScreenSnippets,
  ScreenText,
} from "./screen-texts.tsx";
import { ScrolledParts } from "./scrolled-parts.tsx";

/** Draws one element by its type; one that this fdash does not know is left out. */
function Part({ element, fills = false }: { readonly element: ScreenElement; readonly fills?: boolean }) {
  switch (element.type) {
    case "section":
      return <ScreenSection element={element} />;
    case "split":
      return <ScreenSplit element={element} column={(ids) => <Column ids={ids} isTop />} />;
    case "toolbar":
      return <ScreenToolbar element={element} />;
    case "text":
      return <ScreenText element={element} />;
    case "banner":
      return <ScreenBanner element={element} />;
    case "progress":
      return <ScreenProgress element={element} />;
    case "button":
      return <ScreenButton element={element} />;
    case "link":
      return <ScreenLink element={element} />;
    case "textField":
      return <ScreenTextField element={element} />;
    case "checkbox":
      return <ScreenCheckbox element={element} />;
    case "select":
      return <ScreenSelect element={element} />;
    case "filter":
      return <ScreenFilter element={element} />;
    case "table":
      return <ScreenTable element={element} fills={fills} />;
    case "cards":
      return <ScreenCards element={element} />;
    case "facts":
      return <ScreenFacts element={element} />;
    case "image":
      return <ScreenImage element={element} />;
    case "snippets":
      return <ScreenSnippets element={element} />;
    // Their places are of their own: the whole screen, its end, in front of it.
    case "screen":
    case "footer":
    case "dialog":
      return null;
  }
}

function PartOf({ id, fills = false }: { readonly id: string; readonly fills?: boolean }) {
  const element = useDrawing().view.screen.elements.get(id);
  return element === undefined ? null : <Part element={element} fills={fills} />;
}

/** The parts that follow each other, arranged by web-core. */
export function Blocks({ blocks }: { readonly blocks: readonly Block[] }): ReactNode {
  const [names] = useState(() => new BlockKeys());
  const { screen } = useDrawing().view;
  const nameOf = (id: string) => drawnName(screen, id);
  const keys = names.keysOf(blocks, nameOf);
  return blocks.map((block, at) => {
    if (block.kind === "one") {
      return (
        <div
          key={keys[at]}
          className={cn(
            "min-w-0",
            block.fills
              ? "-mx-3 flex min-h-(--fd-fill-min-height) flex-1 flex-col first:-mt-3 last:-mb-3"
              : "shrink-0",
          )}
        >
          <PartOf id={block.id} fills={block.fills} />
        </div>
      );
    }
    return (
      <div
        key={keys[at]}
        className={
          block.kind === "buttons"
            ? "flex min-w-0 shrink-0 flex-wrap items-start gap-2"
            : "grid min-w-0 shrink-0 grid-cols-[repeat(auto-fit,minmax(min(100%,var(--fd-field-min-width)),1fr))] gap-3"
        }
      >
        {block.ids.map((id) => (
          <PartOf key={nameOf(id)} id={id} />
        ))}
      </div>
    );
  });
}

/** Parts below each other that scroll together; a table or a split among them takes the height that is left. */
function Column({ ids, isTop }: { readonly ids: readonly string[]; readonly isTop: boolean }) {
  const { tabId, view } = useDrawing();
  const blocks = blocksOf(view.screen, ids, isTop);
  return (
    <ScrolledParts tabId={tabId} name={`/${ids[0] ?? ""}`} blocks={blocks}>
      <Blocks blocks={blocks} />
    </ScrolledParts>
  );
}

function ScreenSection({ element }: Drawn<ScreenElementOf<"section">>) {
  const { view, session, width } = useDrawing();
  const { id, collapsed, actions = [] } = element;
  const begins = collapsed === "yes" || (collapsed === "auto" && !standBeside(width));
  return (
    <FoldSection
      title={element.title}
      folded={collapsed === undefined ? undefined : (view.folded.get(id) ?? begins)}
      onFold={(isFolded) => session()?.fold(id, isFolded)}
      {...(actions.length === 0 ? {} : { actions: <ScreenButtons ids={actions} /> })}
    >
      <div className="grid min-w-0 gap-3">
        <Blocks blocks={blocksOf(view.screen, element.children, false)} />
      </div>
    </FoldSection>
  );
}

function ScreenToolbar({ element }: Drawn<ScreenElementOf<"toolbar">>) {
  const { t } = useTranslation();
  const { view, primary, press } = useDrawing();
  const items = element.children.flatMap((id): readonly OverflowBarItem[] => {
    const child = view.screen.elements.get(id);
    if (child === undefined) return [];
    const item = { id, content: <Part element={child} />, grows: child.type === "textField" };
    if (child.type !== "button" || id === primary) return [item];
    const { label, name, disabled, busy } = child;
    const menu = { label: name ?? label, disabled: disabled === true || busy === true };
    return [{ ...item, menu, rare: child.rare === true }];
  });
  return (
    <OverflowBar
      label={t("screens.tools")}
      menuLabel={t("screens.more")}
      items={items}
      fits={fitting}
      onMenuSelect={(id) => {
        const button = elementOf(view.screen, id, "button");
        if (button !== undefined) press({ id, button });
      }}
    />
  );
}

/** The bar at the end of the screen: texts below each other at its start, buttons at its end. */
export function ScreenFooter({ element }: Drawn<ScreenElementOf<"footer">>) {
  const { view, width } = useDrawing();
  const { texts, buttons, isNarrow } = footerParts(view.screen, element.id, width);
  return (
    <footer className="flex min-w-0 shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-t border-border bg-surface px-3 py-2">
      {texts.length === 0 ? null : (
        <div className="grid min-w-0 grow-9999 basis-(--fd-field-min-width) gap-1">
          <Blocks blocks={blocksOf(view.screen, texts, false)} />
        </div>
      )}
      {buttons.length === 0 ? null : (
        <div
          className={cn(
            "ml-auto flex max-w-full flex-wrap justify-end gap-2",
            // Those that get a line of their own fill it.
            isNarrow && "grow *:grow *:*:justify-self-stretch",
          )}
        >
          <ScreenButtons ids={buttons} />
        </div>
      )}
    </footer>
  );
}

/** A dialog of the screen; the buttons at its end are its actions. */
export function ScreenDialog({ element }: Drawn<ScreenElementOf<"dialog">>) {
  const { t } = useTranslation();
  const { view, session } = useDrawing();
  const [isUnasked] = useState(view.unasked.has(element.id));
  const blocks = blocksOf(view.screen, element.children, false);
  const last = blocks.at(-1);
  const actions = last?.kind === "buttons" ? last.ids : [];
  const close = () => session()?.act({ type: "dismiss", id: element.id });
  return (
    <Modal
      title={element.title}
      onClose={close}
      unasked={isUnasked}
      actions={
        actions.length === 0 ? (
          <Button onClick={close}>{t("screens.close")}</Button>
        ) : (
          actions.map((id) => <PartOf key={id} id={id} />)
        )
      }
    >
      <Blocks blocks={actions.length === 0 ? blocks : blocks.slice(0, -1)} />
      <PluginName />
    </Modal>
  );
}
