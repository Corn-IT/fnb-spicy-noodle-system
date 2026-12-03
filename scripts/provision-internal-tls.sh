#!/bin/sh
set -eu

if [ "$#" -ne 1 ] || [ "$(id -u)" -ne 0 ]; then
    printf '%s\n' 'Usage on the Linux Docker host: sudo sh scripts/provision-internal-tls.sh /absolute/new-directory' >&2
    exit 1
fi
target=$1
case "$target" in
    /*) ;;
    *) printf '%s\n' 'An absolute output path is required.' >&2; exit 1 ;;
esac
if [ -e "$target" ] || [ -L "$target" ]; then
    printf '%s\n' 'The certificate output directory already exists.' >&2
    exit 1
fi

umask 077
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

openssl req -x509 -newkey rsa:3072 -nodes -sha256 -days 365 \
    -subj '/CN=FNB POS Internal CA' -addext 'basicConstraints=critical,CA:TRUE,pathlen:0' \
    -addext 'keyUsage=critical,keyCertSign,cRLSign' -keyout "$work/ca.key" -out "$work/ca.crt"
for service in api-server postgres; do
    openssl req -new -newkey rsa:2048 -nodes -subj "/CN=$service" \
        -keyout "$work/$service.key" -out "$work/$service.csr"
    printf 'subjectAltName=DNS:%s\nkeyUsage=critical,digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\n' \
        "$service" > "$work/$service.ext"
    openssl x509 -req -in "$work/$service.csr" -CA "$work/ca.crt" -CAkey "$work/ca.key" \
        -CAcreateserial -out "$work/$service.crt" -days 90 -sha256 -extfile "$work/$service.ext"
    openssl verify -CAfile "$work/ca.crt" -verify_hostname "$service" "$work/$service.crt"
done

mkdir -m 0700 -- "$target"
install -m 0644 "$work/ca.crt" "$work/api-server.crt" "$work/postgres.crt" "$target/"
install -m 0640 -o 0 -g 1000 "$work/api-server.key" "$target/api-server.key"
install -m 0640 -o 0 -g 70 "$work/postgres.key" "$target/postgres.key"
printf '%s\n' 'Internal TLS certificates created. Replace the set before the 90-day leaf expiry.'
