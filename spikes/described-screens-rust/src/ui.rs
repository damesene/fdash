//! The elements of a view. What is needed comes as arguments, what is not as methods.
use std::{marker::PhantomData, rc::Rc};

use serde_json::{Map, Value, json};

use crate::{Cx, Result, Table, Task, Work};

/// What a handler answers: nothing, work that goes on, or an error for the place where the user did it.
pub trait IntoWork {
    fn into_work(self) -> Result<Option<Work>>;
}
impl IntoWork for () {
    fn into_work(self) -> Result<Option<Work>> {
        Ok(None)
    }
}
impl IntoWork for Work {
    fn into_work(self) -> Result<Option<Work>> {
        Ok(Some(self))
    }
}
impl IntoWork for Result<()> {
    fn into_work(self) -> Result<Option<Work>> {
        self.map(|()| None)
    }
}

/// Does something with a message about an element.
pub type Listener<S> = Rc<dyn Fn(&mut S, &Value, &Cx<S>) -> Result<Option<Work>>>;

/// Where the parts of a view put what they are.
pub trait Describer<S> {
    fn add(&mut self, id: &str, element: Value);
    /// The author gave it a key: it stays itself when its label changes.
    fn name(&mut self, id: &str);
    fn listen(&mut self, id: &str, kind: &str, listener: Listener<S>);
    /// How the last press there goes: `busy`, `error`.
    fn press_state(&self, label: &str, id: &str, row: &str, action: &str) -> Map<String, Value>;
    /// Why the last text typed there did not count; forgotten once `value` is another one.
    fn refusal(
        &self,
        label: &str,
        value: &str,
        id: &str,
        row: &str,
        column: &str,
    ) -> Option<String>;
    fn rows(&mut self, table: &str, rows: Vec<Value>);
    /// It cannot be shown.
    fn fail(&mut self, error: String);
}

type Describe<'a, S> = Box<dyn FnOnce(&str, &mut dyn Describer<S>) + 'a>;

/// An element of a view, or nothing at its place.
pub struct Part<'a, S> {
    describe: Option<Describe<'a, S>>,
    key: Option<String>,
    /// The key was made from the place by `step`: the author did not name it.
    is_placed: bool,
}

impl<'a, S> Part<'a, S> {
    pub(crate) fn new(describe: impl FnOnce(&str, &mut dyn Describer<S>) + 'a) -> Self {
        Self {
            describe: Some(Box::new(describe)),
            key: None,
            is_placed: false,
        }
    }
}

impl<S> Part<'_, S> {
    /// Which one this is, so that it stays itself in a list that changes, and when its label changes.
    pub fn key(self, key: impl ToString) -> Self {
        Self {
            key: Some(key.to_string()),
            ..self
        }
    }
}

impl<'a, S> From<Option<Part<'a, S>>> for Part<'a, S> {
    fn from(part: Option<Part<'a, S>>) -> Self {
        part.unwrap_or(Self {
            describe: None,
            key: None,
            is_placed: false,
        })
    }
}

pub(crate) fn place<S>(
    parts: Vec<Part<'_, S>>,
    inside: &str,
    to: &mut dyn Describer<S>,
) -> Vec<String> {
    let mut ids = vec![];
    for (index, part) in parts.into_iter().enumerate() {
        let Some(describe) = part.describe else {
            continue;
        };
        let is_named = part.key.is_some() && !part.is_placed;
        let name = part
            .key
            .map_or_else(|| index.to_string(), |key| format!(":{key}"));
        let id = if inside.is_empty() {
            name
        } else {
            format!("{inside}.{name}")
        };
        if is_named {
            to.name(&id);
        }
        describe(&id, to);
        ids.push(id);
    }
    ids
}

/// Makes the elements of the screen `S`. It is handed to `view` so that the handlers know the type of the state.
pub struct Ui<S>(PhantomData<fn(S)>);

impl<S> Default for Ui<S> {
    fn default() -> Self {
        Self(PhantomData)
    }
}
impl<S> Clone for Ui<S> {
    fn clone(&self) -> Self {
        *self
    }
}
impl<S> Copy for Ui<S> {}

impl<S: 'static> Ui<S> {
    pub fn text<'a>(self, text: impl Into<String>) -> Part<'a, S> {
        let text = text.into();
        Part::new(move |id, to| to.add(id, json!({ "type": "text", "id": id, "text": text })))
    }

    pub fn text_field<'a, R: IntoWork>(
        self,
        label: impl Into<String>,
        value: &'a str,
        on_change: impl Fn(&mut S, String, &Cx<S>) -> R + 'static,
    ) -> TextField<'a, S> {
        let typed = |message: &Value| message["value"].as_str().unwrap_or_default().to_owned();
        TextField {
            label: label.into(),
            value,
            info: None,
            on_change: Rc::new(move |this, message, cx| {
                on_change(this, typed(message), cx).into_work()
            }),
        }
    }

    pub fn button<R: IntoWork>(
        self,
        label: &str,
        on_press: impl Fn(&mut S, &Cx<S>) -> R + 'static,
    ) -> Button<S> {
        let says = Map::from_iter([("label".to_owned(), json!(label))]);
        Button {
            says,
            on_press: Rc::new(move |this, _, cx| on_press(this, cx).into_work()),
        }
    }

    pub fn toolbar(self, parts: Vec<Part<'_, S>>) -> Part<'_, S> {
        Part::new(move |id, to| {
            let children = place(parts, id, to);
            to.add(
                id,
                json!({ "type": "toolbar", "id": id, "children": children }),
            );
        })
    }

    pub fn progress(self, task: &Task) -> Part<'_, S> {
        Part::new(move |id, to| {
            let progress = task.progress();
            let element = match task.status().as_str() {
                "succeeded" => json!({ "type": "text", "id": id, "text": "" }),
                "failed" | "cancelled" | "interrupted" | "unknown" => {
                    let text = format!("{}: {}", task.title, task.error());
                    let tone = if task.status() == "unknown" {
                        "warning"
                    } else {
                        "error"
                    };
                    json!({ "type": "banner", "id": id, "tone": tone, "text": text })
                }
                _ => {
                    let mut element = json!({ "type": "progress", "id": id, "label": task.title, "cancellable": true });
                    element["done"] = progress["itemsDone"].clone();
                    if !progress["itemsTotal"].is_null() {
                        element["total"] = progress["itemsTotal"].clone();
                    }
                    element
                }
            };
            to.add(id, element);
        })
    }

    /// The handlers of a table get the key of the row, not the row: that one is borrowed from the state they change.
    pub fn table<'a, Row>(
        self,
        label: &'a str,
        rows: impl IntoIterator<Item = &'a Row>,
        key: fn(&Row) -> &str,
    ) -> Table<'a, S, Row> {
        Table::new(label, rows, key)
    }

    /// The parts of one step of a flow: another `name` makes all of them new ones.
    pub fn step<'a>(self, name: &str, parts: Vec<Part<'a, S>>) -> Vec<Part<'a, S>> {
        let named = parts.into_iter().enumerate().map(|(index, part)| {
            let place = match &part.key {
                Some(key) if !part.is_placed => format!(":{key}"),
                _ => index.to_string(),
            };
            Part {
                is_placed: part.is_placed || part.key.is_none(),
                key: Some(format!("{name}/{place}")),
                ..part
            }
        });
        named.collect()
    }
}

pub struct TextField<'a, S> {
    label: String,
    value: &'a str,
    info: Option<&'a str>,
    on_change: Listener<S>,
}

impl<'a, S> TextField<'a, S> {
    /// A line below the field.
    pub fn info(self, info: &'a str) -> Self {
        Self {
            info: Some(info),
            ..self
        }
    }
}

impl<'a, S: 'static> From<TextField<'a, S>> for Part<'a, S> {
    fn from(field: TextField<'a, S>) -> Self {
        let TextField {
            label,
            value,
            info,
            on_change,
        } = field;
        Self::new(move |id, to| {
            let mut element =
                json!({ "type": "textField", "id": id, "label": label, "value": value });
            if let Some(info) = info {
                element["info"] = json!(info);
            }
            if let Some(error) = to.refusal(&label, value, id, "", "") {
                element["error"] = json!(error);
                element["refused"] = json!(true);
            }
            to.add(id, element);
            to.listen(id, "change", on_change);
        })
    }
}

pub struct Button<S> {
    pub(crate) says: Map<String, Value>,
    pub(crate) on_press: Listener<S>,
}

impl<S> Button<S> {
    pub fn primary(self) -> Self {
        self.with("style", json!("primary"))
    }

    pub fn rare(self) -> Self {
        self.with("rare", json!(true))
    }

    /// Asked before the handler runs.
    pub fn confirm(self, question: &str) -> Self {
        self.with("confirm", json!(question))
    }

    pub fn disabled(self, is_disabled: bool) -> Self {
        if is_disabled {
            self.with("disabled", json!(true))
        } else {
            self
        }
    }

    fn with(mut self, name: &str, value: Value) -> Self {
        self.says.insert(name.to_owned(), value);
        self
    }
}

impl<'a, S: 'static> From<Button<S>> for Part<'a, S> {
    fn from(Button { says, on_press }: Button<S>) -> Self {
        Self::new(move |id, to| {
            let mut element = json!({ "type": "button", "id": id });
            let label = says["label"].as_str().unwrap_or_default().to_owned();
            merge(&mut element, says);
            merge(&mut element, to.press_state(&label, id, "", ""));
            to.add(id, element);
            to.listen(id, "press", on_press);
        })
    }
}

pub(crate) fn merge(element: &mut Value, more: Map<String, Value>) {
    for (name, value) in more {
        element[name] = value;
    }
}
