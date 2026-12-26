import type { ScreenElementOf } from "@fdash-app/contracts";
import {
  Checkbox,
  cn,
  type DescribedControl,
  DescribedField,
  FilterBar,
  focusIsFree,
  Input,
  Select,
  TextArea,
} from "@fdash-app/ui-kit";
import { buttonOfEnter, elementOf, type ScreenView } from "@fdash-app/web-core";
import { type KeyboardEvent, useCallback, useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { draftProblemText } from "../../features/screens/draft-problem.ts";
import { type Drawn, useDrawing } from "./drawing.ts";
import { useTypedAt } from "./use-typed-at.ts";

/** What stands in a field: what the user typed until the plugin has answered it, else the plugin's value. */
const shownValue = <V extends string | boolean>(view: ScreenView, element: { id: string; value: V }): V =>
  (view.drafts.get(element.id)?.value ?? element.value) as V;

function useError({ id, error }: { readonly id: string; readonly error?: string | undefined }) {
  const { t } = useTranslation();
  const problem = useDrawing().view.drafts.get(id)?.problem;
  return problem === undefined ? error : draftProblemText(t, problem);
}

export function ScreenTextField({ element }: Drawn<ScreenElementOf<"textField">>) {
  const { id, kind, label, snippets: takesSnippets } = element;
  const { view, session, typing, press, snippets } = useDrawing();
  const { t } = useTranslation();
  const error = useError(element);
  const control = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);
  const place = useTypedAt({
    control,
    id,
    isMultiline: element.multiline === true,
    draft: view.drafts.get(id),
    value: element.value,
    typing: typing(),
  });
  const isTarget = takesSnippets !== undefined;
  const made = useCallback(
    (made: HTMLInputElement | HTMLTextAreaElement | null) => {
      control.current = made;
      if (isTarget) snippets.set(id, made);
    },
    [id, isTarget, snippets],
  );
  const { autoFocus } = element;
  useEffect(() => {
    const field = control.current;
    if (autoFocus === true && field !== null && focusIsFree(field)) field.focus({ preventScroll: true });
  }, [autoFocus]);
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
    // In a text of several lines Enter begins a new one.
    if (element.multiline === true && !event.ctrlKey && !event.metaKey) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.repeat) return;
    if (element.submits === true) {
      session()?.act({ type: "submit", id });
      return;
    }
    const button = elementOf(view.screen, buttonOfEnter(view.screen, id) ?? "", "button");
    if (button !== undefined) press({ id: button.id, button });
  };
  const isSearch = kind === "search";
  const { mixed, suggestions } = element;
  const placeholder =
    mixed === true ? t("screens.mixed") : (element.placeholder ?? (isSearch ? label : undefined));
  const props = (described: DescribedControl) => ({
    ...described,
    ref: made,
    value: shownValue(view, element),
    disabled: element.disabled === true,
    onChange: ({ target }: { readonly target: HTMLInputElement | HTMLTextAreaElement }) =>
      typing()?.change(id, target.value, place.typedAt(target)),
    onSelect: place.onSelect,
    onFocus: () => snippets.entered(id),
    onKeyDown,
    ...(placeholder === undefined ? {} : { placeholder }),
    ...(element.maxLength === undefined ? {} : { maxLength: element.maxLength }),
    ...(element.required === true ? { "aria-required": true } : {}),
    ...(autoFocus === true ? { "data-autofocus": "" } : {}),
    ...(kind === undefined
      ? {}
      : { spellCheck: false, autoComplete: "off", autoCapitalize: "off", autoCorrect: "off" }),
  });
  return (
    <DescribedField label={label} info={element.info} error={error} labelled={isSearch ? "hidden" : "above"}>
      {(described) =>
        element.multiline === true ? (
          <TextArea
            {...props(described)}
            className={cn("field-sizing-content max-h-[40dvh]", kind === "code" && "font-mono")}
          />
        ) : (
          <Input
            {...props(described)}
            {...(suggestions === undefined ? {} : { suggestions })}
            type={isSearch ? "search" : "text"}
            {...(kind === "number" ? { inputMode: "decimal" as const } : {})}
            className={cn(kind === "code" && "font-mono")}
          />
        )
      }
    </DescribedField>
  );
}

export function ScreenCheckbox({ element }: Drawn<ScreenElementOf<"checkbox">>) {
  const { view, typing } = useDrawing();
  return (
    <DescribedField label={element.label} info={element.info} error={useError(element)} labelled="own">
      {() => (
        <Checkbox
          label={element.label}
          checked={shownValue(view, element)}
          disabled={element.disabled === true}
          onCheckedChange={(checked) => typing()?.change(element.id, checked)}
        />
      )}
    </DescribedField>
  );
}

export function ScreenSelect({ element }: Drawn<ScreenElementOf<"select">>) {
  const { view, typing } = useDrawing();
  const value = shownValue(view, element);
  const isKnown = element.options.some(({ key }) => key === value);
  return (
    <DescribedField label={element.label} info={element.info} error={useError(element)}>
      {(described) => (
        <Select
          {...described}
          value={value}
          disabled={element.disabled === true}
          onChange={(event) => typing()?.change(element.id, event.target.value)}
        >
          {isKnown ? null : <option value={value} />}
          {element.options.map(({ key, label }) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </Select>
      )}
    </DescribedField>
  );
}

export function ScreenFilter({ element }: Drawn<ScreenElementOf<"filter">>) {
  const { i18n } = useTranslation();
  const { view, typing } = useDrawing();
  return (
    <FilterBar
      label={element.label}
      chosen={shownValue(view, element)}
      disabled={element.disabled === true}
      choices={element.options.map(({ key, label, count, tone }) => ({
        id: key,
        label,
        ...(count === undefined ? {} : { count: count.toLocaleString(i18n.language) }),
        ...(tone === undefined ? {} : { tone }),
      }))}
      onSelect={(key) => typing()?.change(element.id, key)}
    />
  );
}
