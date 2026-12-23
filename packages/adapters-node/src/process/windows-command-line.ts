/**
 * Splits a Windows command line into its arguments the way the C runtime (and so Node) does:
 * quotes group, `\"` is a literal quote, and backslashes are ordinary unless a quote follows.
 */
export function splitWindowsCommandLine(line: string): string[] {
  const args: string[] = [];
  let current: string | undefined;
  let quoted = false;
  for (let at = 0; at < line.length; at++) {
    const character = line.charAt(at);
    if (character === "\\") {
      let end = at;
      while (line.charAt(end) === "\\") end++;
      const count = end - at;
      const escapes = line.charAt(end) === '"';
      current = (current ?? "") + "\\".repeat(escapes ? Math.floor(count / 2) : count);
      at = end - 1;
      if (escapes && count % 2 === 1) {
        current += '"';
        at = end;
      }
    } else if (character === '"') {
      quoted = !quoted;
      current ??= "";
    } else if (!quoted && (character === " " || character === "\t")) {
      if (current !== undefined) args.push(current);
      current = undefined;
    } else {
      current = (current ?? "") + character;
    }
  }
  if (current !== undefined) args.push(current);
  return args;
}
