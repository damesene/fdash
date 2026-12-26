//! One drawing of a view: its elements, the rows and who listens; and what changed since the one before.
use std::collections::{BTreeMap, HashMap, HashSet};

use serde_json::{Map, Value, json};

use crate::{
    runs::{Place, Runs},
    ui::{Describer, Listener},
};

pub struct Drawing<S> {
    pub order: Vec<String>,
    pub elements: HashMap<String, Value>,
    pub tables: BTreeMap<String, Vec<Value>>,
    pub listeners: HashMap<(String, String), Listener<S>>,
    pub runs: Runs,
    /// Why it cannot be shown.
    pub failed: Option<String>,
    /// The ids of the parts that the author gave a key.
    named: HashSet<String>,
}

impl<S> Clone for Drawing<S> {
    fn clone(&self) -> Self {
        Self {
            order: self.order.clone(),
            elements: self.elements.clone(),
            tables: self.tables.clone(),
            listeners: self.listeners.clone(),
            runs: self.runs.clone(),
            failed: None,
            named: self.named.clone(),
        }
    }
}

impl<S> Describer<S> for Drawing<S> {
    fn add(&mut self, id: &str, mut element: Value) {
        if self.named.contains(id) && element.get("value").is_some() {
            element["keyed"] = json!(true);
        }
        self.order.push(id.to_owned());
        self.elements.insert(id.to_owned(), element);
    }
    fn name(&mut self, id: &str) {
        self.named.insert(id.to_owned());
    }
    fn listen(&mut self, id: &str, kind: &str, listener: Listener<S>) {
        let key = (kind.to_owned(), id.to_owned());
        self.listeners.insert(key, listener);
    }
    fn press_state(&self, label: &str, id: &str, row: &str, action: &str) -> Map<String, Value> {
        let identity = self.identity("button", label, id, row);
        self.runs
            .press_state(&identity, &Place::new(id, row, action))
    }
    fn refusal(
        &self,
        label: &str,
        value: &str,
        id: &str,
        row: &str,
        column: &str,
    ) -> Option<String> {
        let identity = self.identity("field", label, id, row);
        self.runs
            .refusal(&identity, value, &Place::new(id, row, column))
    }
    fn rows(&mut self, table: &str, rows: Vec<Value>) {
        self.tables.insert(table.to_owned(), rows);
    }
    fn fail(&mut self, error: String) {
        self.failed.get_or_insert(error);
    }
}

impl<S> Drawing<S> {
    pub fn new(runs: Runs) -> Self {
        Self {
            order: vec![],
            elements: HashMap::new(),
            tables: BTreeMap::new(),
            listeners: HashMap::new(),
            runs,
            failed: None,
            named: HashSet::new(),
        }
    }

    pub fn finish(mut self, banners: Vec<String>, children: Vec<String>) -> Self {
        let children: Vec<_> = banners.into_iter().chain(children).collect();
        let root = json!({ "type": "screen", "id": "root", "children": children });
        self.add("root", root);
        self
    }

    /// Something above everything, which stays until it is over or until the user puts it away.
    pub fn banner(&mut self, id: &str, text: &str, can_close: bool) -> String {
        let mut banner = json!({ "type": "banner", "id": id, "tone": "error", "text": text });
        if can_close {
            let close = format!("{id}.close");
            banner["children"] = json!([close]);
            self.add(id, banner);
            self.add(
                &close,
                json!({ "type": "button", "id": close, "label": "Close" }),
            );
        } else {
            self.add(id, banner);
        }
        id.to_owned()
    }

    /// The same drawing with a problem above it, for when a newer one could not be made.
    pub fn below(&self, problem: &str) -> Self {
        let mut same = self.clone();
        let root = same.elements.remove("root").unwrap_or_default();
        let is_ours = |id: &String| id == "problem" || id.starts_with("failure");
        same.order.retain(|id| id != "root" && !is_ours(id));
        same.elements.retain(|id, _| !is_ours(id));
        let children = root["children"].as_array().into_iter().flatten();
        let children = children.filter_map(|id| id.as_str().map(str::to_owned));
        let children = children.filter(|id| !is_ours(id)).collect();
        let banner = same.banner("problem", problem, false);
        same.finish(vec![banner], children)
    }

    /// With another one of these an element is another element, although it stands at the same place.
    pub fn identity_of(&self, id: &str) -> Option<String> {
        let element = self.elements.get(id)?;
        let label = element["label"].as_str().unwrap_or_default();
        Some(match element["type"].as_str().unwrap_or_default() {
            "button" => self.identity("button", label, id, ""),
            _ if element.get("value").is_some() => self.identity("field", label, id, ""),
            other => other.to_owned(),
        })
    }

    fn identity(&self, kind: &str, label: &str, id: &str, row: &str) -> String {
        if !row.is_empty() || self.named.contains(id) {
            kind.to_owned()
        } else {
            format!("{kind} {label}")
        }
    }

    /// Whether an element is there that is known by its label, which is another one than in the drawing before.
    pub fn is_relabelled(&self, id: &str, before: Option<&Self>) -> bool {
        let old = before.and_then(|before| before.elements.get(id));
        self.elements.get(id).is_some_and(|now| {
            old.is_some_and(|old| now["type"] == old["type"])
                && self.identity_of(id) != before.and_then(|before| before.identity_of(id))
        })
    }

    pub fn changes_since(&self, told: Option<&Self>) -> Map<String, Value> {
        let mut update = Map::new();
        if told.is_none() {
            update.insert("whole".to_owned(), json!(true));
        }
        let is_new =
            |id: &&String| told.and_then(|told| told.elements.get(*id)) != self.elements.get(*id);
        let elements = self.order.iter().filter(is_new);
        let elements: Vec<_> = elements.filter_map(|id| self.elements.get(id)).collect();
        if !elements.is_empty() {
            update.insert("elements".to_owned(), json!(elements));
        }
        let known = told.map(|told| told.order.as_slice()).unwrap_or_default();
        let is_gone = |id: &&String| !self.elements.contains_key(*id);
        let removed: Vec<_> = known.iter().filter(is_gone).collect();
        if !removed.is_empty() {
            update.insert("removed".to_owned(), json!(removed));
        }
        let mut runs: Vec<(usize, &String, Vec<&Value>)> = vec![];
        for (table, rows) in &self.tables {
            let before = told.and_then(|told| told.tables.get(table));
            for (index, row) in rows.iter().enumerate() {
                if before.and_then(|before| before.get(index)) == Some(row) {
                    continue;
                }
                match runs.last_mut() {
                    Some((from, of, run)) if *of == table && *from + run.len() == index => {
                        run.push(row);
                    }
                    _ => runs.push((index, table, vec![row])),
                }
            }
        }
        if !runs.is_empty() {
            let runs = runs.iter();
            let runs = runs
                .map(|(from, table, rows)| json!({ "table": table, "from": from, "rows": rows }));
            update.insert("rows".to_owned(), runs.collect());
        }
        update
    }
}
