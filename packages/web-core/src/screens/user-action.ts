import type { ScreenUserMessage } from "@fdash-app/contracts";

type Without<M, K extends PropertyKey> = M extends unknown ? Omit<M, K> : never;
/** What the user did, without the numbers that the session adds. */
export type UserAction = Exclude<
  Without<ScreenUserMessage, "n" | "seen">,
  { readonly type: "change" | "edit" | "cursor" }
>;
