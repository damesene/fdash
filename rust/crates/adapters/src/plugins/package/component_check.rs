//! Whether the WebAssembly component in a package can start on this fdash: the range in the manifest is what its author
//! wrote, the file says what it was built for.

use fdash_application::plugins::{ComponentApi, ComponentInterfaces};
use wasmparser::{Encoding, Parser, Payload};

/// Why the file cannot run here.
pub(super) fn component_problem(file: &[u8], api: ComponentApi<'_>) -> Option<String> {
    match interfaces(file) {
        Some(component) => api.problem(&component),
        None => Some("The server entry is not a WebAssembly component".to_owned()),
    }
}

/// What the component itself imports and exports, not the modules and components inside it. `None` for any other file.
fn interfaces(file: &[u8]) -> Option<ComponentInterfaces> {
    let mut found = ComponentInterfaces::default();
    // How many modules and components are open around what comes next.
    let mut inside = 0_usize;
    for payload in Parser::new(0).parse_all(file) {
        match payload.ok()? {
            Payload::Version { encoding, .. } if inside == 0 => {
                (encoding == Encoding::Component).then_some(())?;
            }
            Payload::ModuleSection { .. } | Payload::ComponentSection { .. } => inside += 1,
            Payload::End(_) => inside = inside.saturating_sub(1),
            Payload::ComponentImportSection(imports) if inside == 0 => {
                for import in imports {
                    found.imports.push(import.ok()?.name.name.to_owned());
                }
            }
            Payload::ComponentExportSection(exports) if inside == 0 => {
                for export in exports {
                    found.exports.push(export.ok()?.name.name.to_owned());
                }
            }
            _ => {}
        }
    }
    Some(found)
}
