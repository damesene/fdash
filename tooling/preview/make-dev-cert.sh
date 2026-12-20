#!/usr/bin/env sh
# Development certificates for the preview's HTTPS proxy: a CA (kept, so a phone trusts it once)
# and a server certificate for the given IP address (renewed when missing or for another address).
# Usage: tooling/preview/make-dev-cert.sh <dir> <ip>
set -eu
DIR="$1"
IP="$2"
mkdir -p "$DIR"
cd "$DIR"
if [ ! -f ca.key ]; then
  openssl req -x509 -newkey rsa:2048 -nodes -keyout ca.key -out ca.crt -days 3650 \
    -subj "/CN=fdash development CA" \
    -addext "basicConstraints=critical,CA:TRUE" -addext "keyUsage=critical,keyCertSign,cRLSign" 2>/dev/null
fi
if [ ! -f server.crt ] || [ "$(cat server.ip 2>/dev/null)" != "$IP" ]; then
  openssl req -newkey rsa:2048 -nodes -keyout server.key -out server.csr -subj "/CN=$IP" 2>/dev/null
  printf "subjectAltName=IP:%s\nbasicConstraints=CA:FALSE\nkeyUsage=critical,digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\n" "$IP" > server.ext
  openssl x509 -req -in server.csr -CA ca.crt -CAkey ca.key -CAcreateserial -out server.crt -days 397 -extfile server.ext 2>/dev/null
  echo "$IP" > server.ip
  rm -f server.csr server.ext
fi
chmod 600 ca.key server.key
chmod 644 ca.crt server.crt
