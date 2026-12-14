#!/usr/bin/env bash
# Install cloudflared + units. Credentials must already be in /root/.cloudflared.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"

if [[ "$(id -u)" -ne 0 ]]; then
  echo "run as root: sudo bash deploy/debian/install-tunnel.sh" >&2
  exit 1
fi

if ! command -v cloudflared >/dev/null 2>&1; then
  deb=/tmp/cloudflared-linux-amd64.deb
  curl -fsSL -o "${deb}" https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64.deb
  apt-get install -y "${deb}"
fi

install -m 0755 "${ROOT}/deploy/debian/sablab-tunnel-watch.sh" /usr/local/sbin/sablab-tunnel-watch.sh
install -m 0644 "${ROOT}/deploy/debian/cloudflared.service" /etc/systemd/system/cloudflared.service
install -m 0644 "${ROOT}/deploy/debian/sablab-tunnel-watch.service" /etc/systemd/system/sablab-tunnel-watch.service
mkdir -p /etc/cloudflared
if [[ ! -f /etc/cloudflared/config.yml && -f /opt/sablab-secrets/cloudflared/config.yml ]]; then
  cp -a /opt/sablab-secrets/cloudflared/config.yml /etc/cloudflared/config.yml
fi

systemctl daemon-reload
if [[ -f /etc/cloudflared/config.yml && -d /root/.cloudflared ]]; then
  systemctl enable --now cloudflared.service sablab-tunnel-watch.service
  echo "tunnel enabled (public URL → :8088)"
else
  echo "cloudflared installed; put config.yml + credentials then: systemctl enable --now cloudflared sablab-tunnel-watch"
fi
