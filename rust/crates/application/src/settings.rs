//! A document of settings: the values of Everywhere and what differs in a set (ADR-0053). It is the same for a
//! user and for a plugin; the core does not know what a field means.

use fdash_domain::DeviceKind;
use fdash_json::{Json, JsonObject, Record, WireText};

/// Settings as they are stored: only what was chosen, by field. What a field is until then is up to whoever
/// declares it.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct SettingsDocument {
    /// Everywhere.
    pub values: JsonObject,
    /// What differs, by the name of the set. One this fdash does not know is kept.
    pub sets: Record<JsonObject>,
}

/// A change of one set, or of Everywhere without one.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct SettingsChange {
    /// A set is for the kind of device it is named after.
    pub set: Option<DeviceKind>,
    /// `None` puts a field back: in a set to Everywhere, else to its default.
    pub fields: Record<Option<Json>>,
}

impl SettingsChange {
    /// The change that sets fields to values; `null` puts one back.
    pub fn of(set: Option<DeviceKind>, values: JsonObject) -> Self {
        let fields = values.into_iter();
        let fields = fields.map(|(key, value)| (key, (value != Json::Null).then_some(value)));
        let fields = fields.collect();
        Self { set, fields }
    }
}

impl SettingsDocument {
    /// What differs in a set.
    pub fn set(&self, set: DeviceKind) -> Option<&JsonObject> {
        self.sets.get(set.as_str())
    }

    /// The chosen values that hold on a device: those of its set, else those of Everywhere. A field of a set
    /// stands for the whole one.
    #[must_use]
    pub fn on_device(&self, device: Option<DeviceKind>) -> JsonObject {
        let own = device.and_then(|set| self.set(set)).cloned();
        let values = self.values.clone().into_iter();
        values.chain(own.unwrap_or_default()).collect()
    }

    /// The document without these fields in any set: a field that became a secret may have been stored for one
    /// before, and a secret is the same for every device.
    #[must_use]
    pub fn only_everywhere<'a>(self, fields: impl Iterator<Item = &'a WireText>) -> Self {
        let fields: Vec<&WireText> = fields.collect();
        let sets = self.sets.into_iter().map(|(name, own)| {
            let own = own.into_iter().filter(|(key, _)| !fields.contains(&key));
            (name, own.collect::<JsonObject>())
        });
        Self {
            values: self.values,
            sets: sets.filter(|(_, own)| !own.is_empty()).collect(),
        }
    }

    /// The document after a change. In a set, what equals Everywhere is not kept, so that "differs" is true when
    /// it is chosen and choosing something twice leaves nothing behind. `defaults` are the values of the fields
    /// never chosen; one that is an empty object there is a record, which differs entry by entry.
    #[must_use]
    pub fn changed(self, change: SettingsChange, defaults: &JsonObject) -> Self {
        let Self { values, sets } = self;
        let Some(set) = change.set else {
            let values = with_fields(values, change.fields);
            return Self { values, sets };
        };
        let fields = change.fields.into_iter().map(|(key, value)| {
            let default = find(defaults, &key);
            let everywhere = find(&values, &key).or(default);
            let is_record = default.is_some_and(|value| *value == Json::Object(Record::default()));
            let value = value.and_then(|value| difference(value, everywhere, is_record));
            (key, value)
        });
        let fields = fields.collect();
        let name = set.as_str();
        let own = sets.get(name).cloned().unwrap_or_default();
        let own = with_fields(own, fields);
        let others = sets.into_iter().filter(|(other, _)| *other != *name);
        let own = (!own.is_empty()).then(|| (name.into(), own));
        let sets = others.chain(own).collect();
        Self { values, sets }
    }
}

fn find<'a>(values: &'a JsonObject, key: &WireText) -> Option<&'a Json> {
    let mut values = values.iter();
    values.find(|(name, _)| name == key).map(|(_, value)| value)
}

fn with_fields(values: JsonObject, fields: Record<Option<Json>>) -> JsonObject {
    let all = values.into_iter().map(|(key, value)| (key, Some(value)));
    let all: Record<Option<Json>> = all.chain(fields).collect();
    let kept = all.into_iter();
    kept.filter_map(|(key, value)| Some((key, value?)))
        .collect()
}

/// What of `value` is not in `everywhere`, if anything.
fn difference(value: Json, everywhere: Option<&Json>, is_record: bool) -> Option<Json> {
    match value {
        Json::Object(entries) if is_record => {
            let same = everywhere.and_then(Json::as_object);
            let differs = |key: &WireText, value: &Json| {
                same.and_then(|entries| find(entries, key)) != Some(value)
            };
            let entries = entries.into_iter();
            let entries: JsonObject = entries.filter(|(key, value)| differs(key, value)).collect();
            (!entries.is_empty()).then_some(Json::Object(entries))
        }
        value => (everywhere != Some(&value)).then_some(value),
    }
}

/// User data with its revision (D2, ADR-0019). The revision grows by one on every change; a change
/// names the revision it was based on and fails with `CONFLICT` when the data changed meanwhile, so
/// two devices never overwrite each other silently. 0 means "never stored" (defaults).
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Revisioned<T> {
    pub value: T,
    pub revision: u64,
}

#[cfg(test)]
mod tests {
    use fdash_json::{Json, JsonObject};

    use super::{SettingsChange, SettingsDocument};
    use fdash_domain::DeviceKind;

    fn object(text: &str) -> JsonObject {
        let Json::Object(object) = Json::parse(text).unwrap() else {
            panic!("{text} is no object");
        };
        object
    }

    fn defaults() -> JsonObject {
        object(r#"{"theme":"system","keys":{},"bar":{"left":[]}}"#)
    }

    /// The document after changes, each of a set or of Everywhere; `null` puts a field back.
    fn after(changes: &[(Option<DeviceKind>, &str)]) -> SettingsDocument {
        let mut document = SettingsDocument::default();
        for (set, fields) in changes {
            let change = SettingsChange::of(*set, object(fields));
            document = document.changed(change, &defaults());
        }
        document
    }

    const PHONE: Option<DeviceKind> = Some(DeviceKind::Phone);

    fn phone(document: &SettingsDocument) -> Option<&JsonObject> {
        document.set(DeviceKind::Phone)
    }

    #[test]
    fn a_set_keeps_only_what_differs_from_everywhere() {
        let document = after(&[(PHONE, r#"{"theme":"dark"}"#)]);
        assert_eq!(phone(&document), Some(&object(r#"{"theme":"dark"}"#)));
        assert!(document.values.is_empty());
        // The default counts as the value of Everywhere.
        let same = after(&[
            (PHONE, r#"{"theme":"dark"}"#),
            (PHONE, r#"{"theme":"system"}"#),
        ]);
        assert_eq!(same, SettingsDocument::default());
        let same = after(&[
            (None, r#"{"theme":"dark"}"#),
            (PHONE, r#"{"theme":"dark"}"#),
        ]);
        assert_eq!(phone(&same), None);
        let back = after(&[(PHONE, r#"{"theme":"dark"}"#), (PHONE, r#"{"theme":null}"#)]);
        assert_eq!(back, SettingsDocument::default());
    }

    #[test]
    fn a_value_of_a_set_stays_when_everywhere_becomes_equal() {
        let document = after(&[
            (PHONE, r#"{"theme":"dark"}"#),
            (None, r#"{"theme":"dark"}"#),
        ]);
        assert_eq!(phone(&document), Some(&object(r#"{"theme":"dark"}"#)));
        assert_eq!(document.values, object(r#"{"theme":"dark"}"#));
    }

    #[test]
    fn a_record_differs_by_entry_and_any_other_value_as_a_whole() {
        let everywhere = (
            None,
            r#"{"keys":{"a":["F1"],"b":["F2"]},"bar":{"left":["x"]}}"#,
        );
        let document = after(&[
            everywhere,
            (
                PHONE,
                r#"{"keys":{"a":["F1"],"b":["F9"]},"bar":{"left":[]}}"#,
            ),
        ]);
        let expected = object(r#"{"keys":{"b":["F9"]},"bar":{"left":[]}}"#);
        assert_eq!(phone(&document), Some(&expected));
        let same = after(&[everywhere, (PHONE, r#"{"keys":{"a":["F1"]}}"#)]);
        assert_eq!(phone(&same), None);
    }

    #[test]
    fn a_device_gets_its_own_values_before_those_of_everywhere() {
        let document = after(&[
            (None, r#"{"theme":"dark","size":1}"#),
            (PHONE, r#"{"theme":"light"}"#),
        ]);
        let on_phone = document.on_device(PHONE);
        assert_eq!(on_phone, object(r#"{"theme":"light","size":1}"#));
        assert_eq!(document.on_device(None), document.values);
    }

    #[test]
    fn a_field_that_belongs_to_everywhere_alone_leaves_the_sets() {
        let document = after(&[
            (None, r#"{"key":"a"}"#),
            (PHONE, r#"{"key":"b","theme":"dark"}"#),
        ]);
        let left = document.only_everywhere([&"key".into()].into_iter());
        assert_eq!(left.values, object(r#"{"key":"a"}"#));
        assert_eq!(phone(&left), Some(&object(r#"{"theme":"dark"}"#)));
        let left = left.only_everywhere([&"theme".into()].into_iter());
        assert_eq!(phone(&left), None);
    }

    #[test]
    fn a_set_this_fdash_does_not_know_is_kept() {
        let mut document = after(&[(PHONE, r#"{"theme":"dark"}"#)]);
        document.sets = document
            .sets
            .into_iter()
            .chain([("watch".into(), object(r#"{"theme":"light"}"#))])
            .collect();
        let change = SettingsChange {
            set: PHONE,
            fields: [("theme", None)].into_iter().collect(),
        };
        let document = document.changed(change, &defaults());
        assert_eq!(document.sets.len(), 1);
        assert!(document.sets.get("watch").is_some());
    }
}
