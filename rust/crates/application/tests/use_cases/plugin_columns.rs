//! The columns of plugins and what is kept of their values.

use fdash_application::plugins::{ColumnType, ManifestColumn, PluginCaller};
use fdash_application::ports::{ComputeColumn, PluginGuestAnswer, PluginGuestCall};
use fdash_application::testing::{test_manifest, test_path as p};
use fdash_application::use_cases::{MAX_COLUMN_BATCH, PluginColumnValue};
use fdash_domain::{DeviceKind, DomainError, DomainErrorCode, EntryKind, UserIdentity, VfsPath};
use fdash_json::Json;

use super::plugin_core::{PluginCore, builtin, code, guest, plugin_error};

const YEAR: &str = "movies.year";
const GENRE: &str = "movies.genre";

/// `answer` gives the values of a call.
fn setup(
    answer: impl Fn(&ComputeColumn, &PluginCaller) -> Vec<Json> + Send + Sync + 'static,
) -> PluginCore {
    let mut manifest = test_manifest("movies");
    let columns = [(YEAR, ColumnType::Number), (GENRE, ColumnType::Text)];
    let columns = columns.map(|(id, column_type)| ManifestColumn {
        id: id.to_owned(),
        title: id.into(),
        column_type,
    });
    manifest.contributes.columns = columns.into();
    let test = PluginCore::new([builtin(manifest)]);
    test.core
        .media
        .seed_file("/a.txt", "a")
        .seed_file("/b.txt", "bb");
    test.answer_with(move |call, caller| {
        let PluginGuestCall::ComputeColumn(call) = call else {
            panic!("not a column: {call:?}");
        };
        Ok(PluginGuestAnswer::ComputeColumn(answer(call, caller)))
    });
    test
}

impl PluginCore {
    fn cells(
        &self,
        caller: impl Into<PluginCaller>,
        column: &str,
        paths: &[&str],
    ) -> Result<Vec<PluginColumnValue>, DomainError> {
        let paths: Vec<_> = paths.iter().map(|path| p(path)).collect();
        let compute = &self.use_cases.compute_plugin_column;
        self.run(compute.execute(&caller.into(), "movies", column, &paths))
    }

    /// The path, kind and size of the entries of each call.
    fn asked(&self) -> Vec<Vec<(VfsPath, EntryKind, Option<u64>)>> {
        let calls = self.calls.all().into_iter();
        let entries = calls.map(|(_, call)| match call {
            PluginGuestCall::ComputeColumn(call) => call.entries,
            other => panic!("not a column: {other:?}"),
        });
        let told = entries.map(|entries| {
            let entries = entries.into_iter();
            entries
                .map(|entry| (entry.path.clone(), entry.kind, entry.size))
                .collect()
        });
        told.collect()
    }
}

#[test]
fn asks_the_plugin_once_for_each_changed_entry_and_keeps_the_values() {
    let test = setup(|call, _| {
        let value = |kind| {
            if kind == EntryKind::File {
                2001.into()
            } else {
                "n/a".into()
            }
        };
        call.entries.iter().map(|entry| value(entry.kind)).collect()
    });
    let year = PluginColumnValue::Number(2001.0);
    let cells = test.cells(&test.owner, YEAR, &["/media/a.txt", "/media/docs"]);
    assert_eq!(cells, Ok(vec![year.clone(), PluginColumnValue::None]));
    // Only the new entry reaches the plugin.
    let more = test.cells(&test.owner, YEAR, &["/media/b.txt", "/media/a.txt"]);
    assert_eq!(more, Ok(vec![year.clone(), year]));
    let file = |path: &str, size| (p(path), EntryKind::File, Some(size));
    let folder = (p("/media/docs"), EntryKind::Directory, None);
    let expected = [
        vec![file("/media/a.txt", 1), folder],
        vec![file("/media/b.txt", 2)],
    ];
    assert_eq!(test.asked(), expected);
}

#[test]
fn keeps_the_values_of_one_user_from_another() {
    let test = setup(|call, caller| {
        let name = || caller.identity.id.as_str().into();
        call.entries.iter().map(|_| name()).collect()
    });
    let owner = UserIdentity::owner();
    for user in [&owner, &guest(), &owner] {
        let cells = test.cells(user, GENRE, &["/media/a.txt"]);
        let expected = PluginColumnValue::Text(user.id.as_str().into());
        assert_eq!(cells, Ok(vec![expected]));
    }
    assert_eq!(test.calls.len(), 2);
}

#[test]
fn keeps_the_values_of_a_phone_from_other_devices() {
    let test = setup(|call, caller| {
        let device = || caller.device.map_or("none", DeviceKind::as_str).into();
        call.entries.iter().map(|_| device()).collect()
    });
    let on = |device| PluginCaller {
        identity: UserIdentity::owner(),
        device,
    };
    let phone = Some(DeviceKind::Phone);
    for (device, value) in [(None, "none"), (phone, "phone"), (None, "none")] {
        let cells = test.cells(on(device), GENRE, &["/media/a.txt"]);
        assert_eq!(cells, Ok(vec![PluginColumnValue::Text(value.into())]));
    }
    assert_eq!(test.calls.len(), 2);
}

#[test]
fn refuses_an_undeclared_column_too_many_entries_and_a_wrong_number_of_values() {
    let test = setup(|_, _| vec![1.into(), 2.into()]);
    let refusal = |column, paths: &[&str]| code(&test.cells(&test.owner, column, paths));
    let unknown = refusal("movies.other", &["/media/a.txt"]);
    assert_eq!(unknown, Some(DomainErrorCode::NotFound));
    let many = refusal(YEAR, &["/media/a.txt"; MAX_COLUMN_BATCH + 1]);
    assert_eq!(many, Some(DomainErrorCode::ValidationError));
    let wrong = refusal(YEAR, &["/media/a.txt"]);
    assert_eq!(wrong, Some(DomainErrorCode::PluginError));
    let missing = refusal(YEAR, &["/media/none.txt"]);
    assert_eq!(missing, Some(DomainErrorCode::NotFound));
}

#[test]
fn passes_a_plugin_failure_on_and_computes_nothing_for_a_disabled_plugin() {
    let test = setup(|_, _| vec![1.into()]);
    test.answer_with(|_, _| Err(plugin_error("crashed")));
    let failed = test.cells(&test.owner, YEAR, &["/media/a.txt"]);
    assert_eq!(code(&failed), Some(DomainErrorCode::PluginError));
    assert_eq!(test.calls.take().len(), 1);
    test.disable("movies");
    let disabled = test.cells(&test.owner, YEAR, &["/media/a.txt"]);
    assert_eq!(code(&disabled), Some(DomainErrorCode::PluginError));
    assert!(test.calls.is_empty());
}
