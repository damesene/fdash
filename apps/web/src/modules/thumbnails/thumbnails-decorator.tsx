import type { CoreClient } from "@fdash-app/web-core";
import { useEffect, useRef } from "react";
import type { RowDecoratorProps } from "../web-module.ts";
import { useThumbnails } from "./use-thumbnails.ts";

/**
 * The module's row decorator inside a file list: asks for the thumbnails of the rows in view and
 * reports them to the list (nothing when the device setting is off); draws nothing itself.
 */
export function ThumbnailsDecorator({
  client,
  ...props
}: RowDecoratorProps & { readonly client: CoreClient }) {
  const leadingFor = useThumbnails(client, props);
  const report = useRef(props.report);
  report.current = props.report;
  useEffect(() => report.current(leadingFor), [leadingFor]);
  useEffect(() => () => report.current(undefined), []);
  return null;
}
