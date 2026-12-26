//! The model of described screens in Rust: what an author would write (`samples`) and what an SDK would hold.
pub mod cells;
pub mod context;
pub mod drawing;
pub mod review;
pub mod runs;
pub mod samples;
pub mod session;
pub mod table;
pub mod ui;

pub use cells::Cell;
pub use context::{AsyncCx, Cx, Error, File, Result, Task, Work};
pub use review::{Card, Choice, Details};
pub use session::Session;
pub use table::{Head, Table};
pub use ui::{Button, Part, Ui};

/// A screen of a plugin: its fields are the state, `view` says what it shows now.
pub trait Screen: Sized + 'static {
    /// Runs once for each opened screen; until it has ended fdash says that the screen loads.
    fn open(cx: AsyncCx<Self>) -> impl Future<Output = Result<Self>>;
    /// Only reads, and runs again after everything that happened.
    fn view(&self, ui: Ui<Self>) -> Vec<Part<'_, Self>>;
    /// What `cx.saved()` answers when the screen is opened again, after a restart of the plugin or of fdash.
    fn saved(&self) -> serde_json::Value {
        serde_json::Value::Null
    }
}
