import { type ConflictPolicyDto, formatPathText } from "@fdash/contracts";
import { editableName, parseEditedName, sameSegment } from "@fdash/web-core";
import type { TFunction } from "i18next";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { errorText } from "../features/errors/error-text.ts";
import type { DialogAction } from "../features/files/file-actions.ts";
import type { ActionError, DialogInput, useFileActions } from "../features/files/use-file-actions.ts";
import { ModalDialog } from "./modal-dialog.tsx";

export interface FileActionDialogProps {
  readonly action: DialogAction;
  /** Where the conflict policy starts: the user's `defaultConflictPolicy` setting. */
  readonly defaultPolicy: ConflictPolicyDto;
  readonly busy: boolean;
  readonly error: ActionError | null;
  readonly onConfirm: (input: DialogInput) => void;
  readonly onClose: () => void;
}

/** Names listed in a dialog before "and N more". */
const LISTED = 8;

function actionErrorText(t: TFunction, error: ActionError): string {
  if (error.kind === "core") return errorText(t, error.error);
  if (error.kind === "targetNotFolder") return t("fileActions.targetNotFolder", { path: error.path });
  return t("fileActions.sameFolder");
}

/**
 * Asks for what a file command needs: confirmation, a conflict policy, the target folder or a name
 * (brief 11.5, 11.7). The target is editable in the text form the path bar uses. A name that is not
 * valid UTF-8 is edited in its canonical text form (`%XX` for a byte) and decoded back on confirm,
 * so its bytes survive (ADR-0004). While the request runs the dialog cannot be closed.
 */
export function FileActionDialog({
  action,
  defaultPolicy,
  busy,
  error,
  onConfirm,
  onClose,
}: FileActionDialogProps) {
  const { t } = useTranslation();
  const hintId = useId();
  const [policy, setPolicy] = useState<ConflictPolicyDto>(defaultPolicy);
  const [initialName] = useState(() =>
    action.kind === "rename"
      ? editableName(action.item.path.segments.at(-1) ?? action.item.displayName)
      : { text: "", escaped: false },
  );
  const [name, setName] = useState(initialName.text);
  const [target, setTarget] = useState(action.kind === "transfer" ? formatPathText(action.targetDir) : "");
  const items = action.kind === "transfer" || action.kind === "delete" ? action.items : [];
  const needsName = action.kind === "mkdir" || action.kind === "rename";
  const parsedName = needsName ? parseEditedName(name, initialName.escaped) : null;
  const original = action.kind === "rename" ? action.item.path.segments.at(-1) : undefined;
  const nameUsable = parsedName !== null && !(original !== undefined && sameSegment(parsedName, original));
  const targetUsable = action.kind !== "transfer" || target.trim() !== "";
  const title = t(`fileActions.${action.kind === "transfer" ? action.mode : action.kind}.title`);
  const close = () => {
    if (!busy) onClose();
  };

  return (
    <ModalDialog
      title={title}
      onClose={close}
      {...(action.kind === "delete" ? { role: "alertdialog" as const } : {})}
    >
      <form
        className="fd-dialog-form"
        aria-busy={busy}
        onSubmit={(event) => {
          event.preventDefault();
          if (busy || !targetUsable) return;
          if (needsName) {
            if (parsedName !== null && nameUsable) onConfirm({ name: parsedName });
            return;
          }
          onConfirm(action.kind === "transfer" ? { conflictPolicy: policy, targetText: target } : {});
        }}
      >
        {action.kind === "transfer" ? (
          <p>{t(`fileActions.${action.mode}.question`, { count: items.length })}</p>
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
          <>
            <label>
              {t("fileActions.target")}
              <input
                value={target}
                readOnly={busy}
                spellCheck={false}
                autoComplete="off"
                onChange={(event) => setTarget(event.target.value)}
                aria-invalid={!targetUsable}
              />
            </label>
            <label>
              {t("fileActions.policy")}
              <select
                value={policy}
                disabled={busy}
                onChange={(event) => setPolicy(event.target.value as ConflictPolicyDto)}
              >
                {(["ask", "overwrite", "overwriteIfNewer", "skip", "rename"] as const).map((value) => (
                  <option key={value} value={value}>
                    {t(`fileActions.policies.${value}`)}
                  </option>
                ))}
              </select>
            </label>
          </>
        ) : null}
        {needsName ? (
          <label>
            {t("fileActions.name")}
            <input
              data-autofocus
              value={name}
              readOnly={busy}
              spellCheck={false}
              autoComplete="off"
              onChange={(event) => setName(event.target.value)}
              aria-invalid={name !== "" && parsedName === null}
              {...(initialName.escaped ? { "aria-describedby": hintId } : {})}
            />
          </label>
        ) : null}
        {initialName.escaped ? <p id={hintId}>{t("fileActions.escapedName")}</p> : null}
        {error === null ? null : (
          <p role="alert" className="fd-dialog-error">
            {actionErrorText(t, error)}
          </p>
        )}
        <div className="fd-dialog-actions">
          <button
            type="button"
            onClick={close}
            disabled={busy}
            // Deleting starts on Cancel, so Enter alone deletes nothing.
            data-autofocus={action.kind === "delete" ? "" : undefined}
          >
            {t("fileActions.cancel")}
          </button>
          <button
            type="submit"
            disabled={busy || (needsName && !nameUsable) || !targetUsable}
            // Without a field, the confirming button takes focus.
            data-autofocus={action.kind === "transfer" ? "" : undefined}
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
    <ModalDialog
      title={t("upload.conflictTitle")}
      onClose={() => {
        if (!busy) onChoose("skip");
      }}
    >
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
  defaultPolicy,
}: {
  readonly files: ReturnType<typeof useFileActions>;
  readonly defaultPolicy: ConflictPolicyDto;
}) {
  const { dialog } = files;
  if (dialog?.kind === "action") {
    return (
      <FileActionDialog
        action={dialog.action}
        defaultPolicy={defaultPolicy}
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
