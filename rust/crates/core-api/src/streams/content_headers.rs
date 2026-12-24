//! Counterpart of `apps/server/src/transport/http/content-headers.ts`.

const BYTES: &str = "application/octet-stream";

/// The extension of a file name with its dot in lower case, as Node's `extname` finds it: none for
/// `.profile`.
pub(super) fn extension(file_name: &str) -> String {
    let name = file_name.rsplit('/').next().unwrap_or_default();
    match name.rfind('.') {
        Some(at) if at > 0 && name != ".." => name.get(at..).unwrap_or_default().to_lowercase(),
        _ => String::new(),
    }
}

/// Content type for serving a user file inline. Only passive types are named; everything else, including
/// HTML, SVG, XML and scripts, is plain bytes, so the browser never renders active content from a user
/// file in the app's origin (brief 12).
pub(super) fn inline_content_type(file_name: &str) -> &'static str {
    match extension(file_name).as_str() {
        ".txt" | ".md" | ".log" => "text/plain; charset=utf-8",
        ".json" => "application/json",
        ".pdf" => "application/pdf",
        ".png" => "image/png",
        ".jpg" | ".jpeg" => "image/jpeg",
        ".gif" => "image/gif",
        ".webp" => "image/webp",
        ".avif" => "image/avif",
        ".mp4" | ".m4v" => "video/mp4",
        ".webm" => "video/webm",
        ".mkv" => "video/x-matroska",
        ".mp3" => "audio/mpeg",
        ".m4a" => "audio/mp4",
        ".flac" => "audio/flac",
        ".ogg" => "audio/ogg",
        ".wav" => "audio/wav",
        _ => BYTES,
    }
}

/// Content type of a plugin page file by its extension; anything else is plain bytes.
pub(super) fn plugin_asset_type(file: &str) -> &'static str {
    match extension(file).as_str() {
        ".html" => "text/html; charset=utf-8",
        ".js" | ".mjs" => "text/javascript; charset=utf-8",
        ".css" => "text/css; charset=utf-8",
        ".json" | ".map" => "application/json",
        ".svg" => "image/svg+xml",
        ".png" => "image/png",
        ".jpg" | ".jpeg" => "image/jpeg",
        ".gif" => "image/gif",
        ".webp" => "image/webp",
        ".ico" => "image/x-icon",
        ".woff2" => "font/woff2",
        ".woff" => "font/woff",
        ".wasm" => "application/wasm",
        ".txt" => "text/plain; charset=utf-8",
        _ => BYTES,
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Disposition {
    Inline,
    Attachment,
}

/// `Content-Disposition` with an ASCII fallback and the exact name in `filename*` (RFC 6266).
pub(super) fn content_disposition(disposition: Disposition, file_name: &str) -> String {
    let kind = match disposition {
        Disposition::Inline => "inline",
        Disposition::Attachment => "attachment",
    };
    let mut fallback = String::new();
    let mut encoded = String::new();
    for character in file_name.chars() {
        let plain = matches!(character, ' '..='~') && !matches!(character, '"' | '\\' | '%');
        // A character outside the basic plane is two units in JavaScript, and two underscores.
        let width = if plain { 1 } else { character.len_utf16() };
        fallback.extend(std::iter::repeat_n(
            if plain { character } else { '_' },
            width,
        ));
        if character.is_ascii_alphanumeric() || "-_.!~".contains(character) {
            encoded.push(character);
        } else {
            let mut bytes = [0; 4];
            let bytes = character.encode_utf8(&mut bytes).bytes();
            encoded.extend(bytes.map(|byte| format!("%{byte:02X}")));
        }
    }
    format!("{kind}; filename=\"{fallback}\"; filename*=UTF-8''{encoded}")
}

/// `Date.prototype.toUTCString`, the form of every date in HTTP, of milliseconds since 1970 (before it as
/// well: a file may be older).
pub(super) fn http_date(ms: i64) -> String {
    const WEEKDAYS: [&str; 7] = ["Thu", "Fri", "Sat", "Sun", "Mon", "Tue", "Wed"];
    const MONTHS: [&str; 12] = [
        "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec", "Jan", "Feb",
    ];
    let seconds = ms.div_euclid(1000);
    let (days, time) = (seconds.div_euclid(86_400), seconds.rem_euclid(86_400));
    // Days of the proleptic Gregorian calendar in eras of 400 years that begin on 1 March.
    let shifted = days + 719_468;
    let (era, day_of_era) = (shifted.div_euclid(146_097), shifted.rem_euclid(146_097));
    let leap_days = day_of_era / 1460 - day_of_era / 36_524 + day_of_era / 146_096;
    let year_of_era = (day_of_era - leap_days) / 365;
    let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    let month = (5 * day_of_year + 2) / 153;
    let day = day_of_year - (153 * month + 2) / 5 + 1;
    let year = year_of_era + era * 400 + i64::from(month >= 10);
    let named = |names: &[&'static str], index: i64| {
        let index = usize::try_from(index).unwrap_or_default();
        names.get(index).copied().unwrap_or_default()
    };
    let weekday = named(&WEEKDAYS, days.rem_euclid(7));
    let month = named(&MONTHS, month);
    let (hour, minute, second) = (time / 3600, time / 60 % 60, time % 60);
    let sign = if year < 0 { "-" } else { "" };
    let year = year.abs();
    format!("{weekday}, {day:02} {month} {sign}{year:04} {hour:02}:{minute:02}:{second:02} GMT")
}

#[cfg(test)]
mod tests {
    use super::Disposition::{Attachment, Inline};
    use super::{
        content_disposition, extension, http_date, inline_content_type, plugin_asset_type,
    };

    #[test]
    fn names_only_passive_types_for_user_files() {
        assert_eq!(inline_content_type("a.TXT"), "text/plain; charset=utf-8");
        assert_eq!(inline_content_type("clip.mp4"), "video/mp4");
        for active in ["a.html", "a.svg", "a.xml", "a.js", "a", ".txt"] {
            let content_type = inline_content_type(active);
            assert_eq!(content_type, "application/octet-stream", "{active}");
        }
        assert_eq!(
            plugin_asset_type("ui/index.html"),
            "text/html; charset=utf-8"
        );
    }

    #[test]
    fn finds_the_extension_as_node_does() {
        let cases = [
            ("a.b.C", ".c"),
            ("..a", ".a"),
            ("a.", "."),
            ("..", ""),
            ("a.b/c", ""),
        ];
        for (name, expected) in cases {
            assert_eq!(extension(name), expected, "{name}");
        }
    }

    #[test]
    fn a_disposition_has_an_ascii_fallback_and_the_exact_name() {
        assert_eq!(
            content_disposition(Attachment, "na\u{ef}ve \"q\" 100%\u{1f600}.txt"),
            "attachment; filename=\"na_ve _q_ 100___.txt\"; \
             filename*=UTF-8''na%C3%AFve%20%22q%22%20100%25%F0%9F%98%80.txt"
        );
        assert_eq!(
            content_disposition(Inline, "it's (1)*!.md"),
            "inline; filename=\"it's (1)*!.md\"; filename*=UTF-8''it%27s%20%281%29%2A!.md"
        );
    }

    /// The expected texts are what `new Date(ms).toUTCString()` answers in Node.
    #[test]
    fn writes_dates_as_javascript_does() {
        let cases = [
            (0, "Thu, 01 Jan 1970 00:00:00 GMT"),
            (-1, "Wed, 31 Dec 1969 23:59:59 GMT"),
            (951_782_400_000, "Tue, 29 Feb 2000 00:00:00 GMT"),
            (1_766_534_399_999, "Tue, 23 Dec 2025 23:59:59 GMT"),
            (4_107_542_400_000, "Mon, 01 Mar 2100 00:00:00 GMT"),
            (-62_198_755_200_000, "Fri, 01 Jan -0001 00:00:00 GMT"),
        ];
        for (ms, expected) in cases {
            assert_eq!(http_date(ms), expected);
        }
    }
}
