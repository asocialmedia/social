#!/usr/bin/env bash
set -euo pipefail
umask 077

root=$(realpath -m "${1:?Supply an external CA directory}")
pass=$(realpath -m "${2:?Supply a separate external passphrase file}")
issuer=$(realpath -m "${3:?Supply a new external signer directory}")
repo=$(realpath "$(dirname "$0")/../..")
for path in "$root" "$pass" "$issuer"; do
  if [[ "$path/" == "$repo/"* ]]; then
    echo "Keep signing material outside the repository" >&2
    exit 1
  fi
done
if [[ "$issuer/" == "$root/"* || "$root/" == "$issuer/"* || "$pass/" == "$root/"* || "$pass/" == "$issuer/"* || -e "$issuer" ]]; then
  echo "Use separate locations and a fresh signer directory" >&2
  exit 1
fi

if [[ ! -e "$root" ]]; then
  mkdir -p "$(dirname "$root")" "$(dirname "$pass")"
  (set -C; openssl rand -base64 48 > "$pass")
  mkdir "$root"
  openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-256 -aes-256-cbc \
    -pass "file:$pass" -out "$root/root.key.pem"
  openssl req -new -x509 -key "$root/root.key.pem" -passin "file:$pass" \
    -days 3650 -sha256 -out "$root/root.pem" \
    -subj "/O=Asocialmedia/CN=Asocialmedia Media Root CA 1" \
    -addext "basicConstraints=critical,CA:TRUE,pathlen:0" \
    -addext "keyUsage=critical,keyCertSign,cRLSign" \
    -addext "subjectKeyIdentifier=hash"
fi
openssl x509 -in "$root/root.pem" -checkend 31622400 -noout
mkdir -p "$(dirname "$issuer")"
mkdir "$issuer"
openssl req -new -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes \
  -keyout "$issuer/key.pem" -out "$issuer/request.csr" \
  -subj "/O=Asocialmedia/CN=Asocialmedia Media Signing" \
  -addext "basicConstraints=critical,CA:FALSE" \
  -addext "keyUsage=critical,digitalSignature" \
  -addext "extendedKeyUsage=critical,1.3.6.1.4.1.62558.2.1"
openssl x509 -req -in "$issuer/request.csr" -days 365 -sha256 \
  -CA "$root/root.pem" -CAkey "$root/root.key.pem" -passin "file:$pass" \
  -set_serial "0x$(openssl rand -hex 16)" -copy_extensions copy -out "$issuer/leaf.pem"
openssl verify -x509_strict -CAfile "$root/root.pem" "$issuer/leaf.pem"
cat "$issuer/leaf.pem" "$root/root.pem" > "$issuer/chain.pem"
rm "$issuer/request.csr"
openssl x509 -in "$root/root.pem" -noout -sha256 -fingerprint
openssl x509 -in "$issuer/leaf.pem" -noout -dates
