//! No counterpart: `randomBytes` of `node:crypto`.

/// Bytes nobody can guess, for keys and tokens.
#[expect(
    clippy::expect_used,
    reason = "a system without randomness is broken, and a guessable key would be worse than an end"
)]
pub(super) fn random_bytes<const LENGTH: usize>() -> [u8; LENGTH] {
    let mut bytes = [0; LENGTH];
    getrandom::fill(&mut bytes).expect("the system gives random bytes");
    bytes
}
