//! Counterpart of `packages/adapters-node/src/plugins/hmac-url-signer.ts` and `rotating-url-signer.ts`.

use std::collections::BTreeMap;
use std::fmt;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use base64::Engine as _;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use fdash_application::ports::{Clock, UrlSigner};
use hmac::{Hmac, KeyInit as _, Mac as _};
use sha2::Sha256;

use super::random_bytes::random_bytes;

/// How often the signing key changes (owner decision 2026-12-23): daily.
pub const URL_KEY_ROTATION_MS: i64 = 24 * 60 * 60 * 1_000;

/// Signs capability URLs with HMAC-SHA256 (C-33): tokens are `<payload>.<signature>` in base64url, so
/// nothing is stored per URL. The key rotates (ADR-0034 amendment 2026-12-23): a new random one for
/// every day of the clock, held in memory only, so a restart ends every link. A token is signed with
/// today's key and verified with it or yesterday's, so one made just before a rotation lives its whole
/// life (rendition tokens expire within 24 hours, file links within an hour). Older keys are
/// forgotten, and with them every token they signed.
pub struct RotatingUrlSigner {
    clock: Arc<dyn Clock>,
    /// By the number of their day: at most today's and yesterday's.
    keys: Mutex<BTreeMap<i64, Key>>,
}

impl fmt::Debug for RotatingUrlSigner {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter
            .debug_struct("RotatingUrlSigner")
            .finish_non_exhaustive()
    }
}

impl RotatingUrlSigner {
    pub fn new(clock: Arc<dyn Clock>) -> Self {
        Self {
            clock,
            keys: Mutex::default(),
        }
    }

    /// The keys that still count, with today's among them, and the number of today.
    fn keys(&self) -> (MutexGuard<'_, BTreeMap<i64, Key>>, i64) {
        let today = self.clock.now().div_euclid(URL_KEY_ROTATION_MS);
        let mut keys = self.keys.lock().unwrap_or_else(PoisonError::into_inner);
        keys.retain(|day, _| *day >= today - 1);
        keys.entry(today).or_insert_with(Key::random);
        (keys, today)
    }
}

impl UrlSigner for RotatingUrlSigner {
    fn sign(&self, payload: &str) -> String {
        let (mut keys, today) = self.keys();
        keys.entry(today).or_insert_with(Key::random).sign(payload)
    }

    fn verify(&self, token: &str) -> Option<String> {
        let (keys, today) = self.keys();
        let accepted = [today, today - 1].into_iter();
        accepted
            .filter_map(|day| keys.get(&day))
            .find_map(|key| key.verify(token))
    }
}

struct Key([u8; 32]);

impl Key {
    fn random() -> Self {
        Self(random_bytes())
    }

    /// The code of a text, not yet finished.
    #[expect(clippy::expect_used, reason = "HMAC takes a key of any length")]
    fn code(&self, body: &str) -> Hmac<Sha256> {
        let mut code = Hmac::<Sha256>::new_from_slice(&self.0).expect("a key of any length");
        code.update(body.as_bytes());
        code
    }

    fn sign(&self, payload: &str) -> String {
        let body = URL_SAFE_NO_PAD.encode(payload);
        let signature = URL_SAFE_NO_PAD.encode(self.code(&body).finalize().into_bytes());
        format!("{body}.{signature}")
    }

    fn verify(&self, token: &str) -> Option<String> {
        let (body, signature) = token.split_once('.')?;
        let signature = URL_SAFE_NO_PAD.decode(signature).ok()?;
        // Compares in constant time.
        self.code(body).verify_slice(&signature).ok()?;
        String::from_utf8(URL_SAFE_NO_PAD.decode(body).ok()?).ok()
    }
}

#[cfg(test)]
mod tests {
    use fdash_application::testing::FakeClock;

    use super::*;

    const DAY: i64 = URL_KEY_ROTATION_MS;

    /// A signer and its clock, which stands at the beginning of day 10.
    fn setup() -> (RotatingUrlSigner, Arc<FakeClock>) {
        let clock = Arc::new(FakeClock::new(10 * DAY));
        (RotatingUrlSigner::new(Arc::clone(&clock) as _), clock)
    }

    #[test]
    fn a_token_is_url_safe_and_carries_its_payload() {
        let (signer, _) = setup();
        let payload = r#"{"p":"/media/ä.txt"}"#;
        let token = signer.sign(payload);
        let is_safe = |char: char| char.is_ascii_alphanumeric() || "-_.".contains(char);
        assert!(token.chars().all(is_safe), "{token}");
        assert_eq!(token.matches('.').count(), 1);
        assert_eq!(signer.verify(&token).as_deref(), Some(payload));
    }

    #[test]
    fn tokens_of_another_key_changed_ones_and_junk_are_refused() {
        let (signer, _) = setup();
        let token = signer.sign("payload");
        let (body, signature) = token.split_once('.').unwrap();
        let changed_body = format!("{}.{signature}", URL_SAFE_NO_PAD.encode("payloaD"));
        // The key is random, so the new character must differ from whatever stands there.
        let first = if signature.starts_with('A') { "B" } else { "A" };
        let changed_signature = format!("{body}.{first}{}", signature.get(1..).unwrap());
        let other = setup().0.sign("payload");
        for bad in [
            &*other,
            &changed_body,
            &changed_signature,
            body,
            &format!("{token}.x"),
            &format!("{token}x"),
            "",
            ".",
            "nonsense",
        ] {
            assert_eq!(signer.verify(bad), None, "{bad}");
        }
    }

    #[test]
    fn a_token_lives_across_one_rotation() {
        let (signer, clock) = setup();
        clock.set(11 * DAY - 1);
        let late = signer.sign("late");
        clock.set(11 * DAY + 5);
        assert_eq!(signer.verify(&late).as_deref(), Some("late"));
        assert_ne!(signer.sign("late"), late);
        clock.set(12 * DAY - 1);
        assert_eq!(signer.verify(&late).as_deref(), Some("late"));
    }

    #[test]
    fn a_key_two_rotations_old_is_forgotten_for_good() {
        let (signer, clock) = setup();
        let token = signer.sign("old");
        clock.set(12 * DAY);
        assert_eq!(signer.verify(&token), None);
        // Going back in time does not bring it back.
        clock.set(10 * DAY);
        assert_eq!(signer.verify(&token), None);
    }
}
