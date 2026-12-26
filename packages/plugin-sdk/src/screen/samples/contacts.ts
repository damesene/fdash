import { screen } from "../screen.ts";
import { ui } from "../ui.ts";

interface Contact {
  readonly id: string;
  readonly team: string;
  /** Read from the directory: the name cannot be changed here. */
  readonly isListed: boolean;
  name: string;
  phone: string;
}

/** A table worked in like a spreadsheet: rows in groups, selected as in a file list, one step back for every change. */
export const contacts = screen(async ({ kv, close }) => {
  let all: Contact[] = await kv.get("contacts", []);
  let selected = new Set<string>();
  /** In a narrow tab the details cover the table, so selecting alone does not open them. */
  let isOpen = false;
  const folded = new Set<string>();
  const before: Contact[][] = [];
  let last = structuredClone(all);

  const chosen = () => all.filter(({ id }) => selected.has(id));
  const teams = () => [...new Set(all.map(({ team }) => team))];

  async function changed() {
    before.push(last);
    last = structuredClone(all);
    await kv.set("contacts", all);
  }

  async function undo() {
    all = before.pop() ?? all;
    last = structuredClone(all);
    await kv.set("contacts", all);
  }

  async function remove() {
    all = all.filter(({ id }) => !selected.has(id));
    selected = new Set();
    await changed();
  }

  /** The phones of the selected contacts, each once. */
  const phones = () => [...new Set(chosen().map(({ phone }) => phone))];

  return () => [
    ui.toolbar([
      ui.button("Undo", undo, { shortcut: "undo", disabled: before.length === 0 }),
      ui.button("Done", close, { shortcut: "done" }),
    ]),
    ui.split(
      [
        ui.table(
          "Contacts",
          {
            groups: teams().map((team) => {
              const rows = all.filter((contact) => contact.team === team);
              return {
                key: team,
                title: team,
                info: `${rows.length}`,
                rows,
                collapsed: folded.has(team),
                onCollapse: (isFolded) => void (isFolded ? folded.add(team) : folded.delete(team)),
              };
            }),
          },
          {
            rowKey: ({ id }) => id,
            selection: "rows",
            selected: ({ id }) => selected.has(id),
            onSelect: (rows, isSelected) => {
              for (const { id } of rows) isSelected ? selected.add(id) : selected.delete(id);
            },
            menu: [
              ui.button("Change together", () => {
                isOpen = true;
              }),
              ui.button(`Remove ${selected.size}`, remove, { style: "danger" }),
            ],
            onEdited: changed,
            columns: [
              {
                title: "Name",
                value: ({ name }) => name,
                sort: true,
                editable: ({ isListed }) => !isListed,
                onEdit: (contact, typed) => {
                  if (typed === "") throw new Error("A contact needs a name");
                  contact.name = typed;
                },
              },
              {
                title: "Phone",
                value: ({ phone }) => phone,
                suggestions: ["none"],
                onEdit: (contact, typed) => {
                  contact.phone = typed;
                },
              },
            ],
          },
        ),
      ],
      selected.size > 0 && {
        key: [...selected],
        title: `${selected.size} selected`,
        parts: [
          ui.textField(
            "Phone",
            phones().length > 1 ? "" : (phones()[0] ?? ""),
            async (typed) => {
              for (const contact of chosen()) contact.phone = typed;
              await changed();
            },
            { mixed: phones().length > 1 },
          ),
        ],
        open: isOpen,
        onClose: () => {
          isOpen = false;
        },
      },
    ),
  ];
});
