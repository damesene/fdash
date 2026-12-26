import type { ScreenElementOf } from "@fdash-app/contracts";
import {
  Button,
  CardList,
  cn,
  FactList,
  FieldGroup,
  Notice,
  Picture,
  ProgressBar,
  ToneIcon,
  toneText,
} from "@fdash-app/ui-kit";
import { elementOf } from "@fdash-app/web-core";
import { useTranslation } from "react-i18next";
import { type Drawn, useDrawing } from "./drawing.ts";
import { ScreenButton } from "./screen-buttons.tsx";
import { insertAtCaret } from "./snippet-fields.ts";

export function ScreenText({ element }: Drawn<ScreenElementOf<"text">>) {
  const { text, tone, style } = element;
  return (
    <p
      {...(style === "status" ? { role: "status" } : {})}
      className={cn(
        "m-0 flex max-w-(--fd-prose-width) min-w-0 items-baseline gap-1.5",
        style === "quiet" && "text-muted-fg",
        style === "strong" && "font-semibold",
        toneText(tone),
      )}
    >
      <ToneIcon tone={tone} />
      <span className="min-w-0 whitespace-pre-line wrap-anywhere">{text}</span>
    </p>
  );
}

export function ScreenBanner({ element }: Drawn<ScreenElementOf<"banner">>) {
  const { view } = useDrawing();
  const buttons = (element.children ?? []).flatMap((id) => elementOf(view.screen, id, "button") ?? []);
  return (
    <Notice
      tone={element.tone}
      text={element.text}
      {...(buttons.length === 0
        ? {}
        : { actions: buttons.map((button) => <ScreenButton key={button.id} element={button} />) })}
    />
  );
}

export function ScreenProgress({ element }: Drawn<ScreenElementOf<"progress">>) {
  const { t, i18n } = useTranslation();
  const { session } = useDrawing();
  const { id, label, done, total } = element;
  const isKnown = done !== undefined && total !== undefined && total > 0;
  const format = (count: number) => count.toLocaleString(i18n.language);
  return (
    <div className="flex min-w-0 items-center gap-3">
      <div className="grid min-w-0 flex-1 gap-1">
        <span className="flex min-w-0 justify-between gap-3">
          <span className="min-w-0 truncate">{label}</span>
          {done === undefined ? null : (
            <span className="shrink-0 text-muted-fg tabular-nums">
              {isKnown
                ? t("screens.progress", { done: format(done), total: format(total) })
                : done > 0
                  ? format(done)
                  : null}
            </span>
          )}
        </span>
        <ProgressBar label={label} {...(isKnown ? { fraction: done / total } : {})} />
      </div>
      {element.cancellable === true ? (
        <Button onClick={() => session()?.act({ type: "press", id })}>{t("screens.cancel")}</Button>
      ) : null}
    </div>
  );
}

export function ScreenFacts({ element }: Drawn<ScreenElementOf<"facts">>) {
  const { t } = useTranslation();
  return (
    <FactList
      was={(text) => t("screens.was", { text })}
      items={element.items.map(({ name, value, info, was }, at) => ({
        id: `${at}`,
        label: name,
        value,
        ...(info === undefined ? {} : { info }),
        ...(was === undefined ? {} : { was }),
      }))}
    />
  );
}

export function ScreenImage({ element }: Drawn<ScreenElementOf<"image">>) {
  const { picture } = useDrawing();
  return (
    <Picture
      source={picture(element.picture)}
      label={element.alt}
      size={element.size ?? "small"}
      {...(element.shape === undefined ? {} : { shape: element.shape })}
    />
  );
}

export function ScreenCards({ element }: Drawn<ScreenElementOf<"cards">>) {
  const { session, picture, numbered } = useDrawing();
  return (
    <CardList
      label={element.label}
      disabled={element.disabled === true}
      numbered={numbered === element.id}
      {...(element.pictures === undefined ? {} : { pictures: element.pictures })}
      items={element.items.map((item) => ({
        id: item.key,
        title: item.title,
        selected: item.selected === true,
        ...(item.subtitle === undefined ? {} : { subtitle: item.subtitle }),
        ...(item.text === undefined ? {} : { text: item.text }),
        ...(item.facts === undefined ? {} : { facts: item.facts }),
        ...(item.badge === undefined ? {} : { badge: item.badge }),
        ...(item.picture === undefined ? {} : { picture: picture(item.picture) }),
      }))}
      onSelect={(row) => session()?.act({ type: "open", id: element.id, row })}
    />
  );
}

/** Texts written into the field the user was in last, at its caret. */
export function ScreenSnippets({ element }: Drawn<ScreenElementOf<"snippets">>) {
  const { view, typing, snippets } = useDrawing();
  const insert = (text: string) => {
    const target = snippets.target();
    if (target === undefined) return;
    const field = elementOf(view.screen, target.id, "textField");
    const { before = "", after = "" } = field?.snippets ?? {};
    insertAtCaret(target.control, `${before}${text}${after}`, (value, at) =>
      typing()?.change(target.id, value, at),
    );
  };
  return (
    <FieldGroup label={element.label}>
      <div className="flex min-w-0 flex-wrap gap-1.5">
        {element.items.map(({ text, label, info }) => (
          <Button
            key={text}
            disabled={element.disabled === true}
            {...(label === undefined && info === undefined
              ? {}
              : { title: [label && text, info].filter(Boolean).join(": ") })}
            onClick={() => insert(text)}
            className={cn(label === undefined && "font-mono")}
          >
            {label ?? text}
          </Button>
        ))}
      </div>
    </FieldGroup>
  );
}
