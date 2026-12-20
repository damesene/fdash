import type { ConflictPolicyDto, RootDto } from "@fdash/contracts";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { ActionInput, DialogAction } from "../features/files/file-actions.ts";
import type { useFileActions } from "../features/files/use-file-actions.ts";
import { pathLabel } from "../features/panel/crumbs.ts";
import { ModalDialog } from "./modal-dialog.tsx";

interface FileActionDialogProps {
  readonly action: DialogAction;
  /** Where a transfer goes, as the user reads it. */
  readonly targetLabel: string;
  readonly busy: boolean;
  readonly error: string | null;
  readonly onConfirm: (input: ActionInput) => void;
  readonly onClose: () => void;
}

/** Names listed in a dialog before "and N more". */
const LISTED = 8;

/** Asks for what a file command needs: confirmation, a conflict policy or a name (brief 11.7). */
function FileActionDialog({ action, targetLabel, busy, error, onConfirm, onClose }: FileActionDialogProps) {
  const { t } = useTranslation();
  const [policy, setPolicy] = useState<ConflictPolicyDto>("ask");
  const [name, setName] = useState(action.kind === "rename" ? action.item.displayName : "");
  const items = action.kind === "transfer" || action.kind === "delete" ? action.items : [];
  const needsName = action.kind === "mkdir" || action.kind === "rename";
  const nameUsable =
    name.trim() !== "" &&
    name !== "." &&
    name !== ".." &&
    !name.includes("/") &&
    !(action.kind === "rename" && name === action.item.displayName);
  const title = t(`fileActions.${action.kind === "transfer" ? action.mode : action.kind}.title`);

  return (
    <ModalDialog
      title={title}
      onClose={onClose}
      {...(action.kind === "delete" ? { role: "alertdialog" as const } : {})}
    >
      <form
        className="fd-dialog-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (needsName && !nameUsable) return;
          onConfirm(needsName ? { name } : action.kind === "transfer" ? { conflictPolicy: policy } : {});
        }}
      >
        {action.kind === "transfer" ? (
          <p>{t(`fileActions.${action.mode}.question`, { count: items.length, target: targetLabel })}</p>
        ) : null}
        {action.kind === "delete" ? <p>{t("fileActions.delete.question", { count: items.length })}</p> : null}
        {items.length > 0 ? (
          <ul className="fd-dialog-items" aria-label={t("fileActions.items")}>
            {items.slice(0, LISTED).map((item) => (
              <li key={JSON.stringify(item.path)}>{item.displayName}</li>
            ))}
            {items.length > LISTED ? (
              <li>{t("fileActions.more", { count: items.length - LISTED })}</li>
            ) : null}
          </ul>
        ) : null}
        {action.kind === "transfer" ? (
          <label>
            {t("fileActions.policy")}
            <select value={policy} onChange={(event) => setPolicy(event.target.value as ConflictPolicyDto)}>
              {(["ask", "overwrite", "overwriteIfNewer", "skip", "rename"] as const).map((value) => (
                <option key={value} value={value}>
                  {t(`fileActions.policies.${value}`)}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        {needsName ? (
          <label>
            {t("fileActions.name")}
            <input
              // biome-ignore lint/a11y/noAutofocus: a modal dialog focuses its first control (WAI-ARIA dialog pattern).
              autoFocus
              value={name}
              onChange={(event) => setName(event.target.value)}
              aria-invalid={name !== "" && !nameUsable}
            />
          </label>
        ) : null}
        {error === null ? null : (
          <p role="alert" className="fd-dialog-error">
            {error}
          </p>
        )}
        <div className="fd-dialog-actions">
          <button
            type="button"
            onClick={onClose}
            // biome-ignore lint/a11y/noAutofocus: deleting starts on Cancel, so Enter alone deletes nothing.
            autoFocus={action.kind === "delete"}
          >
            {t("fileActions.cancel")}
          </button>
          <button
            type="submit"
            disabled={busy || (needsName && !nameUsable)}
            // biome-ignore lint/a11y/noAutofocus: without a field, the confirming button takes focus.
            autoFocus={action.kind === "transfer"}
          >
            {t(`fileActions.${action.kind === "transfer" ? action.mode : action.kind}.confirm`)}
          </button>
        </div>
      </form>
    </ModalDialog>
  );
}

interface UploadConflictDialogProps {
  readonly names: readonly string[];
  readonly busy: boolean;
  readonly onChoose: (choice: "overwrite" | "rename" | "skip") => void;
}

/** Uploaded files whose names exist already: one choice for all of them. */
function UploadConflictDialog({ names, busy, onChoose }: UploadConflictDialogProps) {
  const { t } = useTranslation();
  return (
    <ModalDialog title={t("upload.conflictTitle")} onClose={() => onChoose("skip")}>
      <div className="fd-dialog-form">
        <p>{t("upload.conflictQuestion", { count: names.length })}</p>
        <ul className="fd-dialog-items" aria-label={t("fileActions.items")}>
          {names.slice(0, LISTED).map((name) => (
            <li key={name}>{name}</li>
          ))}
          {names.length > LISTED ? <li>{t("fileActions.more", { count: names.length - LISTED })}</li> : null}
        </ul>
        <div className="fd-dialog-actions">
          {(["skip", "rename", "overwrite"] as const).map((choice) => (
            <button key={choice} type="button" disabled={busy} onClick={() => onChoose(choice)}>
              {t(`conflict.${choice}`)}
            </button>
          ))}
        </div>
      </div>
    </ModalDialog>
  );
}

/** The dialog the file commands have open, if any. */
export function FileDialogs({
  files,
  roots,
}: {
  readonly files: ReturnType<typeof useFileActions>;
  readonly roots: readonly RootDto[];
}) {
  const { t } = useTranslation();
  const { dialog } = files;
  if (dialog?.kind === "action") {
    return (
      <FileActionDialog
        action={dialog.action}
        targetLabel={
          dialog.action.kind === "transfer" ? pathLabel(dialog.action.targetDir, roots, t("panel.roots")) : ""
        }
        busy={dialog.busy}
        error={dialog.error}
        onConfirm={(input) => void files.confirm(input)}
        onClose={files.close}
      />
    );
  }
  if (dialog?.kind === "uploadConflict") {
    return (
      <UploadConflictDialog
        names={dialog.files.map((file) => file.name)}
        busy={dialog.busy}
        onChoose={(choice) => void files.resolveUploads(choice)}
      />
    );
  }
  return null;
}
