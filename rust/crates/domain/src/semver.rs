//! Counterpart of `packages/domain/src/semver.ts`.
//!
//! Semantic versions and the subset of npm version ranges plugin manifests use for `sdk` (brief 8.9):
//! comparators `^1.2.3`, `~1.2.3`, `1.2.3` (or `=1.2.3`), `>=`, `>`, `<=`, `<`, joined by spaces (all
//! must hold) and `||` (any set), and `*`. Pre-release versions compare below their release; unlike
//! npm, a range does not exclude pre-releases of other versions (the core implements release
//! versions only).

use std::cmp::Ordering;

use fdash_json::is_space;

/// A version without its build metadata, which has no meaning for the order.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SemanticVersion {
    pub major: u32,
    pub minor: u32,
    pub patch: u32,
    /// Dot-separated identifiers after `-`; empty for a release.
    pub prerelease: Vec<String>,
}

/// Most digits of a version number.
const MAX_DIGITS: usize = 9;

impl SemanticVersion {
    pub fn parse(text: &str) -> Option<Self> {
        let (text, build) = split_optional(text, '+');
        let (numbers, prerelease) = split_optional(text, '-');
        if !build.is_none_or(is_identifiers) || !prerelease.is_none_or(is_identifiers) {
            return None;
        }
        let mut numbers = numbers.split('.').map(version_number);
        let version = Self {
            major: numbers.next()??,
            minor: numbers.next()??,
            patch: numbers.next()??,
            prerelease: prerelease
                .map_or_default(|text| text.split('.').map(str::to_owned).collect()),
        };
        numbers.next().is_none().then_some(version)
    }

    /// The order of versions: `Less` when this one is older than `other`.
    pub fn precedence(&self, other: &Self) -> Ordering {
        let numbers = |version: &Self| (version.major, version.minor, version.patch);
        numbers(self).cmp(&numbers(other)).then_with(|| {
            match (self.prerelease.is_empty(), other.prerelease.is_empty()) {
                (true, true) => Ordering::Equal,
                (true, false) => Ordering::Greater,
                (false, true) => Ordering::Less,
                (false, false) => compare_prerelease(&self.prerelease, &other.prerelease),
            }
        })
    }

    /// Before the pre-releases of a version, so `<` excludes them as npm does.
    fn before(major: u32, minor: u32, patch: u32) -> Self {
        Self {
            major,
            minor,
            patch,
            prerelease: vec!["0".to_owned()],
        }
    }

    /// `^1.2.3` stops before 2.0.0, `^0.2.3` before 0.3.0, `^0.0.3` before 0.0.4 (npm semantics).
    fn caret_ceiling(&self) -> Self {
        match (self.major, self.minor) {
            (0, 0) => Self::before(0, 0, self.patch + 1),
            (0, minor) => Self::before(0, minor + 1, 0),
            (major, _) => Self::before(major + 1, 0, 0),
        }
    }
}

fn split_optional(text: &str, separator: char) -> (&str, Option<&str>) {
    text.split_once(separator)
        .map_or((text, None), |(before, after)| (before, Some(after)))
}

fn is_identifiers(text: &str) -> bool {
    !text.is_empty()
        && text
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'-'))
}

fn is_number(text: &str) -> bool {
    !text.is_empty() && text.bytes().all(|byte| byte.is_ascii_digit())
}

fn version_number(text: &str) -> Option<u32> {
    let canonical = is_number(text) && (text == "0" || !text.starts_with('0'));
    (canonical && text.len() <= MAX_DIGITS)
        .then(|| text.parse().ok())
        .flatten()
}

fn compare_prerelease(left: &[String], right: &[String]) -> Ordering {
    left.iter()
        .zip(right)
        .map(|(left, right)| compare_identifiers(left, right))
        .find(|order| order.is_ne())
        .unwrap_or_else(|| left.len().cmp(&right.len()))
}

fn compare_identifiers(left: &str, right: &str) -> Ordering {
    match (is_number(left), is_number(right)) {
        (true, true) => {
            let digits = |text: &str| text.trim_start_matches('0').to_owned();
            let (left, right) = (digits(left), digits(right));
            left.len().cmp(&right.len()).then_with(|| left.cmp(&right))
        }
        (true, false) => Ordering::Less,
        (false, true) => Ordering::Greater,
        (false, false) => left.cmp(right),
    }
}

#[derive(Debug, Clone, Copy)]
enum Operator {
    Caret,
    Tilde,
    AtLeast,
    AtMost,
    Above,
    Below,
    Equal,
}

/// Longer operators first, so that `>=` is not read as `>`.
const OPERATORS: [(&str, Operator); 7] = [
    ("^", Operator::Caret),
    ("~", Operator::Tilde),
    (">=", Operator::AtLeast),
    ("<=", Operator::AtMost),
    (">", Operator::Above),
    ("<", Operator::Below),
    ("=", Operator::Equal),
];

#[derive(Debug, Clone)]
struct Comparator {
    operator: Operator,
    bound: SemanticVersion,
}

impl Comparator {
    fn parse(token: &str) -> Option<Self> {
        let (operator, version) = OPERATORS
            .iter()
            .find_map(|(text, operator)| Some((*operator, token.strip_prefix(text)?)))
            .unwrap_or((Operator::Equal, token));
        Some(Self {
            operator,
            bound: SemanticVersion::parse(version)?,
        })
    }

    fn holds(&self, version: &SemanticVersion) -> bool {
        let order = version.precedence(&self.bound);
        let below = |ceiling: &SemanticVersion| version.precedence(ceiling).is_lt();
        match self.operator {
            Operator::Equal => order.is_eq(),
            Operator::Above => order.is_gt(),
            Operator::AtLeast => order.is_ge(),
            Operator::Below => order.is_lt(),
            Operator::AtMost => order.is_le(),
            Operator::Tilde => {
                let ceiling = SemanticVersion::before(self.bound.major, self.bound.minor + 1, 0);
                order.is_ge() && below(&ceiling)
            }
            Operator::Caret => order.is_ge() && below(&self.bound.caret_ceiling()),
        }
    }
}

/// A parsed range: any of the sets matches when all of its comparators hold. An empty set is `*`.
#[derive(Debug, Clone)]
pub struct VersionRange(Vec<Vec<Comparator>>);

impl VersionRange {
    /// `None` when `text` is not a range of the supported grammar.
    pub fn parse(text: &str) -> Option<Self> {
        let sets = text
            .split("||")
            .map(|set| match set.trim_matches(is_space) {
                "*" => Some(Vec::new()),
                set => set
                    .split(is_space)
                    // Several spaces in a row leave empty tokens; an empty set stays one and is refused.
                    .filter(|token| !token.is_empty() || set.is_empty())
                    .map(Comparator::parse)
                    .collect(),
            });
        sets.collect::<Option<_>>().map(Self)
    }

    pub fn allows(&self, version: &SemanticVersion) -> bool {
        self.0
            .iter()
            .any(|set| set.iter().all(|comparator| comparator.holds(version)))
    }
}

/// Whether `version` satisfies `range`; false when either does not parse.
pub fn satisfies_range(version: &str, range: &str) -> bool {
    SemanticVersion::parse(version)
        .zip(VersionRange::parse(range))
        .is_some_and(|(version, range)| range.allows(&version))
}
