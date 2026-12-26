/** Keys of the viewer: a letter with Alt or with Ctrl (Cmd on a Mac). */

export type KeyPress = Pick<KeyboardEvent, "key" | "code" | "altKey" | "ctrlKey" | "metaKey" | "shiftKey">;

export function isLetter(event: KeyPress, letter: string, modifier: "Alt" | "Ctrl"): boolean {
  const isCommand = event.ctrlKey || event.metaKey;
  if (event.shiftKey || event.altKey !== (modifier === "Alt") || isCommand !== (modifier === "Ctrl"))
    return false;
  const key = event.key.toLowerCase();
  // With Alt a Mac types another character; the place of the key says which letter it is then.
  return /^[a-z]$/.test(key) ? key === letter : event.code === `Key${letter.toUpperCase()}`;
}
