import type { ScreenPicture } from "@fdash-app/contracts";
import type { PictureSource } from "@fdash-app/ui-kit";
import type { ScreenSession, ScreenView } from "@fdash-app/web-core";
import { createContext, useContext } from "react";
import type { SnippetFields } from "./snippet-fields.ts";

/** A button that was pressed, before the user confirmed it. */
export interface Press {
  readonly id: string;
  readonly row?: string;
  readonly action?: string;
  readonly button: {
    readonly label: string;
    readonly name?: string | undefined;
    readonly style?: "primary" | "danger" | undefined;
    readonly confirm?: string | undefined;
  };
}

/** What the drawn parts of one screen share. */
export interface Drawing {
  readonly tabId: string;
  /** The screen whatever tab it is in, and its plugin. */
  readonly screenKey: string;
  /** The name of the plugin. */
  readonly plugin: string;
  readonly view: ScreenView;
  /** The session as it is now; `undefined` while the plugin hears nothing. */
  readonly session: () => ScreenSession | undefined;
  /** Where fields take what is typed, also while the plugin comes back. */
  readonly typing: () => Pick<ScreenSession, "change"> | undefined;
  /** The one button that is drawn as the main one. */
  readonly primary: string | undefined;
  /** The cards that the keys 1 to 9 choose from. */
  readonly numbered: string | undefined;
  /** The width of the tab in rem. */
  readonly width: number;
  /** Asks first where the button wants it. */
  readonly press: (press: Press) => void;
  readonly picture: (picture: ScreenPicture) => PictureSource;
  readonly snippets: SnippetFields;
}

const DrawingContext = createContext<Drawing | null>(null);

export const DrawingProvider = DrawingContext.Provider;

export function useDrawing(): Drawing {
  const drawing = useContext(DrawingContext);
  if (drawing === null) throw new Error("useDrawing must be used inside DrawingProvider");
  return drawing;
}

/** Props of a drawn element of one type. */
export interface Drawn<E> {
  readonly element: E;
}
