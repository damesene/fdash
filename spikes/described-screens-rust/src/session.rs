//! One opened screen: hands messages to the handlers, draws the view after them and tells what changed.
use std::{
    cell::RefCell,
    collections::HashMap,
    rc::Rc,
    task::{Context, Poll, Waker},
};

use serde_json::{Map, Value, json};

use crate::{
    AsyncCx, Cx, Error, Screen, Work,
    context::{LocalFuture, Result, SharedCell},
    drawing::Drawing,
    runs::{Place, Runs},
    ui::{Ui, place},
};

const GATHER_MS: u64 = 30;
const SAVE_AFTER_MS: u64 = 300;
const SCREEN_CHANGED: &str = "The screen changed meanwhile, so this ";
const NOT_STORED: &str = "was not stored: ";
/// So many lost texts are told at once.
const MOST_LOST: usize = 10;

/// What the user did was for something that is not there any more; `typed`: the text that was not stored.
pub fn screen_changed(typed: &str) -> Error {
    Error(match typed {
        "" => format!("{SCREEN_CHANGED}did not count"),
        typed => format!("{SCREEN_CHANGED}{NOT_STORED}{typed}"),
    })
}

/// In a component `screen.next` of the host would wake it; here a test polls until nothing goes on any more.
pub struct Session<S: Screen> {
    cx: Cx<S>,
    shared: SharedCell,
    opening: Option<LocalFuture<Result<S>>>,
    works: Vec<(Option<Place>, LocalFuture<Result<()>>)>,
    runs: Runs,
    /// Of a handler without a place, or whose place is gone: until the user does something else or puts it away.
    failure: Option<String>,
    /// Texts that were not stored, until the user puts them away.
    lost: Vec<String>,
    /// What was asked of the user interface and is not answered.
    waiting: Vec<Value>,
    told: Option<Drawing<S>>,
    /// Since which update the user interface has each element.
    ages: HashMap<String, (String, u64)>,
    /// What the user pressed last, and the update they had then.
    pressed: Option<([String; 4], u64)>,
    now: u64,
    save_at: Option<u64>,
    has_answer: bool,
    is_view_broken: bool,
    saved: Value,
    version: u64,
    heard: u64,
    /// The user interface lost something and wants all of it.
    is_asked: bool,
    answered: u64,
    pub updates: Vec<Value>,
}

impl<S: Screen> Session<S> {
    pub fn open(shared: SharedCell) -> Self {
        let work = AsyncCx {
            state: Rc::new(RefCell::new(None)),
            shared: shared.clone(),
        };
        Self {
            opening: Some(Box::pin(S::open(work.clone()))),
            cx: Cx { work },
            shared,
            works: vec![],
            runs: Runs::default(),
            failure: None,
            lost: vec![],
            waiting: vec![],
            told: None,
            ages: HashMap::new(),
            pressed: None,
            now: 0,
            save_at: None,
            has_answer: false,
            is_view_broken: false,
            saved: Value::Null,
            version: 0,
            heard: 0,
            is_asked: false,
            answered: 0,
            updates: vec![],
        }
    }

    pub fn receive(&mut self, messages: &[Value]) {
        for message in messages {
            self.heard += 1;
            self.handle(message);
        }
        self.draw();
    }

    fn handle(&mut self, message: &Value) {
        match message["type"].as_str().unwrap_or_default() {
            "answer" => {
                let call = message["call"].as_u64().unwrap_or_default();
                let answer = match message["error"]["message"].as_str() {
                    Some(error) => Err(Error(error.to_owned())),
                    None => Ok(message["result"].clone()),
                };
                self.has_answer = true;
                self.waiting.retain(|asked| asked["id"] != call);
                self.shared.borrow_mut().answers.insert(call, answer);
            }
            "job" => {
                let job = &message["job"];
                let id = job["jobId"].as_str().unwrap_or_default().to_owned();
                self.shared.borrow_mut().jobs.insert(id, job.clone());
            }
            "repeat" => self.is_asked = true,
            kind => self.by_user(kind, message),
        }
    }

    /// Looks at a drawing made after the message before: that one may have enabled the button pressed now, or put
    /// another element at its place.
    fn by_user(&mut self, kind: &str, message: &Value) {
        let Some(newest) = self.newest() else { return };
        let what = ["type", "id", "row", "action"];
        let what = what.map(|name| message[name].as_str().unwrap_or_default().to_owned());
        let id = &what[1];
        let seen = message["seen"].as_u64().unwrap_or(0);
        let told = self.told.as_ref();
        let is_input = matches!(kind, "change" | "press" | "edit" | "open");
        let is_repeated = matches!(&self.pressed, Some((last, at)) if *last == what && seen <= *at);
        let place = place_of(kind, message, &newest);
        let typed = message["value"].as_str().filter(|_| is_input);
        let typed = typed.unwrap_or_default().to_owned();
        let now = newest.identity_of(id);
        let since = self.ages.get(id).map_or(0, |(_, since)| *since);
        let is_same = told.and_then(|told| told.identity_of(id)) == now;
        if now.is_none() || !is_same || seen < since {
            let is_busy = place.as_ref().is_some_and(|place| self.runs.is_busy(place));
            if is_input && !is_repeated && !is_busy {
                // What was typed for another field must not stand in this one.
                let is_there = kind != "change" && newest.is_relabelled(id, told);
                self.refuse(place.filter(|_| is_there), &typed);
            }
            return;
        }
        if id == "failure.close" {
            self.failure = None;
            self.lost.clear();
            return;
        }
        let key = (kind.to_owned(), id.clone());
        let is_heard = |drawing: &Drawing<S>| {
            let is_off = drawing
                .elements
                .get(id)
                .is_some_and(|element| element["disabled"] == true);
            !is_off && drawing.listeners.contains_key(&key)
        };
        if !is_heard(&newest) {
            if is_input && told.is_some_and(is_heard) && !is_repeated {
                self.refuse(place, &typed);
            }
            return;
        }
        if (is_repeated && kind != "press")
            || place.as_ref().is_some_and(|place| self.runs.is_busy(place))
        {
            return;
        }
        let Some(listener) = newest.listeners.get(&key) else {
            return;
        };
        self.failure = None;
        let handled = {
            let mut state = self.cx.work.state.borrow_mut();
            let Some(state) = state.as_mut() else { return };
            listener(state, message, &self.cx)
        };
        if matches!(kind, "press" | "open") {
            self.pressed = Some((what.clone(), self.version));
        }
        self.begin(place, kind == "press", handled);
    }

    /// Says at a place that what the user did there did not count; above everything when there is no such place.
    fn refuse(&mut self, place: Option<Place>, typed: &str) {
        self.failure = None;
        self.fail(place, screen_changed(typed).0);
    }

    fn fail(&mut self, place: Option<Place>, error: String) {
        match place {
            Some(place) => self.runs.fail(place, error),
            None if error.starts_with(&format!("{SCREEN_CHANGED}{NOT_STORED}")) => {
                self.lost.push(error);
                let most = self.lost.len().saturating_sub(MOST_LOST);
                self.lost.drain(..most);
            }
            None => self.failure = Some(error),
        }
    }

    /// Runs until it waits, as an `async` function of JavaScript does, so that its calls go out with this update.
    fn begin(&mut self, place: Option<Place>, is_button: bool, handled: Result<Option<Work>>) {
        if let Some(place) = &place {
            self.runs.forget(place);
        }
        let ended = match handled {
            Ok(None) => return,
            Err(error) => Err(error),
            Ok(Some(Work(mut future))) => {
                let mut waker = Context::from_waker(Waker::noop());
                match future.as_mut().poll(&mut waker) {
                    Poll::Ready(ended) => ended,
                    Poll::Pending => {
                        if let Some(place) = place.clone() {
                            self.runs.begin(place, is_button);
                        }
                        return self.works.push((place, future));
                    }
                }
            }
        };
        if let Err(Error(error)) = ended {
            // Said by a listener that did not find its row.
            let place = place.filter(|_| !error.starts_with(SCREEN_CHANGED));
            self.fail(place, error);
        }
    }

    fn ended(&mut self, place: Option<Place>, ended: Result<()>) {
        // Where the element is gone, the reason stands above everything.
        let place = place.filter(|place| self.runs.forget(place));
        if let Err(error) = ended {
            self.fail(place, error.0);
        }
        self.shared.borrow_mut().changed = true;
    }

    /// Lets everything go on that can, then draws once, as the gathering timer of the TypeScript SDK does.
    pub fn settle(&mut self, ms: u64) {
        let end = self.now + ms;
        let is_opening = self.opening.is_some();
        for _ in 0..10 {
            let mut waker = Context::from_waker(Waker::noop());
            if let Some(opening) = &mut self.opening
                && let Poll::Ready(opened) = opening.as_mut().poll(&mut waker)
            {
                self.opening = None;
                self.saved = opened.as_ref().map_or(Value::Null, S::saved);
                *self.cx.work.state.borrow_mut() = opened.ok();
                self.shared.borrow_mut().changed = true;
            }
            let spawned = std::mem::take(&mut self.shared.borrow_mut().spawned);
            self.works
                .extend(spawned.into_iter().map(|work| (None, work)));
            for (place, mut work) in std::mem::take(&mut self.works) {
                match work.as_mut().poll(&mut waker) {
                    Poll::Ready(ended) => self.ended(place, ended),
                    Poll::Pending => self.works.push((place, work)),
                }
            }
        }
        // At once, such as the number of a task: were it lost, the task would be started again.
        let is_saved = std::mem::take(&mut self.has_answer) && self.save();
        if std::mem::take(&mut self.shared.borrow_mut().changed) {
            self.now += if is_opening || is_saved { 0 } else { GATHER_MS };
            self.draw();
        }
        if let Some(at) = self.save_at.filter(|at| *at <= end) {
            self.now = at;
            self.save_at = None;
            if self.save() {
                self.draw();
            }
        }
        self.now = end;
    }

    /// Whether there was something to save. The state of a view that fails is no good to begin with.
    fn save(&mut self) -> bool {
        let state = self.cx.work.state.borrow().as_ref().map(S::saved);
        let Some(state) = state.filter(|state| !self.is_view_broken && *state != self.saved) else {
            return false;
        };
        self.saved = state.clone();
        let mut shared = self.shared.borrow_mut();
        shared.next_call += 1;
        let id = shared.next_call;
        let call = json!({ "name": "saveState", "state": state, "id": id });
        shared.calls.push(call);
        shared.changed = true;
        true
    }

    /// The drawing of how everything is now, which nobody was told yet.
    fn newest(&self) -> Option<Drawing<S>> {
        let state = self.cx.work.state.borrow();
        let mut next = Drawing::new(self.runs.clone());
        let children = place(state.as_ref()?.view(Ui::default()), "", &mut next);
        if let Some(error) = &next.failed {
            let problem = format!("The screen could not be drawn again: {error}");
            let mut last = self.told.as_ref()?.below(&problem);
            last.failed = next.failed;
            return Some(last);
        }
        let failures: Vec<_> = self.lost.iter().chain(&self.failure).cloned().collect();
        let banners = match failures.is_empty() {
            true => vec![],
            false => vec![next.banner("failure", &failures.join("\n"), true)],
        };
        Some(next.finish(banners, children))
    }

    fn draw(&mut self) {
        let Some(next) = self.newest() else { return };
        let mut update = next.changes_since(self.told.as_ref().filter(|_| !self.is_asked));
        self.take_calls(&mut update);
        self.is_asked = false;
        self.is_view_broken = next.failed.is_some();
        self.save_at.get_or_insert(self.now + SAVE_AFTER_MS);
        // What was drawn first with a state was noted in the drawing.
        self.runs = next.runs.clone();
        self.runs.keep_only(|id| next.identity_of(id));
        self.ages.retain(|id, _| next.elements.contains_key(id));
        for id in &next.order {
            let identity = next.identity_of(id).unwrap_or_default();
            if self
                .ages
                .get(id)
                .is_none_or(|(known, _)| *known != identity)
            {
                self.ages.insert(id.clone(), (identity, self.version + 1));
            }
        }
        self.told = Some(next);
        if update.is_empty() && self.answered == self.heard {
            return;
        }
        self.version += 1;
        self.answered = self.heard;
        let mut whole = json!({ "version": self.version, "answers": self.heard });
        for (name, value) in update {
            whole[name] = value;
        }
        self.updates.push(whole);
    }

    /// The new calls; with a whole update all that have no answer, as they may have been lost on the way.
    fn take_calls(&mut self, update: &mut Map<String, Value>) {
        let mut calls = std::mem::take(&mut self.shared.borrow_mut().calls);
        self.waiting.extend(calls.iter().cloned());
        if self.is_asked {
            calls = self.waiting.clone();
        }
        if !calls.is_empty() {
            update.insert("calls".to_owned(), json!(calls));
        }
    }
}

/// Where what the handler of a message says can stand.
fn place_of<S>(kind: &str, message: &Value, drawing: &Drawing<S>) -> Option<Place> {
    let text = |name: &str| message[name].as_str().unwrap_or_default().to_owned();
    let (id, row) = (text("id"), text("row"));
    if kind == "edit" {
        return Some(Place::new(&id, &row, &text("column")));
    }
    if kind == "press" && !row.is_empty() {
        return Some(Place::new(&id, &row, &text("action")));
    }
    let element = drawing.elements.get(&id)?;
    let has_errors = ["button", "textField", "checkbox", "select"];
    let has_errors = has_errors.iter().any(|one| element["type"] == *one);
    has_errors.then(|| Place::new(&id, "", ""))
}
