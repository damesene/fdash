//! Counterpart of the properties in `semver.test.ts`.

use fdash_domain::{SemanticVersion, satisfies_range};
use proptest::prelude::*;

const VERSION: &str = "(0|[1-9][0-9]{0,2})\\.(0|[1-9][0-9]{0,2})\\.(0|[1-9][0-9]{0,2})(-(alpha|beta|rc)(\\.[0-9]{1,2})?)?";

proptest! {
    #[test]
    fn the_order_is_antisymmetric(left in VERSION, right in VERSION) {
        let parse = |text: &str| SemanticVersion::parse(text).expect("a valid version");
        let (left, right) = (parse(&left), parse(&right));
        prop_assert_eq!(left.precedence(&right), right.precedence(&left).reverse());
        prop_assert!(left.precedence(&left).is_eq());
    }

    #[test]
    fn a_version_satisfies_its_own_caret_range(version in VERSION) {
        let range = format!("^{version}");
        prop_assert!(satisfies_range(&version, &range));
    }
}
