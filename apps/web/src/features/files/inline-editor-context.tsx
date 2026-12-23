import { createContext, type ReactNode, useContext } from "react";
import type { InlineEditorFor } from "./use-inline-rename.ts";

const NONE: InlineEditorFor = () => undefined;
const InlineEditorContext = createContext<InlineEditorFor>(NONE);

/**
 * The inline rename's editor (`useInlineRename`), given once by the shell so every tab list finds
 * it without each layout passing it down.
 */
export function InlineEditorProvider({
  editorFor,
  children,
}: {
  readonly editorFor: InlineEditorFor;
  readonly children: ReactNode;
}) {
  return <InlineEditorContext value={editorFor}>{children}</InlineEditorContext>;
}

export function useInlineEditor(): InlineEditorFor {
  return useContext(InlineEditorContext);
}
