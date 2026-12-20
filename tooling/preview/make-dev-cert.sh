#!/usr/bin/env sh
# Development certificates for the preview's HTTPS proxy: a CA (kept, so a phone trusts it once)
# and a server certificate for the given IP address (renewed when missing or for another address).
# The CA may sign certificates for that one IP address only (critical name constraints), so a
# leaked ca.key cannot impersonate other sites to a device that trusts the CA. An IP constraint
# alone leaves DNS names open (RFC 5280 constrains each name type on its own), so DNS names are
# limited to the reserved, never resolvable `fdash.invalid`. The server certificate's subject is
# therefore not the IP address either (OpenSSL checks an address-like CN as a DNS name). A CA
# without these constraints (made by an earlier version of this script, or for another address)
# is replaced, and the devices must install the new ca.crt again.
# Usage: tooling/preview/make-dev-cert.sh <dir> <ip>
set -eu
DIR="$1"
IP="$2"
mkdir -p "$DIR"
cd "$DIR"
ca_limited_to_ip() {
  [ -f ca.key ] && [ -f ca.crt ] &&
    constraints="$(openssl x509 -in ca.crt -noout -ext nameConstraints 2>/dev/null)" &&
    printf "%s\n" "$constraints" | grep -qF "IP:$IP/255.255.255.255" &&
    printf "%s\n" "$constraints" | grep -qF "DNS:fdash.invalid"
}
if ! ca_limited_to_ip; then
  openssl req -x509 -newkey rsa:2048 -nodes -keyout ca.key -out ca.crt -days 3650 \
    -subj "/CN=fdash development CA for $IP" \
    -addext "basicConstraints=critical,CA:TRUE" -addext "keyUsage=critical,keyCertSign,cRLSign" \
    -addext "nameConstraints=critical,permitted;IP:$IP/255.255.255.255,permitted;DNS:fdash.invalid" 2>/dev/null
  # Certificates of the old CA are no longer trusted with the new one: issue the server's again.
  rm -f server.crt server.ip ca.srl
  echo "make-dev-cert: new development CA in $DIR/ca.crt; install it on test devices again" >&2
fi
if [ ! -f server.crt ] || [ "$(cat server.ip 2>/dev/null)" != "$IP" ]; then
  openssl req -newkey rsa:2048 -nodes -keyout server.key -out server.csr -subj "/CN=fdash preview" 2>/dev/null
  printf "subjectAltName=IP:%s\nbasicConstraints=CA:FALSE\nkeyUsage=critical,digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\n" "$IP" > server.ext
  openssl x509 -req -in server.csr -CA ca.crt -CAkey ca.key -CAcreateserial -out server.crt -days 397 -extfile server.ext 2>/dev/null
  echo "$IP" > server.ip
  rm -f server.csr server.ext
fi
chmod 600 ca.key server.key
chmod 644 ca.crt server.crt
