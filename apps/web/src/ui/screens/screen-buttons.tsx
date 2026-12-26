import type { ScreenElementOf } from "@fdash-app/contracts";
import { Button, ExternalLink, Icon, Modal } from "@fdash-app/ui-kit";
import { elementOf } from "@fdash-app/web-core";
import { useTranslation } from "react-i18next";
import { type Drawn, type Press, useDrawing } from "./drawing.ts";

/** Buttons at a title or at the end of a footer. */
export function ScreenButtons({ ids }: { readonly ids: readonly string[] }) {
  const { view } = useDrawing();
  return ids
    .flatMap((id) => elementOf(view.screen, id, "button") ?? [])
    .map((element) => <ScreenButton key={element.id} element={element} />);
}

export function ScreenButton({ element }: Drawn<ScreenElementOf<"button">>) {
  const { t } = useTranslation();
  const { primary, press } = useDrawing();
  const { id, label, name, style, busy, disabled, error } = element;
  const variant = style === "danger" ? "danger" : id === primary ? "primary" : "default";
  return (
    <span className="inline-grid max-w-full min-w-0 content-start gap-1">
      <Button
        variant={variant}
        disabled={disabled === true}
        // One at work keeps the focus, so it is not `disabled`.
        {...(busy === true ? { "aria-disabled": true, "aria-busy": true } : {})}
        {...(name === undefined ? {} : { "aria-label": name, title: name })}
        onClick={() => {
          if (busy !== true) press({ id, button: element });
        }}
        className="max-w-full justify-self-start"
      >
        {busy === true ? (
          <Icon
            name="refresh"
            className="size-(--fd-inline-icon-size) animate-spin motion-reduce:animate-none"
          />
        ) : null}
        <span className="truncate">{label}</span>
      </Button>
      {error === undefined ? null : (
        <span role="alert" className="max-w-(--fd-prose-width) text-meta wrap-anywhere text-danger">
          {t("screens.pressFailed", { message: error })}
        </span>
      )}
    </span>
  );
}

export const ScreenLink = ({ element }: Drawn<ScreenElementOf<"link">>) => (
  <span className="inline-flex min-h-control items-center">
    <ExternalLink href={element.url} text={element.label} />
  </span>
);

/** The question before a press that wants one. */
export function ConfirmPress(props: {
  readonly press: Press;
  readonly onConfirm: () => void;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation();
  const { button } = props.press;
  return (
    <Modal
      title={button.name ?? button.label}
      role="alertdialog"
      onClose={props.onClose}
      actions={
        <>
          <Button onClick={props.onClose}>{t("screens.cancel")}</Button>
          <Button variant={button.style === "danger" ? "danger" : "primary"} onClick={props.onConfirm}>
            {button.label}
          </Button>
        </>
      }
    >
      <p className="m-0 whitespace-pre-line wrap-anywhere">{button.confirm}</p>
      <PluginName />
    </Modal>
  );
}

/** Marks a dialog with the tab whose screen it belongs to: who is in the one is in the other. */
export const DIALOG_OF_TAB = "data-dialog-of-tab";

/** Stands in every dialog of a plugin, so that none looks like one of fdash itself. */
export function PluginName() {
  const { t } = useTranslation();
  const { tabId, plugin } = useDrawing();
  return (
    <p className="m-0 text-meta text-muted-fg" {...{ [DIALOG_OF_TAB]: tabId }}>
      {t("screens.dialogOf", { plugin })}
    </p>
  );
}
