//! Which handlers are at work, what failed where, and which text was refused.
use std::{
    cell::{Cell, RefCell},
    collections::HashMap,
};

use serde_json::{Map, Value, json};

/// The element, the row, and the button or the column in it.
#[derive(Clone, PartialEq, Eq, Hash)]
pub struct Place {
    pub id: String,
    pub row: String,
    pub in_row: String,
}

impl Place {
    pub fn new(id: &str, row: &str, in_row: &str) -> Self {
        Self {
            id: id.to_owned(),
            row: row.to_owned(),
            in_row: in_row.to_owned(),
        }
    }
}

#[derive(Clone, Default)]
struct Run {
    is_button: bool,
    is_busy: bool,
    error: Option<String>,
    /// What identifies the element at the place, and the value beside a refusal, as they were drawn first with this
    /// state: for others it is over.
    identity: RefCell<Option<String>>,
    value: RefCell<Option<String>>,
    is_over: Cell<bool>,
}

#[derive(Default, Clone)]
pub struct Runs(HashMap<Place, Run>);

impl Runs {
    pub fn is_busy(&self, place: &Place) -> bool {
        self.0.get(place).is_some_and(|run| run.is_busy)
    }

    pub fn forget(&mut self, place: &Place) -> bool {
        self.0.remove(place).is_some()
    }

    /// A handler began that goes on.
    pub fn begin(&mut self, place: Place, is_button: bool) {
        let run = Run {
            is_button,
            is_busy: is_button,
            ..Run::default()
        };
        self.0.insert(place, run);
    }

    pub fn fail(&mut self, place: Place, error: String) {
        let run = Run {
            error: Some(error),
            ..Run::default()
        };
        self.0.insert(place, run);
    }

    /// A button at work is busy whatever it says meanwhile.
    pub fn press_state(&self, identity: &str, place: &Place) -> Map<String, Value> {
        let Some(run) = self.0.get(place) else {
            return Map::new();
        };
        if run.is_busy {
            return Map::from_iter([("busy".to_owned(), json!(true))]);
        }
        let mut first = run.identity.borrow_mut();
        let is_same = first.get_or_insert_with(|| identity.to_owned()) == identity;
        let error = run.error.iter().filter(|_| is_same);
        error
            .map(|error| ("error".to_owned(), json!(error)))
            .collect()
    }

    pub fn refusal(&self, identity: &str, value: &str, place: &Place) -> Option<String> {
        let run = self.0.get(place)?;
        run.error.as_ref()?;
        let is_first = |first: &RefCell<Option<String>>, now: &str| {
            first.borrow_mut().get_or_insert_with(|| now.to_owned()) == now
        };
        if !is_first(&run.identity, identity) || !is_first(&run.value, value) {
            run.is_over.set(true);
        }
        run.error.clone().filter(|_| !run.is_over.get())
    }

    /// Forgets what belongs to elements that are gone, or others by now.
    pub fn keep_only(&mut self, identity_of: impl Fn(&str) -> Option<String>) {
        self.0.retain(|place, run| {
            let Some(now) = identity_of(&place.id) else {
                return false;
            };
            let known = run.identity.borrow();
            let is_same = if run.is_busy {
                !run.is_button || now.starts_with("button")
            } else {
                known.as_ref().is_none_or(|known| *known == now)
            };
            !run.is_over.get() && (!place.row.is_empty() || is_same)
        });
    }
}
