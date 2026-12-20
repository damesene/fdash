import { type ConflictPolicyDto, formatPathText } from "@fdash/contracts";
import { Button, Dialog, DialogActions, Field, FormError, Input, Select } from "@fdash/ui-kit";
import { editableName, parseEditedName, sameSegment } from "@fdash/web-core";
import type { TFunction } from "i18next";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { errorText } from "../features/errors/error-text.ts";
import type { DialogAction } from "../features/files/file-actions.ts";
import type { ActionError, DialogInput, useFileActions } from "../features/files/use-file-actions.ts";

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

/** The list of items a dialog acts on: bulleted, scrolling when long. */
const ITEMS = "m-0 max-h-48 list-disc overflow-auto pl-5";

function actionErrorText(t: TFunction, error: ActionError): string {
  if (error.kind === "core") return errorText(t, error.error);
  if (error.kind === "targetNotFolder") return t("fileActions.targetNotFolder", { path: error.path });
  return t("fileActions.sameFolder");
}

/**
 * Asks for what a file command needs: confirmation, a conflict policy, the target folder or a name
 * (brief 11.5, 11.7). The target is editable in the text form the path bar uses. A name that is not
 * valid UTF-8 is edited in its canonical text form (`%XX` for a byte) and decoded back on confirm,
 * so its bytes survive (ADR-0004). While the request runs the fields are locked, but Cancel and
 * Escape still close the dialog: the owner then gives up on the request (R-W1).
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
  const items =
    action.kind === "transfer" || action.kind === "delete" || action.kind === "drop" ? action.items : [];
  const choosesPolicy = action.kind === "transfer" || action.kind === "drop";
  const needsName = action.kind === "mkdir" || action.kind === "rename";
  const parsedName = needsName ? parseEditedName(name, initialName.escaped) : null;
  const original = action.kind === "rename" ? action.item.path.segments.at(-1) : undefined;
  const nameUsable = parsedName !== null && !(original !== undefined && sameSegment(parsedName, original));
  const targetUsable = action.kind !== "transfer" || target.trim() !== "";
  const title = t(`fileActions.${action.kind === "transfer" ? action.mode : action.kind}.title`);
  const confirmLabel = t(`fileActions.${action.kind === "transfer" ? action.mode : action.kind}.confirm`);
  return (
    <Dialog
      title={title}
      onClose={onClose}
      {...(action.kind === "delete" ? { role: "alertdialog" as const } : {})}
    >
      <form
        className="grid gap-3"
        aria-busy={busy}
        onSubmit={(event) => {
          event.preventDefault();
          if (busy || !targetUsable) return;
          if (needsName) {
            if (parsedName !== null && nameUsable) onConfirm({ name: parsedName });
            return;
          }
          if (action.kind === "drop") {
            // Enter copies: the safe choice of the two buttons.
            const submitter = event.nativeEvent.submitter;
            const mode =
              submitter instanceof HTMLButtonElement && submitter.value === "move" ? "move" : "copy";
            onConfirm({ conflictPolicy: policy, mode });
            return;
          }
          onConfirm(action.kind === "transfer" ? { conflictPolicy: policy, targetText: target } : {});
        }}
      >
        {action.kind === "transfer" ? (
          <p>{t(`fileActions.${action.mode}.question`, { count: items.length })}</p>
        ) : null}
        {action.kind === "delete" ? <p>{t("fileActions.delete.question", { count: items.length })}</p> : null}
        {action.kind === "drop" ? (
          <p>
            {t("fileActions.drop.question", {
              count: items.length,
              target: formatPathText(action.targetDir),
            })}
          </p>
        ) : null}
        {items.length > 0 ? (
          <ul className={ITEMS} aria-label={t("fileActions.items")}>
            {items.slice(0, LISTED).map((item) => (
              <li key={JSON.stringify(item.path)}>{item.displayName}</li>
            ))}
            {items.length > LISTED ? (
              <li>{t("fileActions.more", { count: items.length - LISTED })}</li>
            ) : null}
          </ul>
        ) : null}
        {choosesPolicy ? (
          <>
            {action.kind === "transfer" ? (
              <Field label={t("fileActions.target")}>
                <Input
                  value={target}
                  readOnly={busy}
                  spellCheck={false}
                  autoComplete="off"
                  onChange={(event) => setTarget(event.target.value)}
                  aria-invalid={!targetUsable}
                />
              </Field>
            ) : null}
            <Field label={t("fileActions.policy")}>
              <Select
                value={policy}
                disabled={busy}
                onChange={(event) => setPolicy(event.target.value as ConflictPolicyDto)}
              >
                {(["ask", "overwrite", "overwriteIfNewer", "skip", "rename"] as const).map((value) => (
                  <option key={value} value={value}>
                    {t(`fileActions.policies.${value}`)}
                  </option>
                ))}
              </Select>
            </Field>
          </>
        ) : null}
        {needsName ? (
          <Field label={t("fileActions.name")}>
            <Input
              data-autofocus
              value={name}
              readOnly={busy}
              spellCheck={false}
              autoComplete="off"
              onChange={(event) => setName(event.target.value)}
              aria-invalid={name !== "" && parsedName === null}
              {...(initialName.escaped ? { "aria-describedby": hintId } : {})}
            />
          </Field>
        ) : null}
        {initialName.escaped ? <p id={hintId}>{t("fileActions.escapedName")}</p> : null}
        {error === null ? null : <FormError>{actionErrorText(t, error)}</FormError>}
        <DialogActions>
          <Button
            onClick={onClose}
            // Deleting starts on Cancel, so Enter alone deletes nothing.
            data-autofocus={action.kind === "delete" ? "" : undefined}
          >
            {t("fileActions.cancel")}
          </Button>
          {action.kind === "drop" ? (
            <>
              <Button type="submit" variant="primary" value="copy" disabled={busy} data-autofocus="">
                {t("fileActions.drop.copy")}
              </Button>
              <Button type="submit" value="move" disabled={busy || !action.canMove}>
                {t("fileActions.drop.move")}
              </Button>
            </>
          ) : (
            <Button
              type="submit"
              variant={action.kind === "delete" ? "danger" : "primary"}
              disabled={busy || (needsName && !nameUsable) || !targetUsable}
              // Without a field, the confirming button takes focus.
              data-autofocus={action.kind === "transfer" ? "" : undefined}
            >
              {confirmLabel}
            </Button>
          )}
        </DialogActions>
      </form>
    </Dialog>
  );
}

interface UploadConflictDialogProps {
  readonly names: readonly string[];
  readonly onChoose: (choice: "overwrite" | "rename" | "skip") => void;
}

/**
 * Uploaded files whose names exist already: one choice for all of them. Choosing closes it at once;
 * the upload then runs in the background like any other.
 */
function UploadConflictDialog({ names, onChoose }: UploadConflictDialogProps) {
  const { t } = useTranslation();
  return (
    <Dialog title={t("upload.conflictTitle")} onClose={() => onChoose("skip")}>
      <div className="grid gap-3">
        <p>{t("upload.conflictQuestion", { count: names.length })}</p>
        <ul className={ITEMS} aria-label={t("fileActions.items")}>
          {names.slice(0, LISTED).map((name) => (
            <li key={name}>{name}</li>
          ))}
          {names.length > LISTED ? <li>{t("fileActions.more", { count: names.length - LISTED })}</li> : null}
        </ul>
        <DialogActions>
          {(["skip", "rename", "overwrite"] as const).map((choice) => (
            <Button key={choice} onClick={() => onChoose(choice)}>
              {t(`conflict.${choice}`)}
            </Button>
          ))}
        </DialogActions>
      </div>
    </Dialog>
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
      <UploadConflictDialog names={dialog.files.map((file) => file.name)} onChoose={files.resolveUploads} />
    );
  }
  return null;
}
