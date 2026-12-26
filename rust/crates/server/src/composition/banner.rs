//! What the server shows first when it starts: its name in large letters and its version.

use std::io::{self, Write};

const NAME: &str = r"
  __     _           _
 / _| __| | __ _ ___| |__
| |_ / _` |/ _` / __| '_ \
|  _| (_| | (_| \__ \ | | |
|_|  \__,_|\__,_|___/_| |_|
";

/// Writes the banner. It belongs on the standard error: the standard output is the log, where each line
/// is a JSON object.
pub(super) fn write_banner(output: &mut dyn Write, version: &str) -> io::Result<()> {
    writeln!(output, "{NAME}\n fdash server {version}\n")?;
    output.flush()
}

#[cfg(test)]
mod tests {
    use super::write_banner;

    #[test]
    fn the_version_stands_below_the_name() {
        let mut output = Vec::new();
        write_banner(&mut output, "1.2.3").unwrap();
        let text = String::from_utf8(output).unwrap();
        let lines: Vec<_> = text.lines().filter(|line| !line.is_empty()).collect();
        assert_eq!(lines.len(), 6);
        assert_eq!(lines.last(), Some(&" fdash server 1.2.3"));
        // It reads the same in every terminal and in every font of a log viewer.
        assert!(text.is_ascii());
        assert!(lines.iter().all(|line| line.len() <= 80));
    }
}
