//! Looks up the hosts of `https:` addresses and refuses those of the local network.

use std::io;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};

use ureq::Error;
use ureq::config::Config;
use ureq::http::Uri;
use ureq::unversioned::resolver::{DefaultResolver, ResolvedSocketAddrs, Resolver};
use ureq::unversioned::transport::NextTimeout;

/// Answers only addresses of the internet for an `https:` host, so what a stranger wrote into a file leads to no server
/// at home. The connection goes to the very addresses that were checked here. An `http:` address passes: the caller
/// allows none but that of a test.
#[derive(Debug, Default)]
pub(super) struct PublicResolver(DefaultResolver);

impl Resolver for PublicResolver {
    fn resolve(
        &self,
        uri: &Uri,
        config: &Config,
        timeout: NextTimeout,
    ) -> Result<ResolvedSocketAddrs, Error> {
        let found = self.0.resolve(uri, config, timeout)?;
        if uri.scheme_str() != Some("https") {
            return Ok(found);
        }
        let mut public = self.empty();
        for address in found.iter().filter(|address| !is_local(address.ip())) {
            public.push(*address);
        }
        if public.is_empty() {
            let host = uri.host().unwrap_or_default();
            let message = format!("{host} is an address of the local network");
            return Err(io::Error::new(io::ErrorKind::PermissionDenied, message).into());
        }
        Ok(public)
    }
}

/// This machine, a private network, or a link: nothing the internet leads to.
fn is_local(address: IpAddr) -> bool {
    match address.to_canonical() {
        IpAddr::V4(address) => {
            // 100.64.0.0/10 is shared by the customers of a provider, and used by private networks over the internet.
            let is_shared = matches!(address.octets(), [100, 64..=127, ..]);
            // All of 0.0.0.0/8 is this machine on some systems.
            let is_this = address.octets().starts_with(&[0]);
            is_this
                || is_shared
                || address.is_loopback()
                || address.is_private()
                || address.is_link_local()
        }
        IpAddr::V6(address) => {
            // `::`, `::1` and the IPv4 addresses of the first years (`::a.b.c.d`); those that a network of its own
            // translates to IPv4; and site-local ones, the private networks before `fc00::/7`.
            let is_reserved = matches!(
                address.segments(),
                [0, 0, 0, 0, 0, 0, ..] | [0x64, 0xff9b, 1, ..] | [0xfec0..=0xfeff, ..]
            );
            is_reserved
                || address.is_unique_local()
                || address.is_unicast_link_local()
                || inner_v4(address).is_some_and(|inner| is_local(inner.into()))
        }
    }
}

/// The IPv4 address that a translated one leads to. Behind NAT64 every IPv4 server has such an address, so those of
/// the internet have to pass.
fn inner_v4(address: Ipv6Addr) -> Option<Ipv4Addr> {
    let ([0x64, 0xff9b, 0, 0, 0, 0, high, low] | [0x2002, high, low, ..]) = address.segments()
    else {
        return None;
    };
    Some(Ipv4Addr::from_bits(u32::from(high) << 16 | u32::from(low)))
}

#[cfg(test)]
mod tests {
    use super::is_local;

    #[test]
    fn knows_the_addresses_of_the_local_network() {
        for local in [
            "127.0.0.1",
            "127.8.8.8",
            "0.0.0.0",
            "10.1.2.3",
            "172.16.0.1",
            "172.31.255.255",
            "192.168.1.1",
            "169.254.169.254",
            "100.64.0.1",
            "100.127.255.255",
            "::",
            "::1",
            "::ffff:192.168.1.1",
            "fd00::1",
            "fe80::1",
            "fec0::1",
            "feff::1",
            "::192.168.1.1",
            "::8.8.8.8",
            "64:ff9b::192.168.1.1",
            "64:ff9b::7f00:1",
            "64:ff9b:1::8.8.8.8",
            "2002:c0a8:101::1",
            "2002:7f00:1::",
        ] {
            assert!(is_local(local.parse().unwrap()), "{local}");
        }
        for public in [
            "8.8.8.8",
            "172.32.0.1",
            "100.63.0.1",
            "100.128.0.1",
            "192.169.0.1",
            "2606:4700::1111",
            "::ffff:8.8.8.8",
            "64:ff9b::8.8.8.8",
            "2002:808:808::1",
        ] {
            assert!(!is_local(public.parse().unwrap()), "{public}");
        }
    }
}
