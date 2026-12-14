#!/usr/bin/env bash
# Restore .env, HA .storage, Cloudflare tunnel files from /opt/sablab-secrets.
set -euo pipefail
SRC="${1:-/opt/sablab-secrets}"
HA="${SABLAB_HA_CONFIG:-/opt/homeassistant/config}"
SABLAB="${SABLAB_ROOT:-/opt/sablab}"

if [[ ! -d "${SRC}" ]]; then
  echo "missing ${SRC} — copy the USB backup here first" >&2
  exit 1
fi

mkdir -p "${HA}/.storage" /etc/cloudflared /root/.cloudflared "${SABLAB}/data/ui"
if [[ -f "${SRC}/env/.env" ]]; then
  cp -a "${SRC}/env/.env" "${SABLAB}/.env"
  chmod 600 "${SABLAB}/.env"
fi
if [[ -f "${SRC}/ui/bg-home.jpg" ]]; then
  cp -a "${SRC}/ui/bg-home.jpg" "${SABLAB}/data/ui/bg-home.jpg"
fi
if [[ -d "${SRC}/homeassistant/.storage" ]]; then
  cp -a "${SRC}/homeassistant/.storage/." "${HA}/.storage/"
fi
if [[ -f "${SRC}/homeassistant/configuration.yaml" && ! -f "${HA}/configuration.yaml" ]]; then
  cp -a "${SRC}/homeassistant/configuration.yaml" "${HA}/configuration.yaml"
fi
if [[ -f "${SRC}/cloudflared/config.yml" ]]; then
  cp -a "${SRC}/cloudflared/config.yml" /etc/cloudflared/config.yml
fi
if [[ -d "${SRC}/cloudflared" ]]; then
  find "${SRC}/cloudflared" -maxdepth 1 \( -name '*.json' -o -name 'cert.pem' \) -exec cp -a {} /root/.cloudflared/ \;
fi
chmod -R go-rwx /root/.cloudflared /etc/cloudflared "${HA}/.storage" || true
echo "secrets restored from ${SRC}"
