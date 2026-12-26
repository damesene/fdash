//! The configuration folder of a test, and short ways to look at results.

use std::path::{Path, PathBuf};

use fdash_application::SettingsDocument;
use fdash_domain::{DomainError, DomainErrorCode};
use fdash_json::Json;
use tempfile::TempDir;

/// A configuration folder of one test, removed with it. Files are named by their path in it.
pub(crate) struct ConfigFolder(TempDir);

impl ConfigFolder {
    pub(crate) fn new() -> Self {
        Self(tempfile::tempdir().unwrap())
    }

    pub(crate) fn path(&self) -> &Path {
        self.0.path()
    }

    pub(crate) fn file(&self, name: &str) -> PathBuf {
        self.0.path().join(name)
    }

    pub(crate) fn write(&self, name: &str, text: &str) {
        let file = self.file(name);
        std::fs::create_dir_all(file.parent().unwrap()).unwrap();
        std::fs::write(file, text).unwrap();
    }

    pub(crate) fn read(&self, name: &str) -> String {
        std::fs::read_to_string(self.file(name)).unwrap()
    }

    /// The content of a JSON file as compact text.
    pub(crate) fn json(&self, name: &str) -> String {
        json(&self.read(name)).to_text()
    }

    /// The names in a folder, sorted.
    pub(crate) fn names(&self, folder: &str) -> Vec<String> {
        let entries = std::fs::read_dir(self.file(folder)).unwrap();
        let names = entries.map(|entry| entry.unwrap().file_name().into_string().unwrap());
        let mut names: Vec<String> = names.collect();
        names.sort();
        names
    }

    pub(crate) fn exists(&self, name: &str) -> bool {
        self.file(name).exists()
    }
}

pub(crate) fn json(text: &str) -> Json {
    Json::parse(text).unwrap()
}

/// Settings with values for Everywhere and for the phone, each a JSON object; an empty one is no set.
pub(crate) fn settings(values: &str, phone: &str) -> SettingsDocument {
    let object = |text| json(text).as_object().unwrap().clone();
    let phone = Some(object(phone)).filter(|phone| !phone.is_empty());
    let sets = phone.into_iter().map(|phone| ("phone", phone)).collect();
    SettingsDocument {
        values: object(values),
        sets,
    }
}

/// The code an operation failed with.
pub(crate) fn code<T>(result: &Result<T, DomainError>) -> Option<DomainErrorCode> {
    result.as_ref().err().map(|error| error.code)
}

/// A detail of the error as JSON text, empty without one.
pub(crate) fn detail<T>(result: &Result<T, DomainError>, name: &str) -> String {
    let details = result
        .as_ref()
        .err()
        .and_then(|error| error.details.as_ref());
    let value = details.and_then(|details| details.get(name));
    value.map_or_default(Json::to_text)
}
