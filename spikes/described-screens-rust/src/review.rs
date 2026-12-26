//! Elements to review a long list: a filter with counts, a list beside its details, cards, a footer.
use std::rc::Rc;

use serde_json::{Value, json};

use crate::{
    Cx, Part, Ui,
    session::screen_changed,
    ui::{Describer, IntoWork, Listener, place},
};

/// One of the choices of a filter.
pub struct Choice(Value);

impl Choice {
    pub fn new(key: &str, label: &str) -> Self {
        Self(json!({ "key": key, "label": label }))
    }
    pub fn count(self, count: usize) -> Self {
        self.with("count", json!(count))
    }
    pub fn warning(self) -> Self {
        self.with("tone", json!("warning"))
    }
    fn with(mut self, name: &str, value: Value) -> Self {
        self.0[name] = value;
        self
    }
}

/// The details of what was chosen in a list.
pub struct Details<'a, S> {
    /// Which record it is: with another one the fields are other fields.
    pub key: String,
    pub title: String,
    pub parts: Vec<Part<'a, S>>,
    /// Where there is no room for both, whether they cover the list.
    pub open: bool,
}

pub struct Card<S> {
    says: Value,
    on_open: Listener<S>,
}

impl<S: 'static> Card<S> {
    pub fn new<R: IntoWork>(
        key: &str,
        title: &str,
        on_open: impl Fn(&mut S, &Cx<S>) -> R + 'static,
    ) -> Self {
        Self {
            says: json!({ "key": key, "title": title }),
            on_open: Rc::new(move |this, _, cx| on_open(this, cx).into_work()),
        }
    }
    pub fn subtitle(self, subtitle: &str) -> Self {
        self.with("subtitle", json!(subtitle))
    }
    pub fn selected(self, is_selected: bool) -> Self {
        if is_selected {
            self.with("selected", json!(true))
        } else {
            self
        }
    }
    fn with(mut self, name: &str, value: Value) -> Self {
        self.says[name] = value;
        self
    }
}

impl<S: 'static> Ui<S> {
    pub fn filter<'a, R: IntoWork>(
        self,
        label: &'a str,
        value: &'a str,
        choices: Vec<Choice>,
        on_change: impl Fn(&mut S, &str, &Cx<S>) -> R + 'static,
    ) -> Part<'a, S> {
        Part::new(move |id, to| {
            let options: Vec<_> = choices.into_iter().map(|Choice(says)| says).collect();
            let keys: Vec<_> = options.iter().map(|says| says["key"].clone()).collect();
            to.add(id, json!({ "type": "filter", "id": id, "label": label, "value": value, "options": options }));
            let change =
                move |this: &mut S, message: &Value, cx: &Cx<S>| match message["value"].as_str() {
                    Some(chosen) if keys.iter().any(|key| key == chosen) => {
                        on_change(this, chosen, cx).into_work()
                    }
                    _ => Ok(None),
                };
            to.listen(id, "change", Rc::new(change));
        })
    }

    /// A list and the details of what was chosen in it, beside each other or over each other, as there is room.
    pub fn split<'a, R: IntoWork>(
        self,
        main: Vec<Part<'a, S>>,
        details: Option<Details<'a, S>>,
        empty: &'a str,
        on_close: impl Fn(&mut S, &Cx<S>) -> R + 'static,
    ) -> Part<'a, S> {
        Part::new(move |id, to| {
            let main = place(main, &format!("{id}.main"), to);
            let mut split = json!({ "type": "split", "id": id, "main": main, "empty": empty });
            if let Some(Details {
                key,
                title,
                parts,
                open,
            }) = details
            {
                let children = place(parts, &format!("{id}.details{}", json!(key)), to);
                split["details"] = json!({ "record": json!(key).to_string(), "title": title, "children": children });
                if open {
                    split["details"]["open"] = json!(true);
                }
                to.listen(
                    id,
                    "dismiss",
                    Rc::new(move |this, _, cx| on_close(this, cx).into_work()),
                );
            }
            to.add(id, split);
        })
    }

    /// The bar at the end of the screen, which stays in sight.
    pub fn footer(self, parts: Vec<Part<'_, S>>) -> Part<'_, S> {
        Part::new(move |id, to| {
            let children = place(parts, id, to);
            to.add(
                id,
                json!({ "type": "footer", "id": id, "children": children }),
            );
        })
    }

    pub fn cards<'a>(self, label: &'a str, cards: Vec<Card<S>>) -> Part<'a, S> {
        Part::new(move |id, to: &mut dyn Describer<S>| {
            let items: Vec<_> = cards.iter().map(|card| card.says.clone()).collect();
            to.add(
                id,
                json!({ "type": "cards", "id": id, "label": label, "items": items }),
            );
            let open = move |this: &mut S, message: &Value, cx: &Cx<S>| match cards
                .iter()
                .find(|card| card.says["key"] == message["row"])
            {
                Some(card) => (card.on_open)(this, message, cx),
                None => Err(screen_changed("")),
            };
            to.listen(id, "open", Rc::new(open));
        })
    }
}
