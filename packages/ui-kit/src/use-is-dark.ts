import { useSyncExternalStore } from "react";
import { useTheme } from "./ui-root.tsx";

const QUERY = "(prefers-color-scheme: dark)";
const media = () => (typeof matchMedia === "undefined" ? undefined : matchMedia(QUERY));

function subscribe(listener: () => void): () => void {
  const query = media();
  query?.addEventListener("change", listener);
  return () => query?.removeEventListener("change", listener);
}

/** Whether the dark theme shows: only for pictures that come in two kinds, as colours follow the tokens by themselves. */
export function useIsDark(): boolean {
  const theme = useTheme();
  const isSystemDark = useSyncExternalStore(subscribe, () => media()?.matches === true);
  return theme === "system" ? isSystemDark : theme === "dark";
}
