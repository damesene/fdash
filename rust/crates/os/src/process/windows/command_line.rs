//! No counterpart: arguments and environment in the form that `CreateProcessW` takes.

use std::cmp::Ordering;
use std::ffi::{OsStr, OsString};
use std::io;
use std::os::windows::ffi::{OsStrExt, OsStringExt};

use super::wide;

const QUOTE: u16 = b'"' as u16;
const BACKSLASH: u16 = b'\\' as u16;

/// One line from which the C runtime of the child gets the same arguments again.
pub(super) fn command_line(program: &OsStr, args: &[OsString]) -> io::Result<Vec<u16>> {
    let mut line = Vec::new();
    for arg in std::iter::once(program).chain(args.iter().map(OsString::as_os_str)) {
        if !line.is_empty() {
            line.push(b' '.into());
        }
        append_quoted(&mut line, arg);
    }
    wide(&OsString::from_wide(&line))
}

/// Backslashes are ordinary unless a quote follows: then each is doubled, and the quote escaped.
fn append_quoted(line: &mut Vec<u16>, arg: &OsStr) {
    line.push(QUOTE);
    let mut backslashes = 0;
    for unit in arg.encode_wide() {
        if unit == QUOTE {
            line.extend(std::iter::repeat_n(BACKSLASH, backslashes + 1));
        }
        backslashes = if unit == BACKSLASH {
            backslashes + 1
        } else {
            0
        };
        line.push(unit);
    }
    line.extend(std::iter::repeat_n(BACKSLASH, backslashes));
    line.push(QUOTE);
}

/// `name=value` texts, each ended by a zero, in the order Windows wants, and one more zero.
pub(super) fn environment_block(variables: &[(OsString, OsString)]) -> io::Result<Vec<u16>> {
    let mut sorted: Vec<_> = variables.iter().collect();
    sorted.sort_by(|(a, _), (b, _)| compare_names(a, b));
    let mut block = Vec::new();
    for (name, value) in sorted {
        let mut entry = name.clone();
        entry.push("=");
        entry.push(value);
        block.extend(wide(&entry)?);
    }
    if block.is_empty() {
        block.push(0);
    }
    block.push(0);
    Ok(block)
}

fn compare_names(a: &OsStr, b: &OsStr) -> Ordering {
    let upper = |name: &OsStr| name.to_string_lossy().to_uppercase();
    upper(a).encode_utf16().cmp(upper(b).encode_utf16())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn line(args: &[&str]) -> String {
        let args: Vec<OsString> = args.iter().map(OsString::from).collect();
        let line = command_line(OsStr::new("p"), &args).expect("a valid line");
        String::from_utf16_lossy(&line)
    }

    #[test]
    fn arguments_are_quoted_as_the_c_runtime_reads_them() {
        assert_eq!(line(&["a b", ""]), "\"p\" \"a b\" \"\"\0");
        assert_eq!(line(&[r#"say "hi""#]), "\"p\" \"say \\\"hi\\\"\"\0");
        assert_eq!(
            line(&[r"C:\a\", r#"\\""#]),
            "\"p\" \"C:\\a\\\\\" \"\\\\\\\\\\\"\"\0"
        );
    }

    #[test]
    fn a_zero_in_an_argument_is_refused() {
        assert!(command_line(OsStr::new("p"), &["a\0b".into()]).is_err());
    }

    #[test]
    fn the_environment_is_sorted_and_ends_with_two_zeros() {
        let variables = [("b", "1"), ("A", "x=y")].map(|(name, value)| (name.into(), value.into()));
        let block = environment_block(&variables).expect("a valid block");
        assert_eq!(String::from_utf16_lossy(&block), "A=x=y\0b=1\0\0");
        assert_eq!(environment_block(&[]).expect("a valid block"), [0, 0]);
    }
}
