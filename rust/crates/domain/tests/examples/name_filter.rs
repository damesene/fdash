//! Counterpart of the table in `name-filter.vectors.ts`, one test per rule of it.

use fdash_domain::NameFilter;

fn check(cases: &[(&str, &str, bool)]) {
    for (name, query, expected) in cases {
        let matches = NameFilter::new(query).matches(name);
        assert_eq!(matches, *expected, "{name:?} with the query {query:?}");
    }
}

#[test]
fn without_spaces_a_query_is_any_part_of_a_name_whatever_its_case_and_diacritics() {
    check(&[
        ("FoLdEr", "old", true),
        ("Folder", "OLD", true),
        ("Folder", "olf", false),
        ("Česky", "cesky", true),
        ("Cesky", "česky", true),
        ("C\u{30c}esky", "česky", true),
        ("Žluťoučký kůň.txt", "kun", true),
        ("Ægir", "æ", true),
        ("MyFolder", "myf", true),
        ("my-folder", "my-f", true),
        ("b\\xFF.t", "ff", true),
        ("", "a", false),
    ]);
}

#[test]
fn an_empty_or_blank_query_matches_everything() {
    check(&[("anything", "", true), ("anything", "   ", true)]);
}

#[test]
fn with_spaces_each_term_starts_a_word_in_order_and_words_may_be_skipped() {
    check(&[
        ("MyFolder", "m f", true),
        ("my-folder", "m f", true),
        ("my folder", "m f", true),
        ("my_folder", "m f", true),
        ("my.folder", "m f", true),
        ("my big folder", "m f", true),
        ("My Folder", "my fold", true),
        ("MyFolder", "my folder", true),
        ("MyFolder", "m  f", true),
        ("MyFolder", "m ", true),
        ("fm", "m f", false),
        ("folder my", "m f", false),
        ("MyFolder", "y f", false),
        ("my-folder", "y f", false),
        ("Mf", "m f", false),
        ("můj-Fólder", "muj f", true),
        ("C\u{30c}eska\u{301}-slozka", "c s", true),
    ]);
}

#[test]
fn a_word_starts_at_a_capital_and_where_letters_meet_digits() {
    check(&[
        ("mY", "m y", true),
        ("iPhone", "i p", true),
        ("camelCaseName", "c c n", true),
        ("camelCaseName", "case n", true),
        ("XMLHttpRequest", "x h r", true),
        ("XMLHttpRequest", "xml req", true),
        ("XMLHttpRequest", "m h", false),
        ("file2.txt", "f 2", true),
        ("file2.txt", "f t", true),
        ("2files", "2 f", true),
        ("report-2026", "r 2026", true),
        ("report2026", "r 26", false),
        ("v1.2", "v 1 2", true),
    ]);
}
