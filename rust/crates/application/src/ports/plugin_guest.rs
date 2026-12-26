//! The calls into plugin code and what each answers (ADR-0023).

use std::fmt;
use std::sync::Arc;

use fdash_domain::{
    DomainError, DomainErrorCode, EntryKind, EntryName, PixelSize, RenditionFormat, VfsPath,
};
use fdash_json::Json;

use super::{ByteRange, ByteSource, Placeholder};
use crate::mounts::{MountEntryInfo, MountHandle, MountPage};
use crate::plugins::{PluginAction, PluginCommandContext};
use crate::screens::ScreenLink;

/// A guest export of the plugin runtime interface (ADR-0023) and what it answers. In TypeScript the
/// type of the answer follows from the method's name.
pub trait GuestExport: Into<PluginGuestCall> + Send {
    type Answer;

    /// The answer to this export; `PLUGIN_ERROR` for the answer to another one.
    fn answer(plugin_id: &str, answer: PluginGuestAnswer) -> Result<Self::Answer, DomainError>;
}

/// Declares the calls and answers of the exports the core uses so far; the adapter maps them to and
/// from the runtime messages.
macro_rules! guest_exports {
    ($($(#[$meta:meta])* $export:ident($method:literal) -> $answer:ty;)+) => {
        /// A call into plugin code.
        #[derive(Debug, Clone)]
        pub enum PluginGuestCall {
            $($(#[$meta])* $export($export),)+
        }

        impl PluginGuestCall {
            /// The export's name in the runtime interface, for logs.
            pub fn method(&self) -> &'static str {
                match self {
                    $(Self::$export(_) => $method,)+
                }
            }
        }

        /// What a call answered, by export.
        #[derive(Debug)]
        pub enum PluginGuestAnswer {
            $($export($answer),)+
        }

        $(
            impl From<$export> for PluginGuestCall {
                fn from(call: $export) -> Self {
                    Self::$export(call)
                }
            }

            impl GuestExport for $export {
                type Answer = $answer;

                fn answer(
                    plugin_id: &str,
                    answer: PluginGuestAnswer,
                ) -> Result<$answer, DomainError> {
                    match answer {
                        PluginGuestAnswer::$export(answer) => Ok(answer),
                        _ => Err(wrong_answer(plugin_id, $method)),
                    }
                }
            }
        )+
    };
}

guest_exports! {
    Activate("lifecycle.activate") -> ();
    InvokeCommand("commands.invoke") -> PluginAction;
    OpenMount("vfs.open") -> ();
    StatMount("vfs.stat") -> MountEntryInfo;
    ListMount("vfs.listDir") -> MountPage;
    /// The file's bytes arrive on a binary stream; the result is readable after the call returned.
    ReadMount("vfs.read") -> GuestBytes;
    CloseMount("vfs.close") -> ();
    /// One JSON value per entry; the core checks them against the column's type.
    ComputeColumn("columns.compute") -> Vec<Json>;
    Render("renditions.render") -> PluginRendition;
    /// Runs as long as the screen is open (ADR-0050).
    RunScreen("screens.run") -> ();
}

#[derive(Debug, Clone)]
pub struct Activate {
    pub event: String,
}

#[derive(Debug, Clone)]
pub struct InvokeCommand {
    pub command_id: String,
    pub context: PluginCommandContext,
}

/// Opens a mount of the plugin's VFS provider `provider_id` (the id from the manifest, without the
/// plugin id). Until [`CloseMount`], the host serves the plugin's `source.read` of that mount from
/// `mount.source`.
#[derive(Debug, Clone)]
pub struct OpenMount {
    pub mount: MountHandle,
    pub provider_id: String,
    pub source_name: EntryName,
    pub source_size: u64,
}

#[derive(Debug, Clone)]
pub struct StatMount {
    pub mount: MountHandle,
    pub path: Vec<EntryName>,
}

#[derive(Debug, Clone)]
pub struct ListMount {
    pub mount: MountHandle,
    pub path: Vec<EntryName>,
    pub cursor: Option<String>,
}

#[derive(Debug, Clone)]
pub struct ReadMount {
    pub mount: MountHandle,
    pub path: Vec<EntryName>,
    pub range: Option<ByteRange>,
}

#[derive(Debug, Clone)]
pub struct CloseMount {
    pub mount: MountHandle,
}

/// Values of the plugin's column `column_id` (its full manifest id) for these entries, in order.
#[derive(Debug, Clone)]
pub struct ComputeColumn {
    pub column_id: String,
    pub entries: Vec<PluginColumnEntry>,
}

/// A rendition of a file (ADR-0034). While the call runs, the process serves the plugin's
/// `source.read` of `source.id` from `source.source`, like a mount's.
#[derive(Debug, Clone)]
pub struct Render {
    pub rendition_id: String,
    pub source: MountHandle,
    pub source_name: EntryName,
    pub source_size: u64,
    pub max_edge: u32,
    pub formats: Vec<RenditionFormat>,
}

/// An opened screen (ADR-0050): while the call runs, the process serves the plugin's `screen.next` and hears its
/// `screen.update` at `link`, whose end ends the call.
#[derive(Debug, Clone)]
pub struct RunScreen {
    pub screen_id: String,
    pub opening: Json,
    pub link: Arc<ScreenLink>,
}

/// An entry a plugin column is computed for.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PluginColumnEntry {
    pub path: VfsPath,
    pub kind: EntryKind,
    pub size: Option<u64>,
    pub mtime_ms: Option<i64>,
}

/// A plugin's rendition: the image's bytes on a stream, and what the plugin says about it.
#[derive(Debug)]
pub struct PluginRendition {
    pub format: RenditionFormat,
    pub size: PixelSize,
    /// The source image's own size, when the plugin read it.
    pub source_size: Option<PixelSize>,
    pub placeholder: Option<Placeholder>,
    pub bytes: GuestBytes,
}

/// Bytes a plugin sends.
pub struct GuestBytes(pub ByteSource);

impl fmt::Debug for GuestBytes {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str("GuestBytes")
    }
}

fn wrong_answer(plugin_id: &str, method: &str) -> DomainError {
    let message = format!("The plugin host gave another call's answer to {method}");
    DomainError::new(DomainErrorCode::PluginError, message)
        .with_details([("pluginId", plugin_id.into())])
}
