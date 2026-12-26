//! A table of the author's own rows. Its handlers get the key of the row: the row is borrowed from what they change.
use std::{
    collections::{HashMap, HashSet},
    rc::Rc,
};

use serde_json::{Value, json};

use crate::{
    Cx, Error, Result, Work,
    cells::{Cell, Shown},
    session::SCREEN_CHANGED,
    ui::{Button, Describer, IntoWork, Listener, Part, Ui, merge, place},
};

type OnEdit<S> = Rc<dyn Fn(&mut S, &str, &str, &Cx<S>) -> Result<Option<Work>>>;

/// The head of a column; a text alone is its title.
pub struct Head(Value);

impl Head {
    pub fn new(title: &str) -> Self {
        Self(json!({ "key": title, "title": title }))
    }
    /// Names the column where two have one title, or where the title changes.
    pub fn key(self, key: &str) -> Self {
        self.with("key", key)
    }
    pub fn wide(self) -> Self {
        self.with("width", "wide")
    }
    pub fn fit(self) -> Self {
        self.with("width", "fit")
    }
    /// In a narrow tab it stands on the second line of the first column.
    pub fn below(self) -> Self {
        self.with("narrow", "below")
    }
    /// In a narrow tab it is left out.
    pub fn hide(self) -> Self {
        self.with("narrow", "hide")
    }
    fn with(mut self, name: &str, value: &str) -> Self {
        self.0[name] = json!(value);
        self
    }
}

impl From<&str> for Head {
    fn from(title: &str) -> Self {
        Self::new(title)
    }
}

struct Column<'a, S, Row> {
    key: String,
    says: Value,
    value: Box<dyn Fn(&'a Row) -> Cell + 'a>,
    on_edit: Option<OnEdit<S>>,
}

type OnRow<S> = Rc<dyn Fn(&mut S, &str, &Cx<S>) -> Result<Option<Work>>>;

/// What stands in place of the rows: a text, or a title with buttons.
enum Empty<'a, S> {
    Text(&'a str),
    Title(&'a str, Vec<Button<S>>),
}

type Actions<'a, S, Row> = Box<dyn Fn(Ui<S>, &'a Row) -> Vec<Button<S>> + 'a>;

pub struct Table<'a, S, Row> {
    label: &'a str,
    rows: Vec<&'a Row>,
    key: fn(&Row) -> &str,
    columns: Vec<Column<'a, S, Row>>,
    actions: Actions<'a, S, Row>,
    empty: Option<Empty<'a, S>>,
    cursor: Option<&'a str>,
    on_cursor: Option<OnRow<S>>,
    on_open: Option<OnRow<S>>,
}

impl<'a, S: 'static, Row> Table<'a, S, Row> {
    pub(crate) fn new(
        label: &'a str,
        rows: impl IntoIterator<Item = &'a Row>,
        key: fn(&Row) -> &str,
    ) -> Self {
        Self {
            label,
            rows: rows.into_iter().collect(),
            key,
            columns: vec![],
            actions: Box::new(|_, _| vec![]),
            empty: None,
            cursor: None,
            on_cursor: None,
            on_open: None,
        }
    }

    pub fn column<C: Shown>(
        self,
        title: impl Into<Head>,
        value: impl Fn(&'a Row) -> C + 'a,
    ) -> Self {
        self.with(title, value, None)
    }

    /// The type of the value is the type of what is typed: a cell of numbers hands on numbers, and refuses the rest.
    pub fn editable<C: Shown, R: IntoWork>(
        self,
        title: impl Into<Head>,
        value: impl Fn(&'a Row) -> C + 'a,
        on_edit: impl Fn(&mut S, &str, C::Typed, &Cx<S>) -> R + 'static,
    ) -> Self {
        let on_edit = move |this: &mut S, key: &str, typed: &str, cx: &Cx<S>| {
            on_edit(this, key, C::read(typed)?, cx).into_work()
        };
        self.with(title, value, Some(Rc::new(on_edit)))
    }

    fn with<C: Shown>(
        mut self,
        title: impl Into<Head>,
        value: impl Fn(&'a Row) -> C + 'a,
        on_edit: Option<OnEdit<S>>,
    ) -> Self {
        let Head(mut says) = title.into();
        let key = says["key"].as_str().unwrap_or_default().to_owned();
        merge(&mut says, C::kind());
        if on_edit.is_some() {
            says["editable"] = json!(true);
        }
        self.columns.push(Column {
            key,
            says,
            value: Box::new(move |row| value(row).cell()),
            on_edit,
        });
        self
    }

    /// Buttons for one row.
    pub fn actions(mut self, actions: impl Fn(Ui<S>, &'a Row) -> Vec<Button<S>> + 'a) -> Self {
        self.actions = Box::new(actions);
        self
    }

    pub fn empty(mut self, text: &'a str) -> Self {
        self.empty = Some(Empty::Text(text));
        self
    }

    pub fn empty_with(mut self, title: &'a str, actions: Vec<Button<S>>) -> Self {
        self.empty = Some(Empty::Title(title, actions));
        self
    }

    /// The key of the row to go to. It counts when it becomes another one.
    pub fn cursor(mut self, key: Option<&'a str>) -> Self {
        self.cursor = key;
        self
    }

    pub fn on_cursor<R: IntoWork>(
        mut self,
        on_cursor: impl Fn(&mut S, &str, &Cx<S>) -> R + 'static,
    ) -> Self {
        self.on_cursor = Some(Rc::new(move |this, key, cx| {
            on_cursor(this, key, cx).into_work()
        }));
        self
    }

    pub fn on_open<R: IntoWork>(
        mut self,
        on_open: impl Fn(&mut S, &str, &Cx<S>) -> R + 'static,
    ) -> Self {
        self.on_open = Some(Rc::new(move |this, key, cx| {
            on_open(this, key, cx).into_work()
        }));
        self
    }

    fn describe(self, id: &str, to: &mut dyn Describer<S>) {
        let says: Vec<_> = self.columns.iter().map(|column| &column.says).collect();
        let mut element = json!({ "type": "table", "id": id, "label": self.label });
        element["columns"] = json!(says);
        element["rowCount"] = json!(self.rows.len());
        match self.empty {
            Some(Empty::Text(text)) => element["empty"] = json!(text),
            Some(Empty::Title(title, actions)) => {
                let children = place(actions.into_iter().map(Part::from).collect(), id, to);
                element["empty"] = json!({ "title": title, "children": children });
            }
            None => (),
        }
        if self.on_cursor.is_some() {
            element["followsCursor"] = json!(true);
        }
        let all: Vec<_> = self.rows.iter().map(|row| (self.key)(row)).collect();
        if let Some(at) = self
            .cursor
            .and_then(|key| all.iter().position(|one| *one == key))
        {
            element["cursor"] = json!({ "row": all[at], "at": at });
        }
        let mut known = HashSet::new();
        for key in all {
            if !known.insert(key) {
                let label = self.label;
                to.fail(format!("Two rows of the table '{label}' have the key '{key}'; give each a `key` of its own"));
            }
        }
        to.add(id, element);
        let mut presses: HashMap<(String, String), Listener<S>> = HashMap::new();
        let mut keys = vec![];
        let mut rows = vec![];
        for row in &self.rows {
            let key = (self.key)(row);
            let cells = self.columns.iter().map(|column| {
                let cell = (column.value)(row);
                let refused = to.refusal(&column.key, &cell.text, id, key, &column.key);
                cell.describe(refused)
            });
            let cells: Vec<_> = cells.collect();
            let mut actions = vec![];
            for Button { says, on_press } in (self.actions)(Ui::default(), row) {
                let name = says["label"].as_str().unwrap_or_default().to_owned();
                let mut button = json!({ "id": name });
                merge(&mut button, to.press_state(&name, id, key, &name));
                if !says.contains_key("disabled") {
                    presses.insert((key.to_owned(), name), on_press);
                }
                merge(&mut button, says);
                actions.push(button);
            }
            keys.push(key.to_owned());
            let mut described = json!({ "key": key, "cells": cells });
            if self.on_open.is_some() {
                described["opens"] = json!(true);
            }
            if !actions.is_empty() {
                described["actions"] = json!(actions);
            }
            rows.push(described);
        }
        to.rows(id, rows);
        for (kind, on_row) in [("cursor", self.on_cursor), ("open", self.on_open)] {
            let Some(on_row) = on_row else { continue };
            let known = keys.clone();
            let listener = move |this: &mut S, message: &Value, cx: &Cx<S>| match message["row"]
                .as_str()
                .filter(|row| known.iter().any(|key| key == row))
            {
                Some(row) => on_row(this, row, cx),
                None => Ok(None),
            };
            to.listen(id, kind, Rc::new(listener));
        }
        let on_edits = self.columns.into_iter();
        let on_edits: HashMap<String, OnEdit<S>> = on_edits
            .filter_map(|column| Some((column.key, column.on_edit?)))
            .collect();
        let edit = move |this: &mut S, message: &Value, cx: &Cx<S>| {
            let row = message["row"]
                .as_str()
                .filter(|row| keys.iter().any(|key| key == row));
            let on_edit = on_edits.get(message["column"].as_str().unwrap_or_default());
            match (row, on_edit, message["value"].as_str()) {
                (Some(row), Some(on_edit), Some(typed)) => on_edit(this, row, typed, cx),
                _ => Err(Error(SCREEN_CHANGED.to_owned())),
            }
        };
        to.listen(id, "edit", Rc::new(edit));
        let press = move |this: &mut S, message: &Value, cx: &Cx<S>| {
            let text = |name: &str| message[name].as_str().unwrap_or_default().to_owned();
            match presses.get(&(text("row"), text("action"))) {
                Some(on_press) => on_press(this, message, cx),
                None => Err(Error(SCREEN_CHANGED.to_owned())),
            }
        };
        to.listen(id, "press", Rc::new(press));
    }
}

impl<'a, S: 'static, Row> From<Table<'a, S, Row>> for Part<'a, S> {
    fn from(table: Table<'a, S, Row>) -> Self {
        Part::new(move |id, to| table.describe(id, to))
    }
}
