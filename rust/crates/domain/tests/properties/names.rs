//! Counterpart of the properties in `entry-name.test.ts`, `name-filter.test.ts` and
//! `name-rules.test.ts`.

use fdash_domain::{
    EntryName, NameCharset, NameFilter, NameRules, decode_segment, encode_segment,
    is_windows_device_name, name_problem, safe_name,
};
use proptest::prelude::*;

use crate::strategies::any_name;

/// Bytes that often make characters around the surrogates (U+D7FF, U+E000, U+FF5E, U+1F600), and often
/// only a part of one.
fn name_byte() -> impl Strategy<Value = u8> {
    prop::sample::select(b"ab\xed\x9f\xbf\xee\x80\xef\xbd\x9e\xf0\x98".to_vec())
}

proptest! {
    #[test]
    fn a_name_survives_its_text_forms(name in any_name()) {
        prop_assert_eq!(&EntryName::from_bytes(name.as_bytes()), &Ok(name.clone()));
        prop_assert_eq!(&EntryName::from_text(&name.to_text()), &Ok(name.clone()));
        prop_assert_eq!(decode_segment(&encode_segment(&name)), Ok(name));
    }

    #[test]
    fn names_are_ordered_as_their_text_forms(
        shared in prop::collection::vec(name_byte(), 0..4),
        ends in prop::array::uniform2(prop::collection::vec(name_byte(), 1..6)),
    ) {
        let [a, b] = ends.map(|end| [&shared[..], &end].concat());
        let names = (EntryName::from_bytes(&a), EntryName::from_bytes(&b));
        let (Ok(a), Ok(b)) = names else {
            return Err(TestCaseError::reject("no name"));
        };
        prop_assert_eq!(a.cmp(&b), a.to_text().units().cmp(b.to_text().units()));
        prop_assert_eq!(a == b, a.cmp(&b).is_eq());
    }

    #[test]
    fn every_part_of_a_name_finds_it(name in "\\S{1,20}", from: usize, length: usize) {
        let characters: Vec<char> = name.chars().collect();
        // White space of Unicode and of JavaScript differ in two characters.
        prop_assume!(!name.contains(fdash_json::is_space));
        let from = from % characters.len();
        let length = 1 + length % (characters.len() - from);
        let query: String = characters.iter().skip(from).take(length).collect();
        prop_assert!(NameFilter::new(&query).matches(&name));
    }

    #[test]
    fn ascii_names_are_filtered_as_all_others(
        name in "[aAbBzZ09 _.xMLH-]{0,12}",
        query in "[aAbBzZ09 _.xMLH-]{0,12}",
    ) {
        // A no-break space at the end makes a name not ASCII without changing its words.
        let filter = NameFilter::new(&query);
        prop_assert_eq!(filter.matches(&name), filter.matches(&format!("{name}\u{a0}")));
    }

    #[test]
    fn a_device_name_stays_one_with_any_extension(
        stem in prop::sample::select(vec!["con", "PRN", "Aux", "nul", "COM0", "com5", "LPT²", "lpt9"]),
        rest in "[^/\0]{0,8}",
    ) {
        let is_device = |name: &str| is_windows_device_name(name.as_bytes());
        let extended = format!("{stem}.{rest}");
        let longer = format!("{stem}x{rest}");
        prop_assert!(is_device(&extended));
        prop_assert!(is_device(stem));
        prop_assert!(!is_device(&longer));
        let name = EntryName::parse(&format!("{extended}a")).expect("a valid name");
        let rules = NameRules { charset: NameCharset::Windows, requires_utf8: true, max_length: 255 };
        prop_assert!(!is_windows_device_name(safe_name(&name, &rules).as_bytes()));
    }

    #[test]
    fn a_suggested_name_can_be_stored(
        name in any_name(),
        charset in prop::sample::select(NameCharset::ALL),
        requires_utf8: bool,
        max_length in prop_oneof![1_usize..=24, 25_usize..=255],
    ) {
        let rules = NameRules { charset, requires_utf8, max_length };
        let suggested = safe_name(&name, &rules);
        prop_assert_eq!(name_problem(&suggested, &rules), None);
        prop_assert_eq!(safe_name(&suggested, &rules), suggested);
    }
}
