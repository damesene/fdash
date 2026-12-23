/**
 * List thumbnails, the app's half (ADR-0034; web-core `modules/thumbnails` holds which rows to ask
 * for): a file's rendition, its placeholder first, in place of its row icon, through the shell's
 * row decoration slot, while the device setting "Thumbnails in the list" is on. The only file
 * other code may import; `modules/registry.ts` does. See web-core's `modules/thumbnails/index.ts`
 * for how to remove the module.
 */
import { createElement } from "react";
import type { WebModule } from "../web-module.ts";
import { ThumbnailsDecorator } from "./thumbnails-decorator.tsx";
import { THUMBNAILS_STRINGS } from "./thumbnails-strings.ts";

export const THUMBNAILS_WEB_MODULE: WebModule = {
  id: "thumbnails",
  strings: THUMBNAILS_STRINGS,
  create: (host) => ({
    subscribe: () => () => undefined,
    rowDecorator: (props) => createElement(ThumbnailsDecorator, { ...props, client: host.client }),
  }),
};
