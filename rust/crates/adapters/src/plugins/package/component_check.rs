//! Whether the WebAssembly component in a package was built for a version of the plugin API that runs on this fdash:
//! the range in the manifest is what its author wrote, the file says what it is.
//!
//! The server reads the file before the owner has confirmed anything, so it is read in pieces and within limits.

use std::io::{self, Read, Seek, SeekFrom};
use std::ops::Range;

use fdash_application::plugins::{ComponentApi, ComponentInterfaces};
use wasmparser::{Chunk, ComponentExternName, Encoding, Parser, Payload};

/// Imports and exports of the component together; the plugin API has about twenty.
const MAX_INTERFACES: usize = 1_000;
const MAX_NAME_BYTES: usize = 1_000;
/// Components open around each other.
const MAX_LEVELS: usize = 100;
/// One section of a component, which is in memory as a whole. The code and data of a plugin are in modules, which
/// are not read.
const MAX_SECTION_BYTES: usize = 16 << 20;
const PIECE_BYTES: usize = 64 << 10;

const NO_COMPONENT: &str = "The server entry is not a WebAssembly component";

/// Why the names of a component could not be read.
enum Stop {
    Disk(io::Error),
    Refused(String),
}

impl From<io::Error> for Stop {
    fn from(error: io::Error) -> Self {
        Self::Disk(error)
    }
}

fn no_component() -> Stop {
    Stop::Refused(NO_COMPONENT.to_owned())
}

/// Why the file cannot run here.
pub(super) fn component_problem(
    file: impl Read + Seek,
    api: ComponentApi<'_>,
) -> io::Result<Option<String>> {
    match interfaces(file) {
        Ok(component) => Ok(api.problem(&component)),
        Err(Stop::Refused(problem)) => Ok(Some(problem)),
        Err(Stop::Disk(error)) => Err(error),
    }
}

/// The part of the file that is in memory.
struct Pieces<F> {
    file: F,
    length: u64,
    buffer: Vec<u8>,
    /// Where in the buffer the next section begins.
    at: usize,
    is_whole: bool,
}

impl<F: Read + Seek> Pieces<F> {
    fn new(mut file: F) -> io::Result<Self> {
        let length = file.seek(SeekFrom::End(0))?;
        file.rewind()?;
        Ok(Self {
            file,
            length,
            buffer: Vec::new(),
            at: 0,
            is_whole: false,
        })
    }

    fn rest(&self) -> &[u8] {
        self.buffer.get(self.at..).unwrap_or_default()
    }

    /// Reads on, at least `missing` bytes if the file has them.
    fn read_on(&mut self, missing: usize) -> Result<(), Stop> {
        self.buffer.drain(..self.at);
        self.at = 0;
        if self.buffer.len().saturating_add(missing) > MAX_SECTION_BYTES {
            return Err(Stop::Refused(format!(
                "The component has a section of more than {} MB",
                MAX_SECTION_BYTES >> 20
            )));
        }
        let piece = u64::try_from(missing.max(PIECE_BYTES)).unwrap_or(u64::MAX);
        let read = self
            .file
            .by_ref()
            .take(piece)
            .read_to_end(&mut self.buffer)?;
        self.is_whole = read == 0;
        Ok(())
    }

    /// Passes over bytes, which the caller knows to be in the file.
    fn skip(&mut self, bytes: u64) -> io::Result<()> {
        let here = self.rest().len();
        match usize::try_from(bytes) {
            Ok(bytes) if bytes <= here => self.at += bytes,
            _ => {
                let beyond = bytes.saturating_sub(u64::try_from(here).unwrap_or(u64::MAX));
                self.buffer.clear();
                self.at = 0;
                self.file
                    .seek_relative(i64::try_from(beyond).unwrap_or(i64::MAX))?;
            }
        }
        Ok(())
    }
}

/// A component that is being read, and where it ends in the file.
struct Open {
    parser: Parser,
    end: u64,
}

/// What comes after a payload.
enum Next {
    Section,
    /// The bytes of a module.
    Skip(u64),
    Enter(Open),
    Leave,
}

/// What the component itself imports and exports, not the modules and components inside it.
fn interfaces(file: impl Read + Seek) -> Result<ComponentInterfaces, Stop> {
    let mut pieces = Pieces::new(file)?;
    let mut found = Names::default();
    let mut around: Vec<Open> = Vec::new();
    let mut open = Open {
        parser: Parser::new(0),
        end: pieces.length,
    };
    loop {
        let parsed = open.parser.parse(pieces.rest(), pieces.is_whole);
        let (consumed, payload) = match parsed.map_err(|_| no_component())? {
            Chunk::NeedMoreData(missing) => {
                pieces.read_on(missing)?;
                continue;
            }
            Chunk::Parsed { consumed, payload } => (consumed, payload),
        };
        let next = found.take(payload, open.end, around.is_empty())?;
        pieces.at += consumed;
        match next {
            Next::Section => {}
            Next::Skip(bytes) => pieces.skip(bytes)?,
            Next::Enter(inner) => {
                if around.len() + 1 >= MAX_LEVELS {
                    return Err(Stop::Refused(format!(
                        "The component has more than {MAX_LEVELS} components inside each other"
                    )));
                }
                around.push(std::mem::replace(&mut open, inner));
            }
            Next::Leave => match around.pop() {
                Some(outer) => open = outer,
                None => return Ok(found.0),
            },
        }
    }
}

#[derive(Default)]
struct Names(ComponentInterfaces);

impl Names {
    /// Keeps the names of the outermost component. `end` is where the open one ends.
    fn take(&mut self, payload: Payload<'_>, end: u64, is_outermost: bool) -> Result<Next, Stop> {
        match payload {
            Payload::Version { encoding, .. } if encoding != Encoding::Component => {
                return Err(no_component());
            }
            Payload::ModuleSection {
                unchecked_range, ..
            } => return Ok(Next::Skip(length_within(&unchecked_range, end)?)),
            Payload::ComponentSection {
                parser,
                unchecked_range,
            } => {
                length_within(&unchecked_range, end)?;
                let end = unchecked_range.end;
                return Ok(Next::Enter(Open { parser, end }));
            }
            Payload::End(_) => return Ok(Next::Leave),
            Payload::ComponentImportSection(imports) if is_outermost => {
                for import in imports {
                    let name = self.checked(&import.map_err(|_| no_component())?.name)?;
                    self.0.imports.push(name);
                }
            }
            Payload::ComponentExportSection(exports) if is_outermost => {
                for export in exports {
                    let name = self.checked(&export.map_err(|_| no_component())?.name)?;
                    self.0.exports.push(name);
                }
            }
            _ => {}
        }
        Ok(Next::Section)
    }

    /// The name, if there is room for it.
    fn checked(&self, name: &ComponentExternName<'_>) -> Result<String, Stop> {
        if self.0.imports.len() + self.0.exports.len() >= MAX_INTERFACES {
            return Err(Stop::Refused(format!(
                "The component has more than {MAX_INTERFACES} imports and exports"
            )));
        }
        if name.name.len() > MAX_NAME_BYTES {
            return Err(Stop::Refused(format!(
                "The component imports or exports a name of more than {MAX_NAME_BYTES} bytes"
            )));
        }
        Ok(name.name.to_owned())
    }
}

/// The length of a part, which must end before what it is in does (at `end`).
fn length_within(part: &Range<u64>, end: u64) -> Result<u64, Stop> {
    if part.end > end {
        return Err(no_component());
    }
    Ok(part.end.saturating_sub(part.start))
}

#[cfg(test)]
mod tests {
    use std::io::Cursor;

    use super::{
        ComponentApi, MAX_INTERFACES, MAX_LEVELS, MAX_NAME_BYTES, MAX_SECTION_BYTES, NO_COMPONENT,
        component_problem,
    };

    const HEADER: &[u8] = b"\0asm\x0d\0\x01\0";
    const MODULE: &[u8] = b"\0asm\x01\0\0\0";

    fn number(mut value: usize) -> Vec<u8> {
        let mut bytes = Vec::new();
        loop {
            let low = u8::try_from(value & 0x7f).unwrap();
            value >>= 7;
            if value == 0 {
                bytes.push(low);
                return bytes;
            }
            bytes.push(low | 0x80);
        }
    }

    fn section(id: u8, content: &[u8]) -> Vec<u8> {
        [&[id], &*number(content.len()), content].concat()
    }

    /// Imports of the first type, an empty instance.
    fn imports(names: &[String]) -> Vec<u8> {
        let mut content = number(names.len());
        for name in names {
            content.push(0);
            content.extend(number(name.len()));
            content.extend(name.as_bytes());
            content.extend([5, 0]);
        }
        section(10, &content)
    }

    fn component(sections: &[Vec<u8>]) -> Vec<u8> {
        [HEADER.to_vec(), sections.concat()].concat()
    }

    fn importing(count: usize, name: impl Fn(usize) -> String) -> Vec<u8> {
        let names: Vec<_> = (0..count).map(name).collect();
        component(&[section(7, b"\x01\x42\0"), imports(&names)])
    }

    fn problem(file: Vec<u8>) -> String {
        let api = ComponentApi {
            package: "acme:api",
            version: "0.6.0",
        };
        let problem = component_problem(Cursor::new(file), api).unwrap();
        problem.unwrap()
    }

    #[test]
    fn stops_at_too_many_imports() {
        let most = problem(importing(MAX_INTERFACES, |at| format!("wasi:x/i{at}")));
        assert!(most.contains("does not offer: wasi:x/i0, "), "{most}");
        let more = problem(importing(MAX_INTERFACES + 1, |at| format!("wasi:x/i{at}")));
        assert_eq!(more, "The component has more than 1000 imports and exports");
    }

    #[test]
    fn stops_at_a_name_that_is_too_long() {
        let name = |length: usize| move |_| format!("wasi:x/{}", "i".repeat(length - 7));
        let longest = problem(importing(1, name(MAX_NAME_BYTES)));
        assert!(longest.contains("does not offer"), "{longest}");
        let longer = problem(importing(1, name(MAX_NAME_BYTES + 1)));
        assert!(
            longer.contains("a name of more than 1000 bytes"),
            "{longer}"
        );
    }

    #[test]
    fn stops_at_too_many_components_inside_each_other() {
        let nested = |levels: usize| {
            (1..levels).fold(component(&[]), |inner, _| component(&[section(4, &inner)]))
        };
        let deepest = problem(nested(MAX_LEVELS));
        assert!(deepest.contains("must export"), "{deepest}");
        let deeper = problem(nested(MAX_LEVELS + 1));
        assert!(
            deeper.contains("more than 100 components inside"),
            "{deeper}"
        );
    }

    /// It says that it is large; the file need not be.
    #[test]
    fn stops_at_a_section_that_is_too_large() {
        let large = [HEADER, &[0], &*number(MAX_SECTION_BYTES + 1)].concat();
        assert_eq!(
            problem(large),
            "The component has a section of more than 16 MB"
        );
    }

    /// Its size is that of its code and data, so it is passed over, whatever the pieces are.
    #[test]
    fn passes_over_modules_and_reads_what_follows() {
        let filled = |bytes| [MODULE.to_vec(), section(0, &vec![0; bytes])].concat();
        for bytes in [10, 70_000, MAX_SECTION_BYTES + 1] {
            let parts = [
                section(1, &filled(bytes)),
                section(7, b"\x01\x42\0"),
                imports(&["wasi:x/after".to_owned()]),
            ];
            let found = problem(component(&parts));
            assert!(found.contains("wasi:x/after"), "{found}");
        }
    }

    #[test]
    fn a_part_that_ends_after_what_it_is_in_makes_no_component() {
        let cut = [HEADER, &[1, 100], MODULE].concat();
        assert_eq!(problem(cut.clone()), NO_COMPONENT);
        let outer = component(&[section(4, &cut), section(0, &[0; 200])]);
        assert_eq!(problem(outer), NO_COMPONENT);
        let inner = [HEADER, &[4, 100], HEADER].concat();
        let outer = component(&[section(4, &inner), section(0, &[0; 200])]);
        assert_eq!(problem(outer), NO_COMPONENT);
    }
}
