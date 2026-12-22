import { JobsButton, StatusLine, type StatusLineMessages, type StatusNote } from "@fdash-app/ui-kit";
import type { StatusLineMessage } from "@fdash-app/web-core";
import type { TFunction } from "i18next";
import type { ReactNode } from "react";
import type { JobsButtonLabel } from "../jobs-bar-model.ts";
import { PanelCount, type PanelCountProps } from "../panel-parts.tsx";
import type { JobsModel, StatusModel } from "./layout-props.ts";

/** How a layout shows the message in its status line (each composition picks its own). */
export interface MessagePlacement {
  /** The message takes the count's place (a phone) instead of following it (a desktop). */
  readonly replacesCount: boolean;
  /** A small X dismisses an error (a desktop, with a mouse). */
  readonly dismiss: boolean;
}

/**
 * The status line's messages (web-core `statusLineMessage`): an error opens the jobs list and is
 * dismissed with a press on it (`status.openMessage`), or with its X (`status.dismissMessage`); a
 * message's action (Undo) is a button after its text.
 */
export function statusLineMessages(
  t: TFunction,
  status: StatusModel,
  placement: MessagePlacement,
): StatusLineMessages {
  const message = status.message;
  const dismissible = message?.dismissible === true;
  return {
    label: t("app.messages"),
    note: message === null ? null : noteOf(message, status),
    replacesCount: placement.replacesCount,
    ...(dismissible ? { onOpen: () => status.run("status.openMessage") } : {}),
    ...(dismissible && placement.dismiss
      ? { dismiss: { label: t("app.dismissMessage"), onDismiss: () => status.run("status.dismissMessage") } }
      : {}),
  };
}

/** The note a message shows; its action (Undo) runs its command by id. */
function noteOf(message: StatusLineMessage, status: StatusModel): StatusNote {
  const { action } = message;
  return {
    kind: message.kind,
    text: message.text,
    ...(action === undefined
      ? {}
      : { action: { label: action.label, onAction: () => status.run(action.commandId) } }),
  };
}

/** The jobs button at the end of a status line, with the word the layout picked. */
export function JobsLineButton({
  jobs,
  label,
}: {
  readonly jobs: JobsModel;
  readonly label: JobsButtonLabel;
}) {
  return (
    <JobsButton
      text={label.text}
      label={label.label}
      badges={jobs.all.badges}
      expanded={jobs.all.expanded}
      controls={jobs.all.controls}
      onClick={() => jobs.run("jobs.toggle")}
    />
  );
}

export interface PanelStatusLineProps extends PanelCountProps {
  readonly messages?: StatusLineMessages;
  readonly end?: ReactNode;
}

/** A panel's status line: its count, and on the line that carries them the messages and jobs button. */
export function PanelStatusLine({ messages, end, ...count }: PanelStatusLineProps) {
  return (
    <StatusLine
      count={<PanelCount {...count} />}
      {...(messages === undefined ? {} : { messages })}
      {...(end === undefined ? {} : { end })}
    />
  );
}
