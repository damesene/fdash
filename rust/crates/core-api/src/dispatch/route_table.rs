//! Counterpart of the router of Fastify (`find-my-way`), which the Node server registers the routes in.

use std::cmp::Reverse;
use std::sync::LazyLock;

use fdash_contracts::{API_PREFIX, ROUTES, Route};
use fdash_json::{Json, JsonObject};

/// The longest path parameter, in UTF-16 units: a longer one names nothing, as in Fastify.
const MAX_PARAMETER_LENGTH: usize = 100;

/// A route that a request names, with its path parameters.
#[derive(Debug, Clone)]
pub struct RouteMatch {
    pub route: &'static Route,
    pub params: JsonObject,
}

/// A path with an invalid percent escape.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct BadPath;

#[derive(Debug, Clone, Copy)]
enum Segment {
    Fixed(&'static str),
    Parameter(&'static str),
    /// The rest of the path, with its slashes.
    Rest,
}

struct Pattern {
    route: &'static Route,
    segments: Vec<Segment>,
}

/// The routes, those with a fixed segment before those with a parameter in its place.
static PATTERNS: LazyLock<Vec<Pattern>> = LazyLock::new(|| {
    let mut patterns: Vec<_> = ROUTES.iter().map(Pattern::of).collect();
    patterns.sort_by_cached_key(|pattern| {
        let fixed = pattern.segments.iter();
        let fixed = fixed.map(|segment| Reverse(matches!(segment, Segment::Fixed(_))));
        fixed.collect::<Vec<_>>()
    });
    patterns
});

impl Pattern {
    fn of(route: &'static Route) -> Self {
        let segments = route.path.split('/').skip(1).map(|segment| {
            if segment == "*" {
                return Segment::Rest;
            }
            match segment.strip_prefix(':') {
                Some(name) => Segment::Parameter(name),
                None => Segment::Fixed(segment),
            }
        });
        Self {
            route,
            segments: segments.collect(),
        }
    }

    /// The parameters of `path`, its segments decoded, when it is one of this route.
    fn parameters(&self, path: &[String]) -> Option<JsonObject> {
        let mut left = path;
        let mut parameters = Vec::new();
        for segment in &self.segments {
            let (first, rest) = left.split_first()?;
            match segment {
                Segment::Fixed(text) if text == first => {}
                Segment::Parameter(name) if is_short(first) => {
                    parameters.push((*name, Json::from(first.as_str())));
                }
                Segment::Rest => {
                    parameters.push(("*", left.join("/").into()));
                    return Some(parameters.into_iter().collect());
                }
                _ => return None,
            }
            left = rest;
        }
        left.is_empty().then(|| parameters.into_iter().collect())
    }
}

fn is_short(parameter: &str) -> bool {
    parameter.len() <= MAX_PARAMETER_LENGTH
        || parameter.encode_utf16().count() <= MAX_PARAMETER_LENGTH
}

/// The route that answers `method` on `path` (as sent, without the query). `HEAD` names the route that
/// answers `GET`.
pub fn match_route(method: &str, path: &str) -> Result<Option<RouteMatch>, BadPath> {
    let method = if method == "HEAD" { "GET" } else { method };
    let below = path
        .strip_prefix(API_PREFIX)
        .and_then(|path| path.strip_prefix('/'));
    let Some(below) = below else {
        return Ok(None);
    };
    let segments: Vec<_> = below
        .split('/')
        .map(decode)
        .collect::<Option<_>>()
        .ok_or(BadPath)?;
    let named = PATTERNS
        .iter()
        .filter(|pattern| pattern.route.method.as_str() == method);
    let mut matches = named.filter_map(|pattern| {
        let params = pattern.parameters(&segments)?;
        let route = pattern.route;
        Some(RouteMatch { route, params })
    });
    Ok(matches.next())
}

/// `decodeURIComponent`; nothing for an escape that is none or gives no UTF-8.
fn decode(segment: &str) -> Option<String> {
    if !segment.contains('%') {
        return Some(segment.to_owned());
    }
    let mut parts = segment.split('%');
    let mut bytes = parts.next()?.as_bytes().to_vec();
    for part in parts {
        let (digits, rest) = part.as_bytes().split_first_chunk::<2>()?;
        let [high, low] = digits.map(|digit| char::from(digit).to_digit(16));
        bytes.push(u8::try_from(high? * 16 + low?).ok()?);
        bytes.extend_from_slice(rest);
    }
    String::from_utf8(bytes).ok()
}

#[cfg(test)]
mod tests {
    use fdash_contracts::{ROUTES, RouteName};
    use fdash_json::Json;

    use super::{BadPath, match_route};

    /// The name of the route and its parameters as JSON.
    fn found(method: &str, path: &str) -> Option<(RouteName, String)> {
        let found = match_route(method, &format!("/api/v1{path}")).unwrap()?;
        Some((found.route.name, Json::Object(found.params).to_text()))
    }

    #[test]
    fn finds_every_route_by_its_own_path() {
        for route in ROUTES {
            let path = route.path.replace(':', "x").replace('*', "a/b");
            let name = found(route.method.as_str(), &path).map(|(name, _)| name);
            assert_eq!(name, Some(route.name), "{path}");
        }
    }

    #[test]
    fn a_fixed_segment_wins_over_a_parameter() {
        let job = Some((RouteName::GetJob, r#"{"id":"upload"}"#.to_owned()));
        assert_eq!(found("GET", "/jobs/upload"), job);
        let upload = Some((RouteName::CreateUploadJob, "{}".to_owned()));
        assert_eq!(found("POST", "/jobs/upload"), upload);
        let enabled = Some((RouteName::EnablePlugin, r#"{"id":"staged"}"#.to_owned()));
        assert_eq!(found("POST", "/plugins/staged/enable"), enabled);
    }

    #[test]
    fn decodes_parameters_and_keeps_an_encoded_slash_in_its_segment() {
        let text = |path| found("GET", path).map(|(_, params)| params);
        assert_eq!(text("/jobs/a%2Fb").as_deref(), Some(r#"{"id":"a/b"}"#));
        assert_eq!(
            text("/plugins/p/1.0/assets/ui/index%20.html").as_deref(),
            Some(r#"{"id":"p","version":"1.0","*":"ui/index .html"}"#)
        );
        for bad in ["/jobs/%zz", "/jobs/%F", "/jobs/%FF", "/jobs/%+1"] {
            let path = format!("/api/v1{bad}");
            assert_eq!(match_route("GET", &path).err(), Some(BadPath), "{bad}");
        }
    }

    #[test]
    fn answers_head_like_get_and_nothing_else() {
        assert_eq!(found("HEAD", "/health"), found("GET", "/health"));
        assert_eq!(found("OPTIONS", "/health"), None);
        assert_eq!(found("POST", "/health"), None);
        assert_eq!(found("GET", "/health/"), None);
        assert_eq!(found("GET", "/nothing"), None);
        assert!(match_route("GET", "/health").unwrap().is_none());
    }

    #[test]
    fn a_parameter_that_is_too_long_names_nothing() {
        let id = "é".repeat(100);
        assert!(found("GET", &format!("/jobs/{id}")).is_some());
        assert!(found("GET", &format!("/jobs/{id}a")).is_none());
    }
}
