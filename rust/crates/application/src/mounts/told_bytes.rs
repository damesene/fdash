//! Holds the bytes a mount's provider gives to the length it told.

use bytes::Bytes;
use fdash_domain::{DomainError, DomainErrorCode, VfsPath};
use futures_util::{StreamExt as _, stream};

use crate::ports::{ByteSource, ReadOptions};

/// How many bytes a read of a mounted file has to give.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) struct ToldLength {
    least: u64,
    /// `None` when neither the reader nor the provider named an end.
    most: Option<u64>,
}

impl ToldLength {
    /// `size` is that of the file as the provider tells it, when it does.
    pub(super) fn of(options: ReadOptions, size: Option<u64>) -> Self {
        let range = options.range.unwrap_or_default();
        let from_start = |end: u64| end.saturating_sub(range.start);
        let (asked, there) = (range.end.map(from_start), size.map(from_start));
        if let Some(asked) = asked.filter(|_| !options.at_most) {
            return Self {
                least: asked,
                most: Some(asked),
            };
        }
        let most = asked.into_iter().chain(there).min();
        Self {
            least: there.and(most).unwrap_or(0),
            most,
        }
    }

    /// `bytes`, which fail when they are fewer or more. The last piece waits for the end: whoever counts
    /// the bytes stops there and would not hear that more came. `path` and `plugin_id` are for the error.
    pub(super) fn hold(self, bytes: ByteSource, path: &VfsPath, plugin_id: &str) -> ByteSource {
        let state = Held {
            bytes: Some(bytes),
            given: 0,
            last: None,
            told: self,
            path: path.clone(),
            plugin_id: plugin_id.to_owned(),
        };
        stream::unfold(state, |mut state| async {
            let next = state.next().await?;
            Some((next, state))
        })
        .boxed()
    }
}

struct Held {
    /// `None` once it ended or failed.
    bytes: Option<ByteSource>,
    given: u64,
    last: Option<Bytes>,
    told: ToldLength,
    path: VfsPath,
    plugin_id: String,
}

impl Held {
    async fn next(&mut self) -> Option<Result<Bytes, DomainError>> {
        loop {
            let Some(chunk) = self.bytes.as_mut()?.next().await else {
                self.bytes = None;
                if self.given < self.told.least {
                    return Some(Err(self.wrong("fewer")));
                }
                return self.last.take().map(Ok);
            };
            let chunk = match chunk {
                Ok(chunk) if chunk.is_empty() => continue,
                Ok(chunk) => chunk,
                Err(error) => {
                    self.bytes = None;
                    return Some(Err(error));
                }
            };
            let length = u64::try_from(chunk.len()).unwrap_or(u64::MAX);
            self.given = self.given.saturating_add(length);
            if self.told.most.is_some_and(|most| self.given > most) {
                self.bytes = None;
                return Some(Err(self.wrong("more")));
            }
            if self.told.most != Some(self.given) {
                return Some(Ok(chunk));
            }
            self.last = Some(chunk);
        }
    }

    fn wrong(&self, how: &str) -> DomainError {
        let message = format!("The plugin gave {how} bytes of the file than it told");
        DomainError::new(DomainErrorCode::PluginError, message).with_details([
            ("pluginId", self.plugin_id.as_str().into()),
            ("path", self.path.to_string().into()),
            ("reason", "wrongSize".into()),
        ])
    }
}

#[cfg(test)]
mod tests {
    use futures_util::TryStreamExt as _;

    use super::*;
    use crate::testing::{run, test_path};

    const ALL: ReadOptions = ReadOptions {
        range: None,
        at_most: false,
        now: false,
    };

    /// The bytes that come of `pieces`, or the message of the failure.
    fn held(
        options: ReadOptions,
        size: Option<u64>,
        pieces: &[&'static str],
    ) -> Result<String, String> {
        let pieces: Vec<_> = pieces.iter().map(|piece| Ok((*piece).into())).collect();
        let bytes = stream::iter(pieces).boxed();
        let held = ToldLength::of(options, size).hold(bytes, &test_path("/media/a"), "acme");
        let parts: Result<Vec<Bytes>, _> = run(held.try_collect());
        let parts = parts.map_err(|error| error.message)?;
        Ok(String::from_utf8(parts.concat()).unwrap())
    }

    fn failed(how: &str) -> Result<String, String> {
        Err(format!(
            "The plugin gave {how} bytes of the file than it told"
        ))
    }

    #[test]
    fn a_whole_file_has_the_size_that_was_told() {
        assert_eq!(held(ALL, Some(4), &["ab", "", "cd"]), Ok("abcd".to_owned()));
        assert_eq!(held(ALL, Some(0), &[]), Ok(String::new()));
        assert_eq!(held(ALL, Some(4), &["ab", "c"]), failed("fewer"));
        assert_eq!(held(ALL, Some(4), &["ab", "cde"]), failed("more"));
        assert_eq!(held(ALL, Some(4), &["abcd", "e"]), failed("more"));
        // Nothing was told.
        assert_eq!(held(ALL, None, &["ab", "c"]), Ok("abc".to_owned()));
    }

    #[test]
    fn a_range_is_whole_unless_it_may_reach_past_the_end() {
        let range = ReadOptions::between(2, 6);
        assert_eq!(held(range, None, &["cdef"]), Ok("cdef".to_owned()));
        assert_eq!(held(range, None, &["cd"]), failed("fewer"));
        assert_eq!(held(range, None, &["cdefg"]), failed("more"));
        let at_most = ReadOptions {
            at_most: true,
            ..range
        };
        assert_eq!(held(at_most, Some(4), &["cd"]), Ok("cd".to_owned()));
        assert_eq!(held(at_most, Some(4), &["c"]), failed("fewer"));
        assert_eq!(held(at_most, Some(4), &["cde"]), failed("more"));
        assert_eq!(held(at_most, Some(1), &[]), Ok(String::new()));
        assert_eq!(held(at_most, None, &["c"]), Ok("c".to_owned()));
        assert_eq!(held(at_most, None, &["cdefg"]), failed("more"));
    }

    #[test]
    fn no_byte_past_the_told_length_and_no_last_one_before_the_end_is_passed_on() {
        let pieces = ["ab", "cd", "e"].map(|piece| Ok(piece.into()));
        let bytes = stream::iter(pieces).boxed();
        let held = ToldLength::of(ALL, Some(4)).hold(bytes, &test_path("/media/a"), "acme");
        let parts: Vec<Result<Bytes, DomainError>> = run(held.collect());
        assert_eq!(parts.len(), 2);
        assert_eq!(parts[0], Ok("ab".into()));
        let error = parts[1].clone().unwrap_err();
        assert_eq!(error.code, DomainErrorCode::PluginError);
        let details = error.details.unwrap();
        assert_eq!(details.get("pluginId"), Some(&"acme".into()));
    }
}
