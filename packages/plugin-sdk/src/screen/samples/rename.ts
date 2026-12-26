import { type ScreenItem, screen } from "../screen.ts";
import { ui } from "../ui.ts";

interface Row {
  readonly file: ScreenItem;
  typedName?: string;
}

/** A batch rename: a column that is computed, a mark where two files would have one name, a question before it runs. */
export const rename = screen(({ files = [], runTask, close }) => {
  let pattern = "{name}";
  let rows: Row[] = files.map((file) => ({ file }));

  const newName = ({ typedName, file }: Row) => typedName ?? pattern.replace("{name}", file.displayName);

  async function run() {
    const names = rows.map((row) => ({ path: row.file.path, name: newName(row) }));
    await runTask("rename.run", { names }, "Renaming");
    await close();
  }

  return () => {
    const count = new Map<string, number>();
    for (const name of rows.map(newName)) count.set(name, (count.get(name) ?? 0) + 1);
    const isTwice = (row: Row) => (count.get(newName(row)) ?? 0) > 1;
    return [
      ui.textField(
        "Pattern",
        pattern,
        (typed) => {
          pattern = typed;
        },
        { info: "{name} is the old name" },
      ),
      ui.table("Files", rows, {
        rowKey: (row) => row.file.key,
        columns: [
          { title: "Old name", value: (row) => row.file.displayName },
          {
            title: "New name",
            value: (row) => ({
              text: newName(row),
              error: isTwice(row) ? "Two files would have this name" : undefined,
            }),
            onEdit: (row, typed) => {
              if (typed.includes("/")) throw new Error("A name has no slash");
              row.typedName = typed;
            },
          },
        ],
        actions: (row) => [
          ui.button("Skip", () => {
            rows = rows.filter((one) => one.file.key !== row.file.key);
          }),
        ],
      }),
      ui.button("Rename", run, {
        style: "primary",
        disabled: count.size < rows.length,
        confirm: `Rename ${rows.length} files?`,
      }),
    ];
  };
});
