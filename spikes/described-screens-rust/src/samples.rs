//! The screens of `packages/plugin-sdk/src/screen/samples`, in Rust.
use std::collections::HashMap;

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::{
    AsyncCx, Card, Cell, Choice, Cx, Details, Error, File, Head, Part, Result, Screen, Task, Ui,
    Work,
};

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

#[derive(Clone, Serialize, Deserialize)]
struct Copy {
    key: String,
    path: Value,
    name: String,
    folder: String,
}

/// Files with the same content. Until the user has chosen one to keep, nothing happens to a group.
#[derive(Clone, Serialize, Deserialize)]
struct Group {
    id: String,
    size: String,
    copies: Vec<Copy>,
    #[serde(skip_serializing_if = "Option::is_none")]
    kept: Option<String>,
}

pub struct Duplicates {
    files: Vec<File>,
    groups: Vec<Group>,
    shown: String,
    current: Option<String>,
    is_open: bool,
}

impl Screen for Duplicates {
    async fn open(cx: AsyncCx<Self>) -> Result<Self> {
        Ok(Self {
            files: cx.files(),
            groups: cx.kv().get("groups").await?.unwrap_or_default(),
            shown: "open".to_owned(),
            current: None,
            is_open: false,
        })
    }

    fn view(&self, ui: Ui<Self>) -> Vec<Part<'_, Self>> {
        let all = self.groups.len();
        let chosen = self.chosen().count();
        let shown = self
            .groups
            .iter()
            .filter(|group| match self.shown.as_str() {
                "open" => group.kept.is_none(),
                "chosen" => group.kept.is_some(),
                _ => true,
            });
        let choices = vec![
            Choice::new("open", "To check")
                .count(all - chosen)
                .warning(),
            Choice::new("chosen", "Chosen").count(chosen),
            Choice::new("all", "All").count(all),
        ];
        let current = self
            .groups
            .iter()
            .find(|group| Some(&group.id) == self.current.as_ref());
        vec![
            ui.toolbar(vec![
                ui.filter("Show", &self.shown, choices, |this, choice, _| {
                    this.shown = choice.to_owned();
                }),
                ui.button("Look again", Self::find).rare().into(),
            ]),
            ui.split(
                vec![
                    ui.table("Files with copies", shown, |group| &group.id)
                        .cursor(self.current.as_deref())
                        .on_cursor(|this, id, _| this.current = Some(id.to_owned()))
                        .on_open(|this, id, _| {
                            this.current = Some(id.to_owned());
                            this.is_open = true;
                        })
                        .column(Head::new("Name").wide(), |group| {
                            group.copies.first().map_or("", |copy| &copy.name)
                        })
                        .column(Head::new("Copies").below(), |group| {
                            Cell::number(group.copies.len())
                        })
                        .column(Head::new("Size").fit().hide(), |group| &group.size)
                        .empty_with(
                            "Nothing to check",
                            vec![ui.button("Look for copies", Self::find)],
                        )
                        .into(),
                ],
                current.map(|group| self.details(ui, group)),
                "Choose a file to see its copies.",
                |this, _| this.is_open = false,
            ),
            ui.footer(vec![
                ui.text(format!("{chosen} of {all} chosen")),
                ui.button("Remove the others", Self::remove)
                    .primary()
                    .disabled(chosen == 0)
                    .into(),
            ]),
        ]
    }
}

impl Duplicates {
    fn chosen(&self) -> impl Iterator<Item = &Group> {
        self.groups.iter().filter(|group| group.kept.is_some())
    }

    fn details<'a>(&self, ui: Ui<Self>, group: &'a Group) -> Details<'a, Self> {
        let cards = group.copies.iter().map(|copy| {
            let (id, key) = (group.id.clone(), copy.key.clone());
            Card::new(&copy.key, &copy.name, move |this: &mut Self, _| {
                this.keep(&id, &key)
            })
            .subtitle(&copy.folder)
            .selected(group.kept.as_ref() == Some(&copy.key))
        });
        let first = group.copies.first().map(|copy| copy.path.clone());
        let parts = vec![
            ui.cards("Which one stays?", cards.collect()),
            ui.button("Show the first", move |_, cx| {
                let first = first.clone();
                cx.work(async move |cx| match first {
                    Some(path) => cx.show_file(path).await,
                    None => Ok(()),
                })
            })
            .into(),
        ];
        Details {
            key: group.id.clone(),
            title: format!("{} copies, {}", group.copies.len(), group.size),
            parts,
            open: self.is_open,
        }
    }

    fn keep(&mut self, id: &str, key: &str) {
        if let Some(group) = self.groups.iter_mut().find(|group| group.id == id) {
            group.kept = Some(key.to_owned());
        }
        let next = self.groups.iter().find(|group| group.kept.is_none());
        self.current = Some(next.map_or(id, |group| &group.id).to_owned());
    }

    fn find(&mut self, cx: &Cx<Self>) -> Work {
        let input = json!({ "files": self.files });
        cx.work(async move |cx| {
            cx.run_task("duplicates.find", input, "Looking for duplicates")
                .await?;
            let groups = cx.kv().get("groups").await?.unwrap_or_default();
            cx.update(|this| (this.groups, this.current) = (groups, None));
            Ok(())
        })
    }

    fn remove(&mut self, cx: &Cx<Self>) -> Work {
        let input = json!({ "groups": self.chosen().collect::<Vec<_>>() });
        cx.work(async move |cx| {
            cx.run_task("duplicates.remove", input, "Removing copies")
                .await
        })
    }
}

/// Not an example to follow: labels that change under the user's hands, and a view that can fail.
pub struct HardCases {
    saved: SavedCases,
    changed: u32,
    is_renaming: bool,
}

#[derive(Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SavedCases {
    tag: String,
    written: String,
    is_broken: bool,
}

impl Screen for HardCases {
    async fn open(cx: AsyncCx<Self>) -> Result<Self> {
        Ok(Self {
            saved: cx.saved_or(SavedCases::default()),
            changed: 0,
            is_renaming: false,
        })
    }

    fn saved(&self) -> Value {
        json!(self.saved)
    }

    fn view(&self, ui: Ui<Self>) -> Vec<Part<'_, Self>> {
        const ROWS: &[&str] = &["a", "a"];
        let rows = if self.saved.is_broken {
            ROWS
        } else {
            &ROWS[..1]
        };
        let changed = self.changed;
        vec![
            ui.text_field("Tag", &self.saved.tag, |this, typed, _| {
                this.saved.tag = typed;
                this.changed += 1;
            })
            .into(),
            Part::from(ui.button(&format!("Write {changed} tags"), |this, _| {
                this.saved.written = this.saved.tag.clone();
            }))
            .key("write"),
            ui.button(&format!("Forget {changed} tags"), |this, _| {
                this.saved.written.clear()
            })
            .into(),
            ui.text_field(
                format!("Pattern for {changed} tags"),
                &self.saved.written,
                |this, typed, _| {
                    this.saved.written = typed;
                },
            )
            .into(),
            ui.button(
                if self.is_renaming {
                    "Renaming"
                } else {
                    "Rename"
                },
                Self::rename,
            )
            .into(),
            ui.button("Break", |this, _| this.saved.is_broken = true)
                .into(),
            ui.table("Rows", rows, |row| row)
                .column("Name", |row| *row)
                .into(),
        ]
    }
}

impl HardCases {
    fn rename(&mut self, cx: &Cx<Self>) -> Work {
        self.is_renaming = true;
        cx.work(async |cx| {
            let ended = cx.run_task("cases.rename", json!({}), "Renaming").await;
            cx.update(|this| this.is_renaming = false);
            ended
        })
    }
}
