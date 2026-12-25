const NAMED_KEY =
  /^(?:F(?:[1-9]|1\d|2[0-4])|Escape|Tab|Enter|Backspace|Delete|Insert|Home|End|Page(?:Up|Down)|Arrow(?:Up|Down|Left|Right)|ContextMenu|Pause|PrintScreen|ScrollLock)$/;

/**
 * The physical key of a press, the part a key chord is matched on (brief 11.4): its `code`. A press
 * injected without a scan code (macro keys, remote desktops) has an empty `code` and only a `key`;
 * for it, the code a US keyboard has for that key, "" when there is none (a modifier, a symbol).
 * Shared by the app and the plugin SDK, so a plugin page passes on the same keys the app takes.
 */
export function physicalCode(press: { readonly code: string; readonly key: string }): string {
  const { code, key } = press;
  if (code !== "") return code;
  if (key === " ") return "Space";
  if (/^[A-Za-z]$/.test(key)) return `Key${key.toUpperCase()}`;
  if (/^[0-9]$/.test(key)) return `Digit${key}`;
  return NAMED_KEY.test(key) ? key : "";
}
