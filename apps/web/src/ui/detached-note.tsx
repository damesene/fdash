import { StatusMessage, UiRoot } from "@fdash-app/ui-kit";
import { DEFAULT_INPUT, type DetachedNotice } from "@fdash-app/web-core";
import { useTranslation } from "react-i18next";
import { DETACHED_NOTICES } from "../features/windows/detached-notices.ts";

/** A window for one tab that has none, with the reason instead of an empty page. */
export function DetachedNote({ notice }: { readonly notice: DetachedNotice }) {
  const { t } = useTranslation();
  return (
    <UiRoot input={DEFAULT_INPUT} theme="system">
      <div className="grid h-full place-items-center p-4">
        <StatusMessage tone="info" text={t(DETACHED_NOTICES[notice])} />
      </div>
    </UiRoot>
  );
}
