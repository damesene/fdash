import { screen } from "../screen.ts";
import { ui } from "../ui.ts";

/** Not an example to follow: labels that change under the user's hands, and a view that can fail. */
export const hardCases = screen(({ savedState, runTask }) => {
  const saved = savedState({ tag: "", written: "", isBroken: false });
  let changed = 0;
  let isRenaming = false;

  async function rename() {
    isRenaming = true;
    try {
      await runTask("cases.rename", {}, "Renaming");
    } finally {
      isRenaming = false;
    }
  }

  return () => {
    // Two rows with one key: that cannot be drawn.
    const rows = saved.isBroken ? ["a", "a"] : ["a"];
    return [
      ui.textField("Tag", saved.tag, (typed) => {
        saved.tag = typed;
        changed += 1;
      }),
      ui.button(
        `Write ${changed} tags`,
        () => {
          saved.written = saved.tag;
        },
        { key: "write" },
      ),
      ui.button(`Forget ${changed} tags`, () => {
        saved.written = "";
      }),
      ui.textField(`Pattern for ${changed} tags`, saved.written, (typed) => {
        saved.written = typed;
      }),
      ui.button(isRenaming ? "Renaming" : "Rename", rename),
      ui.button("Break", () => {
        saved.isBroken = true;
      }),
      ui.table("Rows", rows, { rowKey: (row) => row, columns: [{ title: "Name", value: (row) => row }] }),
    ];
  };
});
