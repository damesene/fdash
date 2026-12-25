//! The name filter of listings: which names a typed text matches, by parts or by word starts.

use fdash_json::is_space;
use unicode_normalization::char::{decompose_canonical, is_combining_mark};

/// The name filter of listings (owner decision 2026-12-21, brief 11.6 "Type to filter"): whether an
/// entry's display name matches what the user typed. The server applies it to `GET /fs/list?filter=`
/// before paging; the web client has the same rule for listings it holds completely.
///
/// - Case and diacritics are ignored: each character is decomposed (NFD), combining marks are
///   dropped and the rest is lower-cased, so "cesky" finds "Česky".
/// - A query without white space matches any substring of the name ("old" finds "`FoLdEr`").
/// - A query with white space is split into terms; each term must match at the start of a word of
///   the name, in order, and words may be skipped ("m f" finds "`MyFolder`", "my-folder", "my big
///   folder", never "fm").
/// - Words start after any character that is not a letter, digit or combining mark, at a change
///   from a lower-case letter to an upper-case one ("myFolder"), at the last capital of a run of
///   capitals followed by a lower-case letter ("`XMLHttp`" is "XML" and "Http") and where letters and
///   digits meet ("file2", "2files").
///
/// It is prepared once for many names.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NameFilter(Matcher);

#[derive(Debug, Clone, PartialEq, Eq)]
enum Matcher {
    Everything,
    Substring(String),
    /// Folded terms, each at the start of a word.
    Words(Vec<String>),
}

impl NameFilter {
    /// The filter for a query; an empty or blank one matches every name.
    pub fn new(query: &str) -> Self {
        let mut terms: Vec<String> = query
            .split(is_space)
            .filter(|term| !term.is_empty())
            .map(fold)
            .collect();
        Self(if query.contains(is_space) && !terms.is_empty() {
            Matcher::Words(terms)
        } else {
            terms.pop().map_or(Matcher::Everything, Matcher::Substring)
        })
    }

    pub fn matches(&self, name: &str) -> bool {
        match &self.0 {
            Matcher::Everything => true,
            Matcher::Substring(needle) => fold(name).contains(needle),
            Matcher::Words(terms) => match_words(name, terms),
        }
    }
}

fn match_words(name: &str, terms: &[String]) -> bool {
    let (text, starts) = fold_words(name);
    let begins =
        |start: usize, term: &str| text.get(start..).is_some_and(|rest| rest.starts_with(term));
    let end = terms.iter().try_fold(0, |from, term| {
        let mut later = starts.iter().filter(|start| **start >= from);
        Some(later.find(|start| begins(**start, term))? + term.len())
    });
    end.is_some()
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Class {
    Upper,
    Lower,
    Digit,
    Other,
}

impl Class {
    fn of(character: char) -> Self {
        if character.is_numeric() {
            Self::Digit
        } else if !is_letter(character) {
            Self::Other
        } else if character.is_uppercase() {
            Self::Upper
        } else {
            Self::Lower
        }
    }
}

/// The general category L of a character that is not N. The standard library knows the property
/// Alphabetic, which has marks and the circled letters (symbols) as well.
fn is_letter(character: char) -> bool {
    let circled = matches!(
        character,
        '\u{24b6}'..='\u{24e9}'
            | '\u{1f130}'..='\u{1f149}'
            | '\u{1f150}'..='\u{1f169}'
            | '\u{1f170}'..='\u{1f189}'
    );
    character.is_alphabetic() && !circled && !is_mark(character)
}

fn is_mark(character: char) -> bool {
    !character.is_ascii() && is_combining_mark(character)
}

fn starts_word(previous: Class, current: Class, next: Class) -> bool {
    match (previous, current) {
        (_, Class::Other) => false,
        (Class::Other, _) | (Class::Lower, Class::Upper) => true,
        (Class::Digit, _) | (_, Class::Digit) => previous != current,
        (Class::Upper, Class::Upper) => next == Class::Lower,
        (_, Class::Lower) => false,
    }
}

/// The text decomposed, without combining marks, in lower case.
fn fold(text: &str) -> String {
    if text.is_ascii() {
        return text.to_ascii_lowercase();
    }
    let mut folded = String::with_capacity(text.len());
    for character in text.chars() {
        fold_into(character, &mut folded);
    }
    folded
}

fn fold_into(character: char, folded: &mut String) {
    if character.is_ascii() {
        folded.push(character.to_ascii_lowercase());
        return;
    }
    decompose_canonical(character, |part| {
        if !is_combining_mark(part) {
            folded.extend(part.to_lowercase());
        }
    });
}

/// The folded name and the offsets in it where words start, ascending. A combining mark belongs to
/// its base letter, so it neither starts nor ends a word.
fn fold_words(name: &str) -> (String, Vec<usize>) {
    let mut text = String::with_capacity(name.len());
    let mut starts = Vec::new();
    let mut following = name
        .chars()
        .filter(|character| !is_mark(*character))
        .map(Class::of);
    let mut previous = Class::Other;
    let mut current = following.next().unwrap_or(Class::Other);
    for character in name.chars() {
        if !is_mark(character) {
            let next = following.next().unwrap_or(Class::Other);
            if starts_word(previous, current, next) {
                starts.push(text.len());
            }
            (previous, current) = (current, next);
        }
        fold_into(character, &mut text);
    }
    (text, starts)
}
