#!/usr/bin/env bash
# Copy tokens and Cloudflare creds out of git. Run on sablab-srv as root.
set -euo pipefail
DEST="${1:-/opt/sablab-secrets}"
HA="${SABLAB_HA_CONFIG:-/opt/homeassistant/config}"
SABLAB="${SABLAB_ROOT:-/opt/sablab}"

mkdir -p "${DEST}/cloudflared" "${DEST}/homeassistant" "${DEST}/env" "${DEST}/ui"
chmod 700 "${DEST}"

if [[ -f "${SABLAB}/.env" ]]; then
  cp -a "${SABLAB}/.env" "${DEST}/env/.env"
fi
if [[ -f "${SABLAB}/data/ui/bg-home.jpg" ]]; then
  cp -a "${SABLAB}/data/ui/bg-home.jpg" "${DEST}/ui/bg-home.jpg"
fi
if [[ -d "${HA}/.storage" ]]; then
  rm -rf "${DEST}/homeassistant/.storage"
  cp -a "${HA}/.storage" "${DEST}/homeassistant/.storage"
fi
if [[ -f "${HA}/configuration.yaml" ]]; then
  cp -a "${HA}/configuration.yaml" "${DEST}/homeassistant/configuration.yaml"
fi
if [[ -f /etc/cloudflared/config.yml ]]; then
  cp -a /etc/cloudflared/config.yml "${DEST}/cloudflared/config.yml"
fi
if [[ -d /root/.cloudflared ]]; then
  cp -a /root/.cloudflared/. "${DEST}/cloudflared/"
fi
if [[ -f "${SABLAB}/deploy/debian/backup-db.sh" ]]; then
  bash "${SABLAB}/deploy/debian/backup-db.sh" "${DEST}/postgres" || true
fi
chmod -R go-rwx "${DEST}"
echo "secrets saved to ${DEST}"
echo "Copy this directory to a USB stick. Do not commit it."
