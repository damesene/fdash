import { ClipboardBar } from "@fdash/ui-kit";
import type { ClipboardDraft, CommandRegistry } from "@fdash/web-core";
import { useTranslation } from "react-i18next";
import { type AppContext, draftTitle } from "./app-shell-parts.ts";

/** The clipboard drafts with Paste and Clear (brief 11.5), both run as commands on a named draft. */
export function DraftsBar(props: {
  readonly drafts: readonly ClipboardDraft[];
  readonly registry: CommandRegistry<AppContext>;
  readonly context: AppContext;
  readonly run: (commandId: string, extra: { readonly targetDraftId: string }) => void;
}) {
  const { t } = useTranslation();
  return (
    <ClipboardBar
      label={t("clipboard.label")}
      drafts={props.drafts.map((draft) => ({
        id: draft.jobId,
        title: draftTitle(t, draft),
        canPaste: props.registry.isEnabled("clipboard.paste", {
          ...props.context,
          targetDraftId: draft.jobId,
        }),
      }))}
      pasteLabel={t("clipboard.paste")}
      clearLabel={t("clipboard.clear")}
      onPaste={(draftId) => props.run("clipboard.paste", { targetDraftId: draftId })}
      onClear={(draftId) => props.run("clipboard.clear", { targetDraftId: draftId })}
    />
  );
}
