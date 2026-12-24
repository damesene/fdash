import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { dialogFlagViolations } from "./dialog-flags.ts";
import { readSources } from "./read-sources.ts";
import { repoPath } from "./repo-path.ts";

/** The shell's dialogs are one value, not a boolean each (m6-change-amplification B2). */

const repo = fileURLToPath(new URL("../../../", import.meta.url));

function walk(dir: string): string[] {
  return readdirSync(join(repo, dir)).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(join(repo, path)).isDirectory()) return walk(path);
    return /\.tsx?$/.test(name) ? [repoPath(repo, join(repo, path))] : [];
  });
}

describe("dialog open flags", () => {
  it("are not kept as one boolean state per dialog", async () => {
    const files = walk("apps/web/src");
    expect(files).toContain("apps/web/src/features/shell/use-shell-dialog-actions.ts");
    expect(
      (await readSources(files)).flatMap(({ file, source }) => dialogFlagViolations(file, source)),
    ).toEqual([]);
  });

  it("fails on a boolean open flag, not on the one dialog value or in tests", () => {
    const source = [
      "const [aboutOpen, setAboutOpen] = useState(false);",
      "const [isMenuOpen, setMenuOpen] = React.useState<boolean>(false);",
      "const [open, setOpen] = useState<ShellDialog | null>(null);",
      "const [settingsDraft, setSettingsDraft] = useState(null);",
    ].join("\n");
    expect(dialogFlagViolations("apps/web/src/features/shell/x.ts", source)).toEqual([
      'apps/web/src/features/shell/x.ts:1: "aboutOpen" is an open flag of its own; make the dialog a member of ShellDialog (one value)',
      'apps/web/src/features/shell/x.ts:2: "isMenuOpen" is an open flag of its own; make the dialog a member of ShellDialog (one value)',
    ]);
    expect(dialogFlagViolations("apps/web/src/ui/x.test.tsx", source)).toEqual([]);
  });
});
