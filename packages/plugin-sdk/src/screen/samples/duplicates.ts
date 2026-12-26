import { type ScreenItem, screen } from "../screen.ts";
import { ui } from "../ui.ts";

interface Copy {
  /** `fileKey(path)`, made by the task that found it. */
  readonly key: string;
  readonly path: ScreenItem["path"];
  readonly name: string;
  readonly folder: string;
}

/** Files with the same content. Until the user has chosen one to keep, nothing happens to a group. */
interface Group {
  readonly id: string;
  readonly size: string;
  readonly copies: readonly Copy[];
  kept?: string | undefined;
}

type Shown = "open" | "chosen" | "all";

/** A long list to review: how much there is of each kind, details beside the list, the main button always in sight. */
export const duplicates = screen(async ({ files, kv, runTask, showFile }) => {
  let groups: Group[] = await kv.get("groups", []);
  let shown: Shown = "open";
  let current: Group | undefined;
  let isOpen = false;

  const open = () => groups.filter(({ kept }) => kept === undefined);
  const chosen = () => groups.filter(({ kept }) => kept !== undefined);
  const lists = { open, chosen, all: () => groups };

  async function find() {
    await runTask("duplicates.find", { files }, "Looking for duplicates");
    groups = await kv.get("groups", []);
    current = undefined;
  }

  function keep(group: Group, copy: Copy) {
    group.kept = copy.key;
    current = open()[0] ?? group;
  }

  const details = (group: Group) => ({
    title: `${group.copies.length} copies, ${group.size}`,
    open: isOpen,
    onClose: () => {
      isOpen = false;
    },
    parts: ui.step(group.id, [
      ui.cards(
        "Which one stays?",
        group.copies.map((copy) => ({
          key: copy.key,
          title: copy.name,
          subtitle: copy.folder,
          selected: copy.key === group.kept,
          onOpen: () => keep(group, copy),
        })),
      ),
      ui.button("Show the first", () => group.copies[0] && showFile(group.copies[0].path)),
    ]),
  });

  return () => [
    ui.toolbar([
      ui.filter(
        "Show",
        shown,
        {
          open: { label: "To check", count: open().length, tone: "warning" },
          chosen: { label: "Chosen", count: chosen().length },
          all: { label: "All", count: groups.length },
        },
        (choice) => {
          shown = choice;
        },
      ),
      ui.button("Look again", find, { rare: true }),
    ]),
    ui.split(
      [
        ui.table("Files with copies", lists[shown](), {
          rowKey: (group) => group.id,
          cursor: current?.id,
          onCursor: (group) => {
            current = group;
          },
          onOpen: (group) => {
            current = group;
            isOpen = true;
          },
          columns: [
            { title: "Name", value: (group) => group.copies[0]?.name, width: "wide" },
            { title: "Copies", kind: "number", value: (group) => group.copies.length, narrow: "below" },
            { title: "Size", value: (group) => group.size, width: "fit", narrow: "hide" },
          ],
          empty: { title: "Nothing to check", actions: [ui.button("Look for copies", find)] },
        }),
      ],
      current && details(current),
      { empty: "Choose a file to see its copies." },
    ),
    ui.footer([
      ui.text(`${chosen().length} of ${groups.length} chosen`),
      ui.button(
        "Remove the others",
        () => runTask("duplicates.remove", { groups: chosen() }, "Removing copies"),
        {
          style: "primary",
          disabled: chosen().length === 0,
        },
      ),
    ]),
  ];
});
