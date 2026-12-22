import { createContext, type ReactNode, useContext } from "react";

const ListThumbnailsContext = createContext(false);

/**
 * Whether file lists show thumbnails (ADR-0034): the device setting, given once by the shell so
 * every list reads it without each layout passing it down.
 */
export function ListThumbnailsProvider({
  enabled,
  children,
}: {
  readonly enabled: boolean;
  readonly children: ReactNode;
}) {
  return <ListThumbnailsContext value={enabled}>{children}</ListThumbnailsContext>;
}

export function useListThumbnails(): boolean {
  return useContext(ListThumbnailsContext);
}
