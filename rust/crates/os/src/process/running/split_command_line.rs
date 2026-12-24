//! Counterpart of `packages/adapters-node/src/process/windows-command-line.ts`.

const QUOTE: u16 = b'"' as u16;
const BACKSLASH: u16 = b'\\' as u16;
const SPACE: u16 = b' ' as u16;
const TAB: u16 = b'\t' as u16;

/// Splits a command line into its arguments the way the C runtime (and so Node) does: quotes group,
/// `\"` is a literal quote, and backslashes are ordinary unless a quote follows.
pub(super) fn split_command_line(line: &[u16]) -> Vec<Vec<u16>> {
    let mut args = Vec::new();
    let mut current: Option<Vec<u16>> = None;
    let mut quoted = false;
    let mut units = line.iter().copied().peekable();
    while let Some(unit) = units.next() {
        match unit {
            BACKSLASH => {
                let mut count = 1;
                while units.next_if_eq(&BACKSLASH).is_some() {
                    count += 1;
                }
                let escapes = units.peek() == Some(&QUOTE);
                let kept = if escapes { count / 2 } else { count };
                let arg = current.get_or_insert_default();
                arg.extend(std::iter::repeat_n(BACKSLASH, kept));
                if escapes && count % 2 == 1 {
                    arg.extend(units.next());
                }
            }
            QUOTE => {
                quoted = !quoted;
                current.get_or_insert_default();
            }
            SPACE | TAB if !quoted => args.extend(current.take()),
            _ => current.get_or_insert_default().push(unit),
        }
    }
    args.extend(current);
    args
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_line_is_split_as_the_c_runtime_does() {
        let cases: [(&str, &[&str]); 6] = [
            (
                "node.exe  main.js\t--job=1",
                &["node.exe", "main.js", "--job=1"],
            ),
            (
                r#""C:\Program Files\node.exe" "D:\my app\main.js" --job=1"#,
                &[
                    r"C:\Program Files\node.exe",
                    r"D:\my app\main.js",
                    "--job=1",
                ],
            ),
            (r#"a "" b"#, &["a", "", "b"]),
            (r#""C:\dir\\" next"#, &[r"C:\dir\", "next"]),
            (
                r#"say \"hi\" "a \"b\" c""#,
                &["say", r#""hi""#, r#"a "b" c"#],
            ),
            ("", &[]),
        ];
        for (line, expected) in cases {
            let units: Vec<u16> = line.encode_utf16().collect();
            let args: Vec<String> = split_command_line(&units)
                .iter()
                .map(|arg| String::from_utf16_lossy(arg))
                .collect();
            assert_eq!(args, expected, "{line}");
        }
    }
}
