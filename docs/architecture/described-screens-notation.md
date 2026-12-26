# How a plugin writes a described screen: the notations compared

Part of the [architecture overview](../architecture.md); the result is in [Described screens](described-screens.md) and, for
authors, in [Writing fdash plugins](../plugins.md). This file keeps why the notation is as it is (ADR-0050).

The notation was designed before the wire format, from the author's side. Three screens are written whole in
each notation: a small form; a long editable table with a filter, row actions and a task; a flow in steps that loads
and can fail. All of them would run on the same runtime, so only the writing differs.

**The model is one for all languages, and so are the wire format and its behaviour:** a state, a view derived from it, handlers at their
elements, what survives a restart. The spelling is that of each language.

## What the notation has to give

1. The smallest useful screen has about ten lines, without ids, registration or messages.
2. The author changes values. Patches, versions and subscriptions do not exist for them. A handler stands at its element, gets
   typed values, and shows by itself that it works or failed.
3. TypeScript infers all: a misspelt field or property does not compile, and nobody writes a cast or a generic.
4. A screen splits into functions, is tested without a browser, and an error names the author's line.
5. One obvious way for each thing, and defaults that look right.
6. For a long list the author gives the list; what is on the screen is our matter.
7. An author in Rust gets the same model over the same wire format.
8. Nothing assumes HTML, CSS or a browser.
9. It resembles what authors know. A name or a habit of our own needs a reason.

## What exists already, and what is taken from it

Read on 2026-12-25 in the documentation linked here, unless a row says otherwise.

| Prior art                                                                          | What it does                                                                                                                                       | Taken                                                                                                                                      | Different here, and why                                                                                                                                                                                       |
| ---------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Mithril](https://mithril.js.org/autoredraw.html)                                  | Components may be closures with plain variables. It draws again after each event handler, and once more when the promise a handler answers is done | **The model of (a)**: plain variables, handlers that just change them, drawing again by itself, `redraw()` for the rest                    | It also draws after each answer a handler waits for from fdash, so progress shows in the middle of a handler. Mithril draws only at its beginning and end                                                     |
| [Remix component](https://github.com/remix-run/remix/tree/main/packages/component) | An outer function runs once and holds the state in variables; it answers the function that draws                                                   | The same shape: set up once, answer the view                                                                                               | Remix wants `handle.update()` after each change. It is easy to forget, and a plugin has so few sources of change that we know them all                                                                        |
| [Raycast](https://developers.raycast.com/api-reference/user-interface/form)        | Extensions written in React, drawn natively: lists, forms, actions. **The nearest relative**: few elements, no styling                             | The kinds of elements, `value` with `onChange`, `error` and `info` of a field, actions of a list item, sections, loading drawn by the host | Its form items need an `id` that the author writes, and unsent input is kept as drafts; here ids come from the place, and `savedState` keeps what the author puts there. Hooks and JSX are not taken: see (b) |
| [Slack Block Kit](https://docs.slack.dev/block-kit/)                               | A screen is JSON; each interactive part has an `action_id`, which the app looks up                                                                 | The wire format is such data. `style: "primary"` and `"danger"` of a button                                                                | Ids are made by the SDK and never seen, because looking them up by hand is the tiring part                                                                                                                    |
| Adaptive Cards (not read again, the page was gone)                                 | JSON like Slack's, drawn by each host in its own look                                                                                              | `facts` for names with values; "the host decides the look"                                                                                 | As Slack                                                                                                                                                                                                      |
| [SwiftUI](https://developer.apple.com/documentation/swiftui/table)                 | `Button("Save") { }`, `Table(people) { TableColumn("Given Name", value: \.givenName) }`                                                            | The order **label, value, handler**, and a table from the author's own rows with a title and a value for each column                       | A binding (`$name`) has no equal in TypeScript, so there are a value and a handler                                                                                                                            |
| [Jetpack Compose](https://developer.android.com/develop/ui/compose/state)          | `value` with `onValueChange`; `rememberSaveable` survives the end of the process                                                                   | `savedState`, which survives the end of the plugin's process                                                                               | `remember` is not needed, as the outer function runs once                                                                                                                                                     |
| [React Native](https://reactnative.dev/docs/button)                                | React for screens that are not HTML                                                                                                                | `onPress`, `disabled`                                                                                                                      |                                                                                                                                                                                                               |
| [Elm](https://guide.elm-lang.org/architecture/text_fields)                         | Model, messages, `update`, `view`                                                                                                                  | The view is a pure function of the state. The wire works so: messages to the plugin, a new screen back                                     | A message type and a branch for every button is what the author should be spared                                                                                                                              |
| [Streamlit](https://docs.streamlit.io/develop/concepts/architecture/fragments)     | The script is the screen; it runs from top to bottom after each interaction                                                                        | The wish: ten lines are a tool                                                                                                             | Running all again loses plain variables, so it needs `session_state` and keys, and a slow line slows everything                                                                                               |
| [VS Code tree views](https://code.visualstudio.com/api/extension-guides/tree-view) | The view is declared in the manifest by id, the code provides its data, the editor draws it                                                        | Declared in the manifest, so fdash can offer it without starting the plugin; a text for the empty view                                     | `onDidChangeTreeData` has to be fired by hand                                                                                                                                                                 |
| [Shopify remote-dom](https://github.com/Shopify/remote-dom)                        | A sandbox changes an invisible DOM; the changes go to the host, which draws them with its own components from an allowlist                         | The split: elements and changes go over, functions stay on their side; only known elements are drawn                                       | No DOM: a plugin in Rust and a native app would have to imitate it                                                                                                                                            |
| [Retool](https://docs.retool.com/apps/concepts/components)                         | Components by name, with values read as `{{ textInput1.value }}`                                                                                   | Nothing. A language inside texts is what (c) leads to                                                                                      |                                                                                                                                                                                                               |
| Solid, GPUI, egui (known, not read again)                                          | Solid runs a component once; GPUI gives a handler the state as `&mut` and a context                                                                | Running once; the shape of the Rust side                                                                                                   | Signals are a concept to learn, for a speed that does not matter here                                                                                                                                         |

So nothing here is new: it is **a Mithril or Remix component with the elements of Raycast and the call order of SwiftUI**. Our own are
only names that belong to fdash (`startTask`, `kv`, as everywhere in the SDK) and `snippets`.

## (a) Functions: values and a view (chosen)

`screen` gets a function that runs once when a screen opens. Its local variables are the state. It answers the view, a
function that says what the screen shows now. It runs again after everything that happened.

The four screens are the files in `packages/plugin-sdk/src/screen/samples/`, without their imports
(`import { screen, ui } from "@fdash-app/plugin-sdk/screen";`).

### Small form

```ts
export const greeting = screen(async ({ kv }) => {
  let name = await kv.get("name", "");
  return () => [
    ui.textField("Your name", name, (typed) => {
      name = typed;
    }),
    ui.button("Save", () => kv.set("name", name), { style: "primary" }),
  ];
});
```

Until the first function has answered, fdash says that the screen loads; when it throws, fdash shows why, with Retry.
While `kv.set` runs the button is busy, and a failure is shown at it. The second argument of `kv.get` is what counts when
nothing is stored or it has another type, and it gives `name` its type.

### Table

```ts
export interface Track {
  readonly path: string;
  artist: string;
  title: string;
  year?: number | undefined;
}

export const tags = screen(({ files, kv, startTask, runTask }) => {
  let tracks: Track[] = [];
  let wanted = "";
  let reading: ScreenTask | undefined;

  async function read() {
    reading = await startTask("tags.read", { files }, "Reading tags");
    await reading.done;
    tracks = await kv.get("tracks", tracks);
  }

  return () => [
    ui.toolbar([
      ui.textField("Filter", wanted, (typed) => {
        wanted = typed;
      }),
      ui.button("Read again", read),
      ui.button("Write tags", () => runTask("tags.write", { tracks }, "Writing tags"), {
        style: "primary",
        disabled: tracks.length === 0,
      }),
    ]),
    reading && ui.progress(reading),
    ui.table(
      "Tracks",
      tracks.filter(({ title }) => title.includes(wanted)),
      {
        rowKey: (track) => track.path,
        columns: [
          {
            title: "Artist",
            value: (track) => track.artist,
            onEdit: (track, typed) => {
              track.artist = typed;
            },
          },
          {
            title: "Title",
            value: (track) => track.title,
            onEdit: (track, typed) => {
              track.title = typed;
            },
          },
          {
            title: "Year",
            kind: "number",
            min: 0,
            value: (track) => track.year,
            onEdit: (track, typed) => {
              track.year = typed;
            },
          },
        ],
        actions: (track) => [
          ui.button("Remove", () => {
            tracks = tracks.filter((one) => one.path !== track.path);
          }),
        ],
        empty: "Read the files to see their tags.",
      },
    ),
  ];
});
```

An emptied year is `undefined`. With `required: true` the cell refuses to be empty and `typed` is a `number`.

### Flow in steps

```ts
type Step = "source" | "check" | "import";

export const importer = screen(async ({ kv, savedState, runTask, startTask, followTask, close }) => {
  const saved = savedState({ step: "source" as Step, address: "", job: "" });
  const loadFound = () => kv.get<string[]>(`found/${saved.address}`, []);
  let found = await loadFound();
  let importing = saved.job === "" ? undefined : followTask(saved.job, "Importing");

  async function look() {
    await runTask("import.look", { address: saved.address }, "Looking at the source");
    found = await loadFound();
    saved.step = "check";
  }

  async function bring() {
    importing = await startTask("import.bring", { address: saved.address }, "Importing");
    saved.job = importing.jobId;
    saved.step = "import";
  }

  const views = {
    source: () => [
      ui.textField("Address", saved.address, (typed) => {
        saved.address = typed;
      }),
      ui.button("Next", look, { style: "primary", disabled: saved.address === "" }),
    ],
    check: () => [
      ui.text(`${found.length} albums were found.`),
      ui.button("Back", () => {
        saved.step = "source";
      }),
      ui.button("Import", bring, { style: "primary", disabled: found.length === 0 }),
    ],
    import: () => [
      importing && ui.progress(importing),
      importing?.status === "succeeded" && ui.text("All albums are here."),
      // One that fdash does not know any more may have ended well: look first, before anything is imported twice.
      importing?.status === "unknown" && ui.button("Look again", look),
      (importing?.status === "failed" || importing?.status === "cancelled") && ui.button("Try again", bring),
      ui.button("Close", close, { style: "primary", disabled: importing?.isRunning }),
    ],
  };
  return () => ui.step(saved.step, views[saved.step]());
});
```

"Next" is busy while the task runs. When it fails, the step and the address stay, and the reason stands at the button. After a
restart of the plugin the screen opens at the same step with the same address, and goes on to show the import, which is a job of
fdash and did not end. `ui.step` makes the elements of each step their own: see "The traps".

### Batch rename

A column that is computed, a mark where two files would have one name, a rule for one cell, a question before it runs.

```ts
interface Row {
  readonly file: ScreenItem;
  typedName?: string;
}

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
```

### A test

```ts
const page = await openScreen(greeting);
await page.type("Your name", "Ada");
await page.press("Save");
expect(page.kv.get("name")).toBe("Ada");
```

## (b) JSX without React (second)

The same runtime and the same variables; `tsx` compiles to the builders of (a). It is what an author of a Raycast extension knows best.

```tsx
/** @jsxImportSource @fdash-app/plugin-sdk */
import { Button, screen, TextField } from "@fdash-app/plugin-sdk/screen";

export const greeting = screen(async ({ kv }) => {
  let name = await kv.get("name", "");
  return () => (
    <>
      <TextField
        label="Your name"
        value={name}
        onChange={(typed) => {
          name = typed;
        }}
      />
      <Button label="Save" style="primary" onPress={() => kv.set("name", name)} />
    </>
  );
});
```

```tsx
interface Track {
  path: string;
  artist: string;
  title: string;
  year: number;
}

export const tags = screen(({ files, kv, startTask }) => {
  let tracks: Track[] = [];
  let wanted = "";
  let reading: ScreenTask | undefined;

  async function read() {
    reading = await startTask("tags.read", { files }, "Reading tags");
    await reading.done;
    tracks = await kv.get("tracks", tracks);
  }

  return () => (
    <>
      <Toolbar>
        <TextField
          label="Filter"
          value={wanted}
          onChange={(typed) => {
            wanted = typed;
          }}
        />
        <Button label="Read again" onPress={read} />
        <Button
          label="Write tags"
          style="primary"
          disabled={tracks.length === 0}
          onPress={() => startTask("tags.write", { tracks })}
        />
      </Toolbar>
      {reading && <Progress of={reading} />}
      <Table
        label="Tracks"
        rows={tracks.filter(({ title }) => title.includes(wanted))}
        rowKey={(track) => track.path}
        columns={[
          {
            title: "Artist",
            value: (track) => track.artist,
            onEdit: (track, typed) => {
              track.artist = typed;
            },
          },
          {
            title: "Title",
            value: (track) => track.title,
            onEdit: (track, typed) => {
              track.title = typed;
            },
          },
          {
            title: "Year",
            kind: "number",
            value: (track) => track.year,
            onEdit: (track, typed) => {
              track.year = typed;
            },
          },
        ]}
        actions={(track) => (
          <Button
            label="Remove"
            onPress={() => {
              tracks = tracks.filter((one) => one !== track);
            }}
          />
        )}
        empty="Read the files to see their tags."
      />
    </>
  );
});
```

```tsx
export const importer = screen(({ kv, startTask, close }) => {
  let step: "source" | "check" | "done" = "source";
  let address = "";
  let found: string[] = [];

  async function look() {
    const task = await startTask("import.look", { address }, "Looking at the source");
    await task.done;
    found = await kv.get("found", found);
    step = "check";
  }
  async function bring() {
    const task = await startTask("import.bring", { found }, "Importing");
    await task.done;
    step = "done";
  }

  const views = {
    source: () => (
      <>
        <TextField
          label="Address"
          value={address}
          onChange={(typed) => {
            address = typed;
          }}
        />
        <Button label="Next" style="primary" disabled={address === ""} onPress={look} />
      </>
    ),
    check: () => (
      <>
        <Text>{`${found.length} albums were found.`}</Text>
        <Button
          label="Back"
          onPress={() => {
            step = "source";
          }}
        />
        <Button label="Import" style="primary" onPress={bring} />
      </>
    ),
    done: () => (
      <>
        <Banner tone="success">All albums are here.</Banner>
        <Button label="Close" style="primary" onPress={close} />
      </>
    ),
  };
  return () => views[step]();
});
```

Nested parts read a little better than arrays, and named properties explain themselves. Against it:

- TypeScript gives every JSX expression one type. "Only buttons may be here" cannot be checked, neither can what a function answers;
  (a) checks both.
- It promises React. Authors will write `useState` and `useEffect`, and will expect a copy of the state in each drawing, which is
  just what this model does not have.
- The heart of a tool, the table, is an object with functions in both notations. JSX helps only around it.
- It needs a setting of the compiler, and of every tool that reads the file. A plugin's server code needs none today.

It can be added later over the same builders without a change of the API. Two ways to write one thing are not worth it now.

## (c) Data with named actions

The screen is data, the handlers stand apart under names, as in Slack. This is nearly what goes over the wire.

```ts
export const greeting = defineScreen({
  state: { name: "" },
  load: async ({ kv }) => ({ name: await kv.get("name", "") }),
  view: [
    { type: "textField", label: "Your name", bind: "name" },
    { type: "button", label: "Save", action: "save", style: "primary" },
  ],
  actions: {
    save: ({ state, kv }) => kv.set("name", state.name),
  },
});
```

```ts
interface Track {
  path: string;
  artist: string;
  title: string;
  year: number;
}

export const tags = defineScreen({
  state: { tracks: [] as Track[], wanted: "", reading: undefined as ScreenTask | undefined },
  view: [
    {
      type: "toolbar",
      children: [
        { type: "textField", label: "Filter", bind: "wanted" },
        { type: "button", label: "Read again", action: "read" },
        { type: "button", label: "Write tags", action: "write", style: "primary", disabledWhen: "noTracks" },
      ],
    },
    { type: "progress", of: "reading" },
    {
      type: "table",
      label: "Tracks",
      rows: "shown",
      key: "path",
      columns: [
        { field: "artist", title: "Artist", onEdit: "edit" },
        { field: "title", title: "Title", onEdit: "edit" },
        { field: "year", title: "Year", onEdit: "edit" },
      ],
      rowActions: [{ label: "Remove", action: "remove" }],
      empty: "Read the files to see their tags.",
    },
  ],
  derived: {
    shown: ({ tracks, wanted }) => tracks.filter(({ title }) => title.includes(wanted)),
    noTracks: ({ tracks }) => tracks.length === 0,
  },
  actions: {
    async read({ state, files, startTask, kv }) {
      state.reading = await startTask("tags.read", { files }, "Reading tags");
      await state.reading.done;
      state.tracks = await kv.get("tracks", state.tracks);
    },
    write: ({ state, startTask }) => startTask("tags.write", { tracks: state.tracks }),
    edit: (_, { row, field, typed }) => {
      row[field] = field === "year" ? Number(typed) : typed;
    },
    remove: ({ state }, { row }) => {
      state.tracks = state.tracks.filter((one) => one !== row);
    },
  },
});
```

```ts
export const importer = defineScreen({
  state: { step: "source" as "source" | "check" | "done", address: "", found: [] as string[] },
  steps: {
    source: [
      { type: "textField", label: "Address", bind: "address" },
      { type: "button", label: "Next", action: "look", style: "primary", disabledWhen: "noAddress" },
    ],
    check: [
      { type: "text", text: "{count} albums were found." },
      { type: "button", label: "Back", action: "back" },
      { type: "button", label: "Import", action: "bring", style: "primary" },
    ],
    done: [
      { type: "banner", tone: "success", text: "All albums are here." },
      { type: "button", label: "Close", action: "close", style: "primary" },
    ],
  },
  derived: {
    noAddress: ({ address }) => address === "",
    count: ({ found }) => found.length,
  },
  actions: {
    async look({ state, startTask, kv }) {
      const task = await startTask("import.look", { address: state.address }, "Looking at the source");
      await task.done;
      state.found = await kv.get("found", state.found);
      state.step = "check";
    },
    back: ({ state }) => {
      state.step = "source";
    },
    async bring({ state, startTask }) {
      const task = await startTask("import.bring", { found: state.found }, "Importing");
      await task.done;
      state.step = "done";
    },
    close: ({ close }) => close(),
  },
});
```

fdash could check it without running it. But every condition needs a name (`disabledWhen`, `derived`), so a small language
grows inside the data; one reads up and down between `view`, `derived` and `actions`; and TypeScript checks the names only with
types so deep that nobody can read their errors. It is a wire format, not a way to write.

## (d) A class

Looked at because a Rust author writes nearly this: fields are the state, methods the handlers.

```ts
export class Greeting extends Screen {
  name = "";
  async open() {
    this.name = await this.kv.get("name", "");
  }
  save = () => this.kv.set("name", this.name);
  view() {
    return [
      ui.textField("Your name", this.name, (typed) => {
        this.name = typed;
      }),
      ui.button("Save", this.save, { style: "primary" }),
    ];
  }
}
```

It is (a) with `this` before each name, and with the trap of a method that loses it (`ui.button("Save", this.save)` works only for
an arrow function). (a) does not forbid it: a large screen may keep its state in a class of its own and read it in the view.

## The same in Rust

`spikes/described-screens-rust` holds the samples in Rust with as much of an SDK as they need. It compiles, also for
`wasm32-unknown-unknown`, and its test replays the sessions in `packages/contracts/screens/sessions/`: **the same messages lead to
the same updates, value for value, as in TypeScript**. The sessions hold a double press, a disabled button, a late press on a step that
is gone, a label that changes between an edit and a press and while its handler works, a refused cell, a failing task, a view that fails and
restarts. The spike does not prove: a component that runs in fdash (its host functions are imitated), sorting, windows of rows,
selection and a `savedState` that is too large.

### Small form in Rust

```rust
pub struct Greeting {
    name: String,
}

impl Screen for Greeting {
    async fn open(cx: AsyncCx<Self>) -> Result<Self> {
        Ok(Self {
            name: cx.kv().get("name").await?.unwrap_or_default(),
        })
    }

    fn view(&self, ui: Ui<Self>) -> Vec<Part<'_, Self>> {
        vec![
            ui.text_field("Your name", &self.name, |this, typed, _| this.name = typed)
                .into(),
            ui.button("Save", Self::save).primary().into(),
        ]
    }
}

impl Greeting {
    fn save(&mut self, cx: &Cx<Self>) -> Work {
        let name = self.name.clone();
        cx.work(async move |cx| cx.kv().set("name", &name).await)
    }
}
```

### Table in Rust

```rust
#[derive(Serialize, Deserialize)]
struct Track {
    path: String,
    artist: String,
    title: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    year: Option<u32>,
}

pub struct Tags {
    files: Vec<File>,
    tracks: Vec<Track>,
    wanted: String,
    reading: Option<Task>,
}

impl Screen for Tags {
    async fn open(cx: AsyncCx<Self>) -> Result<Self> {
        Ok(Self {
            files: cx.files(),
            tracks: vec![],
            wanted: String::new(),
            reading: None,
        })
    }

    fn view(&self, ui: Ui<Self>) -> Vec<Part<'_, Self>> {
        let shown = self
            .tracks
            .iter()
            .filter(|track| track.title.contains(&self.wanted));
        vec![
            ui.toolbar(vec![
                ui.text_field("Filter", &self.wanted, |this, typed, _| this.wanted = typed)
                    .into(),
                ui.button("Read again", Self::read).into(),
                ui.button("Write tags", Self::write)
                    .primary()
                    .disabled(self.tracks.is_empty())
                    .into(),
            ]),
            self.reading.as_ref().map(|task| ui.progress(task)).into(),
            ui.table("Tracks", shown, |track| &track.path)
                .editable(
                    "Artist",
                    |track| &track.artist,
                    |this, path, typed, _| {
                        if let Some(track) = this.track(path) {
                            track.artist = typed;
                        }
                    },
                )
                .editable(
                    "Title",
                    |track| &track.title,
                    |this, path, typed, _| {
                        if let Some(track) = this.track(path) {
                            track.title = typed;
                        }
                    },
                )
                .editable(
                    "Year",
                    |track| track.year,
                    |this, path, typed, _| {
                        if let Some(track) = this.track(path) {
                            track.year = typed;
                        }
                    },
                )
                .actions(|ui, track| {
                    let path = track.path.clone();
                    vec![ui.button("Remove", move |this, _| {
                        this.tracks.retain(|one| one.path != path)
                    })]
                })
                .empty("Read the files to see their tags.")
                .into(),
        ]
    }
}

impl Tags {
    fn track(&mut self, path: &str) -> Option<&mut Track> {
        self.tracks.iter_mut().find(|track| track.path == path)
    }

    fn read(&mut self, cx: &Cx<Self>) -> Work {
        let input = json!({ "files": self.files });
        cx.work(async move |cx| {
            let task = cx.start_task("tags.read", input, "Reading tags").await?;
            cx.update(|this| this.reading = Some(task.clone()));
            task.done().await?;
            let tracks = cx.kv().get("tracks").await?.unwrap_or_default();
            cx.update(|this| this.tracks = tracks);
            Ok(())
        })
    }

    fn write(&mut self, cx: &Cx<Self>) -> Work {
        let input = json!({ "tracks": self.tracks });
        cx.work(async move |cx| cx.run_task("tags.write", input, "Writing tags").await)
    }
}
```

The type of the value is the type of what is typed: a column of `Option<u32>` is one of numbers that may be empty, one of `u32` refuses to be,
and a handler that wants a text there does not compile.

### Flow in steps in Rust

```rust
#[derive(Clone, Copy, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Step {
    #[default]
    Source,
    Check,
    Import,
}

/// What is there again after a restart of the plugin or of fdash.
#[derive(Default, Serialize, Deserialize)]
struct Saved {
    step: Step,
    address: String,
    job: String,
}

pub struct Importer {
    saved: Saved,
    found: Vec<String>,
    importing: Option<Task>,
}

impl Screen for Importer {
    async fn open(cx: AsyncCx<Self>) -> Result<Self> {
        let saved = cx.saved_or(Saved::default());
        let is_importing = !saved.job.is_empty();
        Ok(Self {
            found: found(&cx, &saved.address).await?,
            importing: is_importing.then(|| cx.follow_task(&saved.job, "Importing")),
            saved,
        })
    }

    fn saved(&self) -> Value {
        json!(self.saved)
    }

    fn view(&self, ui: Ui<Self>) -> Vec<Part<'_, Self>> {
        match self.saved.step {
            Step::Source => ui.step("source", self.source(ui)),
            Step::Check => ui.step("check", self.check(ui)),
            Step::Import => ui.step("import", self.import(ui)),
        }
    }
}

impl Importer {
    fn source(&self, ui: Ui<Self>) -> Vec<Part<'_, Self>> {
        let address = &self.saved.address;
        vec![
            ui.text_field("Address", address, |this, typed, _| {
                this.saved.address = typed
            })
            .into(),
            ui.button("Next", Self::look)
                .primary()
                .disabled(address.is_empty())
                .into(),
        ]
    }

    fn check(&self, ui: Ui<Self>) -> Vec<Part<'_, Self>> {
        let found = self.found.len();
        vec![
            ui.text(format!("{found} albums were found.")),
            ui.button("Back", |this, _| this.saved.step = Step::Source)
                .into(),
            ui.button("Import", Self::bring)
                .primary()
                .disabled(found == 0)
                .into(),
        ]
    }

    fn import(&self, ui: Ui<Self>) -> Vec<Part<'_, Self>> {
        let Some(task) = &self.importing else {
            return vec![];
        };
        let status = task.status();
        let has_failed = matches!(status.as_str(), "failed" | "cancelled");
        vec![
            ui.progress(task),
            (status == "succeeded")
                .then(|| ui.text("All albums are here."))
                .into(),
            // One that fdash does not know any more may have ended well: look first, before anything is imported twice.
            (status == "unknown")
                .then(|| ui.button("Look again", Self::look).into())
                .into(),
            has_failed
                .then(|| ui.button("Try again", Self::bring).into())
                .into(),
            ui.button("Close", |_, cx| cx.work(async |cx| cx.close().await))
                .primary()
                .disabled(task.is_running())
                .into(),
        ]
    }

    fn look(&mut self, cx: &Cx<Self>) -> Work {
        let address = self.saved.address.clone();
        cx.work(async move |cx| {
            let input = json!({ "address": address });
            cx.run_task("import.look", input, "Looking at the source")
                .await?;
            let found = found(&cx, &address).await?;
            cx.update(|this| (this.found, this.saved.step) = (found, Step::Check));
            Ok(())
        })
    }

    fn bring(&mut self, cx: &Cx<Self>) -> Work {
        let input = json!({ "address": self.saved.address });
        cx.work(async move |cx| {
            let task = cx.start_task("import.bring", input, "Importing").await?;
            cx.update(|this| {
                this.saved.job = task.job.clone();
                this.saved.step = Step::Import;
                this.importing = Some(task);
            });
            Ok(())
        })
    }
}

async fn found(cx: &AsyncCx<Importer>, address: &str) -> Result<Vec<String>> {
    let found = cx.kv().get(&format!("found/{address}")).await?;
    Ok(found.unwrap_or_default())
}
```

### Batch rename in Rust

```rust
struct Row {
    file: File,
    typed_name: Option<String>,
}

pub struct Rename {
    pattern: String,
    rows: Vec<Row>,
}

impl Screen for Rename {
    async fn open(cx: AsyncCx<Self>) -> Result<Self> {
        let rows = cx.files().into_iter().map(|file| Row {
            file,
            typed_name: None,
        });
        Ok(Self {
            pattern: "{name}".to_owned(),
            rows: rows.collect(),
        })
    }

    fn view(&self, ui: Ui<Self>) -> Vec<Part<'_, Self>> {
        let mut count = HashMap::new();
        for name in self.rows.iter().map(|row| self.new_name(row)) {
            *count.entry(name).or_insert(0) += 1;
        }
        let has_conflict = count.len() < self.rows.len();
        let is_twice = move |name: &String| count.get(name).is_some_and(|count| *count > 1);
        vec![
            ui.text_field("Pattern", &self.pattern, |this, typed, _| {
                this.pattern = typed
            })
            .info("{name} is the old name")
            .into(),
            ui.table("Files", &self.rows, |row| &row.file.key)
                .column("Old name", |row| &row.file.display_name)
                .editable(
                    "New name",
                    move |row| {
                        let name = self.new_name(row);
                        let error = is_twice(&name).then_some("Two files would have this name");
                        Cell::new(name).error(error)
                    },
                    Self::name,
                )
                .actions(|ui, row| {
                    let key = row.file.key.clone();
                    vec![ui.button("Skip", move |this, _| {
                        this.rows.retain(|one| one.file.key != key)
                    })]
                })
                .into(),
            ui.button("Rename", Self::run)
                .primary()
                .disabled(has_conflict)
                .confirm(&format!("Rename {} files?", self.rows.len()))
                .into(),
        ]
    }
}

impl Rename {
    fn new_name(&self, row: &Row) -> String {
        let made = || self.pattern.replacen("{name}", &row.file.display_name, 1);
        row.typed_name.clone().unwrap_or_else(made)
    }

    fn name(&mut self, key: &str, typed: String, _: &Cx<Self>) -> Result<()> {
        if typed.contains('/') {
            return Err(Error("A name has no slash".to_owned()));
        }
        if let Some(row) = self.rows.iter_mut().find(|row| row.file.key == key) {
            row.typed_name = Some(typed);
        }
        Ok(())
    }

    fn run(&mut self, cx: &Cx<Self>) -> Work {
        let names = self
            .rows
            .iter()
            .map(|row| json!({ "path": row.file.path, "name": self.new_name(row) }));
        let input = json!({ "names": names.collect::<Vec<_>>() });
        cx.work(async move |cx| {
            cx.run_task("rename.run", input, "Renaming").await?;
            cx.close().await
        })
    }
}
```

### Where Rust has to differ

| TypeScript                                 | Rust                                                                                                                                | Why                                                                                                                                                                                  |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| The state is the variables around the view | A struct; `this` in a handler is `&mut Self`                                                                                        | A closure in Rust cannot share a variable that another one changes                                                                                                                   |
| A handler may `await`                      | A handler is not asynchronous. It answers `cx.work(async move \|cx\| ...)` and changes the state later in `cx.update(\|this\| ...)` | `&mut Self` must not live across an `.await`, as other handlers run meanwhile. TypeScript has the same danger (a value read before the `await` is old after it), only nobody says so |
| A handler of a row gets the row            | It gets the key of the row; a button of a row takes a copy of it                                                                    | The row is borrowed from the state that the handler changes                                                                                                                          |
| `ui` is imported                           | `view` gets `ui: Ui<Self>`                                                                                                          | Otherwise the compiler does not know the type of `this` in the handlers, and each of them needs `\|this: &mut Self, ...\|`                                                           |
| Options are an object                      | Methods (`.primary()`), and `.into()` at the end of what has them                                                                   | Rust has no arguments with names. `.into()` is noise; `ui.toolbar` and `view` could take tuples or a macro, which costs worse messages of the compiler                               |

Work that belongs to no handler, such as what comes after a task followed since a restart, is `cx.spawn(async move |cx| ...)`; a failure
of it stands above the screen. `cx.saved_or(beginning)` is `savedState(beginning)`.

GPUI writes the first two in the same way (`cx.listener`, `cx.spawn` with `this.update`), so this is known in Rust. No macros are needed. The
view is evaluated at once, so its parts may borrow from the state, and 10,000 rows are not copied.

**Did the model have to change?** Not the state, the view or the wire. Three rules were made sharper by it: a handler runs until it waits for the
first time before the screen is drawn, so its calls go out with that drawing; rows, their buttons and columns are named by
key everywhere; and the kind of a number says whether it may be empty. Replaying the sessions also found a mistake in the TypeScript runtime:
the progress of a followed task was not drawn until the next message.

## Three things every author meets

**Numbers and what is wrong.** The kind is said once, and the handler only gets numbers. The user interface refuses "soon" or a number
out of `min` and `max` at the cell without asking the plugin; the SDK checks again. In Rust the type of what is typed says the kind.

```ts
{ title: "Year", kind: "number", min: 1900, max: 2100, value: (track) => track.year, onEdit: (track, typed) => { track.year = typed; } }
ui.numberField("Copies", copies, (typed) => { copies = typed; }, { min: 1 })
```

For rules of the author there is one way: **what a handler throws stands where the user did it**, at the button, the field or the cell, until the next
try. The value stays the old one; the text of the user stays in the field, marked as refused, until they change it or the value becomes
another one.

```ts
onEdit: (track, typed) => {
  if (typed === "") throw new Error("A track needs a title");
  track.title = typed;
};
```

A rule for the whole form, known while drawing, is the option `error` of the field.

**A task and its result.** `runTask` starts a task and waits for its end; the button is busy, the jobs bar shows the progress:

```ts
await runTask("import.look", { address }, "Looking at the source");
found = await kv.get("found", found);
```

`startTask` stays for a screen that shows progress and Cancel itself (`ui.progress(task)`). That the task answers its result, so that the
second line goes too, is left out on purpose: a task runs in another process and its results may have megabytes, so they
lie in the store (ADR-0045). It can be added later without a change of what is here.

**Danger and cancelling.** `ui.button("Delete", remove, { style: "danger", confirm: "Delete 3 files?" })` asks first, drawn by fdash
in its own way, and the handler runs only after a yes. A task is cancelled by the button that `ui.progress(task)` has, or by
`task.cancel()`; whoever waits for it gets the error "It was cancelled" at the button.

## Judgement

Lines are those of the first versions, before the review: the same screens in each notation, without imports, blank lines and the type
`Track`. The flow of (a) has grown since, because it survives a restart now.

|                                   | (a) functions             | (b) JSX                            | (c) data                                             | (d) class                         |
| --------------------------------- | ------------------------- | ---------------------------------- | ---------------------------------------------------- | --------------------------------- |
| Lines: form, table, steps         | 7, 28, 29                 | 9, 39, 38                          | 11, 33, 37                                           | 11, the others as (a) with `this` |
| Things to learn                   | `screen`, `ui`, a handler | the same, and that it is not React | `view`, `bind`, `derived`, `actions`, `disabledWhen` | the same as (a), `this`           |
| Names that must match by hand     | none                      | none                               | each action and condition                            | none                              |
| A misspelt property               | does not compile          | does not compile                   | only with deep types                                 | does not compile                  |
| Only buttons where buttons belong | checked                   | cannot be                          | checked                                              | checked                           |
| Split and reuse                   | functions                 | functions                          | names must not clash                                 | functions                         |
| Known from                        | Mithril, Remix, SwiftUI   | Raycast, React                     | Slack, Adaptive Cards                                | Rust, older toolkits              |

**Chosen: (a).** The order of the arguments is always the same: label or text, value or content, handler, options.

## Who owns a typed text

From the key press to the stored value a text has one owner at each moment, and only its owner may give it on or say that it is lost.
Nobody refuses a letter because the network or the plugin is slow.

1. **The user interface owns it from the key press on.** It has an address: the id of its element, which in the details of a split holds the `key`
   of their record. It shows in the field at once. An element outside the details never waits for anything but its own last text.
   The address is of the field that stood there at the key press: with another type, or with another label and no `key` of the author (`keyed`), the
   same id is another field. So the message names the drawing of the key press (`seen`), however long the text was kept back.
2. **In the details a text belongs to the record the user went to.** A step that may lead to another record is a press, a choice or a move of the
   cursor. A move and a choice name their row, so what is typed next is for that one. A press names none: what is typed next is for the
   record that shows, and when the press leads to another one (`details.record`) it is told, not stored there, as nobody can have meant a record
   they had not seen. After a press on the way to a row it is unclear for whom, so it is told too. While the plugin has not answered the last one, the details still show the record before it. What is typed there meanwhile is kept as what
   was done to the text (this put in at the end, all of it replaced), and is done to the same field of the record that the answer shows: the field
   with the same type and label, inside sections with the same titles. An undo takes the last edits out of the line; one that
   leads to a text that never stood there since does nothing, as it was typed for another record. Typing the same text again is no undo and counts. The browser keeps the undo of a
   field that goes on for the next record, so once that shows, an undo of what came along gives the field the text of its own record (`came-along.ts`), and a field that goes on
   without such a text forgets what it could undo (`use-typed-at.ts`). So does every field when another session goes on in it, after a crash of the plugin or a move to a window that did not take the tab, as that session does not know what came along. A text that waits after a press does not stand in the field of another record. Enter in a field (`submits`) belongs to its record too, and what is typed after it is for that record if it stays. What the user does after it waits behind it, so the plugin hears of everything in the order it was done.
3. **The plugin owns it with the message.** The SDK gives it to the element with that id. When that is gone, or is another one by now, it says so with
   the text (the banner `failure`).
4. **Until the answer the user interface keeps a copy.** Answered means that the handler has run up to its first `await`, and that the drawing after
   that came with the answer. A handler of a row that changes the details only later is a mistake of the author, and the log of the plugin says so. The answer settles it: the value of the plugin counts, or the text stays with the reason
   (`refused`). When the session ends without an answer (a crash, a restart, a computer that slept), the text goes back into the same field of the
   next session, once, also in another version of the plugin; if that field is not there, it is told. When the plugin is switched off, all that it had
   not stored is told, also what it refused.
5. **Lost is only what has no place any more**: the plugin took the record or the field away, the row that the user went to is gone, or the core did not take the
   message. Then fdash says so with the text (`view.notices`, or a message of fdash when the tab is closed), and it stays there until it is put away.
6. **Another window gets it whole.** A tab moves to another window only when the plugin has answered everything, so no text is on its way. Those that the plugin
   refused go along with their addresses, and the other window owns them. When the plugin does not answer within ten seconds, the tab stays.
7. **Closing gives it away first.** A tab that closes ends its session only after the plugin has answered what was typed, or after ten seconds. A page that goes away
   sends what is left at once, and asks the user before it goes while a text still waits for its record or the core cannot be reached.

**Known, and left so:** somebody who types on while a button such as "Done" or "Next" leads to another record is told what came before that record
shows, and what they type after it shows goes into it, as for anybody who types into what they see. The caret is in the same field all the time, so the
end of a word can land in the next record. Taking the focus away would lose the keys of those who mean the next record.

This is written down in `typed-texts.ts` (1, 4), `steps-ahead.ts` and `entered-field.ts` (2) and `screen-client.ts` (4, 6) of web-core, and in `screen-session.ts` of the SDK (3).
`tooling/screen-preview/src/typed-for-one-record.test.ts` types through everything with random steps and delays, and
`typing-on-a-slow-line.test.ts` beside it at the speed of people. A browser does the same in `e2e/desktop-described-screens-typing.spec.ts`.

## The traps, and what is done about them

- **Stale closures.** The trap of React, where each drawing has copies of the state. Here the variables live as long as the
  screen, and a handler reads them when it runs. What remains: a `const` made inside the view is of that drawing. Values that
  handlers read belong outside of it.
- **When the view runs again.** After every handler, and after every answer that came from the screen's own functions (`kv`,
  `startTask`, `after`). Only a timer or a promise made otherwise is not seen; for it there is `redraw()`, as in Mithril. `after(ms, run)`
  is a timer that is seen, and that ends with the screen.
- **A slow or impure view.** The view runs often, so it must only read. The runtime logs one
  that takes over 100 ms. Put what is expensive into a variable that a handler sets.
- **The process of a plugin ends** (a crash, a restart of fdash, an update). The variables are gone. `savedState({ step: "source" })`
  answers an object that fdash keeps with the tab: change its properties like any others, and the screen opens again with them.
  What is large belongs into `kv`. A handler that was at work ends there; it is never repeated, as nobody knows how far it came.
- **Work that must not run twice.** After a restart a screen knows only what is in `savedState`. `runTask` gives no id, so what it started is
  lost to the screen. For work that must not run twice use `startTask`, keep `task.jobId` in `savedState` (it is stored as soon as the
  task has started) and go on with `followTask`. A task that fdash does not know any more has the status `unknown`: it may have ended
  well, so look before you offer it again.
- **A state the view cannot draw.** While a view fails the last drawing stays with the reason above it, and the state is not saved. When a screen
  cannot open with what was saved, fdash offers to begin anew.
- **Two windows with one screen.** Each opened screen runs the function anew and has variables of its own. What they share is
  in `kv`, and the last one that writes wins. fdash does not tell a screen of a change in `kv`.
- **Large states.** `savedState` holds at most 16 KiB, written after a pause. The variables may hold 10,000 rows; only
  those in view are described and sent.
- **The user goes on while a handler waits.** Typing, ticks and other buttons work on, and their handlers run between the
  `await`s of the first one. The button of the waiting handler is busy and takes no second press. Read the values you need before the
  first `await`, or give the fields `disabled` while it runs.
- **What the plugin sets while the user types.** One rule: the user's text stays until the plugin has answered it, then the plugin's
  value counts, unless the answer says that the text was refused (`refused` on the wire). So an `onChange` may correct the text,
  one that throws leaves it, and it never jumps back to an older one.
- **Input meant for another element.** An element is known by its place. When "Next" is replaced by "Import" there, the second
  click of a double-click would import, and a late letter would go into the field of the next step. So everything the user does names the
  drawing they saw, and it does not count for an element whose type or label is another one since then. That is said: at the element, or
  above the screen when it is gone. Two steps that both have "Next" look alike to fdash: `ui.step(name, parts)` says that they are not.
- **A label that changes.** For the same reason a press on "Move 267 films" does not count when the answer to an edit made it "Move 266 films"
  meanwhile. Give a button or a field whose label holds a number, or anything else of the state, a `key`: then it stays itself
  whatever it says. fdash writes this into the log of the plugin when it had to drop something. A button at work stays busy at its place in any
  case, so it never runs twice.
- **A row held across an `await`.** A handler gets the row as it is in the newest drawing. When the rows are loaded again while it
  waits, that object is no longer in the list, and `one !== track` removes nothing. Compare by what names the row:
  `one.file.key !== row.file.key`. A path is an object and is compared by reference too; `file.key` (or `fileKey(path)`) is a text.
- **Rows without a lasting key.** A key says which row is which when the list changes. An index as the key moves ticks
  and an open editor to another row, so a key is asked for, a text or a number, and two rows with the same one are an error.
- **Elements that come and go.** An element is known by its place among its siblings, as in React; `false` and `undefined` keep a place.
  For parts made from a list give `key`, or the text a user is typing stays at the place and not with the part.

## Against what GPUI can draw

Compared with `docs/progress/gpui-elements.md` (branch `proto/gpui-desktop`, read in the sources of `gpui` 0.3.0 and
`gpui-component` 1.1.0, nothing run). All elements exist there or are moderate work. Its three demands:

- **Ids and keys.** Every element has an id, every row a key from its data.
- **The input owns its text.** The description does carry the value again after each change, but the layer of ours writes it into the input only
  when the plugin's answer differs from what the user has there. So `set_value`, which loses the undo history, is called only when the
  plugin wants another text.
- **Nothing called while drawing, nothing only a browser has.** Rows are data, pictures are names the core resolves to bytes, there are
  no colours, sizes or HTML.

A table there has one row height; two lines for all rows once one has a second line. A list of changes has to be
applied to a tree of ours first, as the interpreter does. Not described yet: dates, several values in one select, tabs, a row menu.

## The candidate between (a) and (d)

The review missed one: the state said once and handed to each function.

```ts
export const importer = screen({
  state: {
    step: "source" as Step,
    address: "",
    found: [] as string[],
    importing: undefined as ScreenTask | undefined,
  },
  async open(state, { kv }) {
    state.found = await kv.get(`found/${state.address}`, []);
  },
  view: (state, { runTask, kv }) => [
    ui.textField("Address", state.address, (typed) => {
      state.address = typed;
    }),
    ui.button("Next", () => look(state, { runTask, kv }), { style: "primary" }),
  ],
});
```

For it: the runtime sees the state, so it could compare it or show it in a tool for developers; and it is nearest to Rust. The second review built
it, in about ten lines over the same runtime with `save: ["step", "address", "job"]`, and its flow answered the recorded session as
(a) does. Its price:

- Functions beside the view (`look`, `bring`, `newName`) need the state and the context as arguments: 48 lines against 40 for the flow. This
  is the reason that decides.
- The state has to be a function (`state: () => ({ ... })`), or two opened screens share one object. That is easy to forget and shows late.
- What is saved and what is not lie in one object, where they look alike.
- The small form is one line longer.

The first version of this section said that each state needs casts; with an `interface` it does not. So (a) stays, with `savedState` for the part
that survives. Nothing is closed: `screen({ ... })` is a thin layer that can be added beside `screen(open)` later.

## Findings of the first review

An independent review read and ran the notation on 2026-12-26, first without knowing the reasoning. **Verdict: accept with changes**; (a) is the
right notation and its Rust form the same model. What it found, and what was done:

| #   | Finding                                                                                             | Done                                                                                                                                                        |
| --- | --------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | An element is its place, so a second click, a typed text or an old error reaches the wrong one      | All input names the drawing the user saw; another type or label makes another element; `ui.step` for a flow; what failed is forgotten with its element      |
| 2   | Columns and buttons of rows went by their index                                                     | They go by key, which is the title or label unless `key` is given; two alike are an error                                                                   |
| 3   | No sample survived a restart, and following a task that is unknown never ended                      | The flow saves its step, address and job; an unknown task ends with an error that says so; a state that is too large is said above the screen until it fits |
| 4   | A number could not be emptied                                                                       | Handlers get `number \| undefined`, with `required: true` a `number`                                                                                        |
| 5   | The Rust table could not say a computed cell, a button for some rows, or a column of numbers safely | `column` and `editable` take closures, texts of any kind and `Cell`; the type of the value is the type of what is typed; `actions` looks at the row         |
| 6   | The samples compared rows by reference                                                              | They compare by path, and the trap is named. No key as an extra argument: with the row there it would be a second way for the same                          |
| 7   | A failure disappeared by itself, an error of a cell stayed too long                                 | Only something the user does clears a failure; the error of a cell goes with its value                                                                      |
| 8   | Two rules for a refused text                                                                        | One rule, and `refused` on the wire                                                                                                                         |
| 9   | `() => save` compiled                                                                               | A handler answers nothing or a promise, and a test of the types says so                                                                                     |
| 10  | "Write tags" hid a failure                                                                          | It uses `runTask`                                                                                                                                           |
| 11  | Two rows with one key ended the screen, but only when both were in view                             | All keys are checked. A view that throws leaves the last drawing with the reason above it, and the variables live                                           |
| 12  | The runtime in Rust was looser than the one in TypeScript                                           | It checks the same, and the sessions hold these cases                                                                                                       |
| 13  | Names with two meanings, inner parts in public types                                                | `info` is a second line, `name` what a screen reader says; `onOpen` of a card; `banner(text, { tone })`; parts are opaque                                   |
| 14  | A sorted table is sorted again for each letter (16 ms for 10,000 rows)                              | Left as it is; it can be kept later without a change of the notation                                                                                        |

Left for later, as both reviews agree: a result of `runTask`, a question asked inside a handler, several saved states in one screen.

## Findings of the second review

The same reviewer read and ran the changed notation. **Verdict: accept with two changes before release**, N1 and N2. The notation is
settled with them.

| #    | Finding                                                                                                                                                          | Done                                                                                                                                           |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| N1   | A label is an identity, and labels change: "Write 1 tags" dropped an honest press without a word, and a button that renamed itself while working could run twice | With a `key` a part is itself whatever its label. A working button is busy at its place. What is dropped is said, and the log asks for a `key` |
| N2   | A path as `rowKey` is an object, so comparing it fails and its text depends on the order of properties                                                           | `rowKey` is a text or a number; fdash gives each file a `key`, the same text in both languages                                                 |
| N3   | "Try again" after an unknown task could import twice                                                                                                             | The status `unknown`; the sample offers "Look again"                                                                                           |
| N4   | A state that breaks the view was saved, and the screen never opened again                                                                                        | It is not saved while the view fails; a failed opening offers to begin anew                                                                    |
| N5   | A third of a second between starting a task and remembering it                                                                                                   | Saved at once after the answer                                                                                                                 |
| N6   | Columns without a title: the message did not say what to do                                                                                                      | It says to give a `key`. A title that changes loses the sorting; the same `key` helps                                                          |
| N7   | The rename sample looked through all names for each name                                                                                                         | It counts them in a `Map`                                                                                                                      |
| N8   | Two signatures of `numberField` made unreadable errors, and a `boolean` for `required` did not compile                                                           | One generic signature                                                                                                                          |
| N9   | `ui.step` mixed places and keys                                                                                                                                  | It keeps them apart as everywhere                                                                                                              |
| Rust | No way to go on outside a handler; `saved` needed `Default`; no keys for columns                                                                                 | `cx.spawn`, `cx.saved_or`, `Head::new("Size").key("size")`                                                                                     |

The first author who did not take part in the design found one more: a table with headings was sorted across them. The rows of each heading are now
sorted among themselves, and in a tree a row takes along what lies below it.

## Findings of the first author

Two screens of a plugin that lives outside this repository were written on the notation by an author who had no part in the design, and run in a real
fdash: a list with groups, questions and details, and an editable table with a second table in its details. Both work from the first list to the moved
files, with a mouse, by touch at 390 px, and after the server was killed. What went well for them: variables as the state, `ui.step`, `split`, keys for buttons
with numbers. What they found:

| Finding                                                                                                                                 | Done                                                                                                            |
| --------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| A heading among the rows makes the type of a row a union, and every column begins with "is it a heading?" (about 40 lines and one cast) | `{ groups: [{ key, title, info, rows, ... }] }` instead of rows; this replaced `heading`                        |
| Whether a heading can be ticked, folded or have actions was not said                                                                    | It can, and the options are there on the group                                                                  |
| That `selected: undefined` means a row without a tick is easy to miss                                                                   | In the tutorial                                                                                                 |
| The three handlers of a split with details that follow the cursor took two readings                                                     | In the tutorial, together                                                                                       |
| Cells that some rows do not allow to edit, and a table that is busy, needed a cast                                                      | `editable(row)` of a column                                                                                     |
| No way to stop a task known only by its id                                                                                              | `cancelTask(jobId)`. It refuses jobs that are not a task of this plugin, the job of a plan included             |
| The test support had no settings, no answers to calls and another `kv` than the tasks                                                   | `openScreen` of the SDK's `testing`: finds elements by label, shares the `kv`, answers calls and feeds jobs     |
| `FrameJob` came only from the entry for pages                                                                                           | Also from `screen`                                                                                              |
| Whether several fields belong in a toolbar was not clear                                                                                | They do: fields shrink and wrap, only buttons go into the menu                                                  |
| The cursor does nothing while its row is folded away or filtered out                                                                    | Meant so                                                                                                        |
| A tone for "new, not in the file"                                                                                                       | `success`                                                                                                       |
| A second table in the details                                                                                                           | It has a cursor, a sorting and a window of its own                                                              |
| Texts of a heading and of a second line were cut to the first column                                                                    | Both have the width of the row                                                                                  |
| Buttons beside the text of a banner left it 110 px; details got 200 px of a narrow tab                                                  | They go below; the details cover the list below 64 rem                                                          |
| A picture as high as a line, a label for a snippet                                                                                      | `size: "line"`, `label`                                                                                         |
| For hundreds of values typed by hand: keys as in a sheet, paste, fill, a selection that is no tick, "several values"                    | `keys: "cells"`, `selection: "rows"`, `onEdits`, `mixed`, `suggestions`                                         |
| A choice whose keys depend on data is typed as text in its handler                                                                      | Left: the compiler cannot know them                                                                             |
| A heading is as high as a row with a picture; a picture cannot stand beside facts; cards of one line; columns the user can hide         | Left. One height for all rows is what makes long tables fast in every framework; the others can come as options |
| Ctrl+Enter in a table edited the cell instead of pressing the main button                                                               | It presses the button                                                                                           |
| A handler that returned a `Map` by the way compiled and failed when it ran                                                              | Only a promise is waited for                                                                                    |
| Details that take the place of others ("New names") have no way to be closed while they stand beside the list                           | Open: a button in their `actions` does it today; an X would mean nothing where the details follow the cursor    |
| A command that matters only where the details cover the list cannot be told from the others                                             | Left: that is a condition on the width. The menu of the rows works for it                                       |
| Something typed into the details in the moment before they show the newly chosen row is dropped                                         | It waits for the row and is done to its field ([Who owns a typed text](#who-owns-a-typed-text))                 |
