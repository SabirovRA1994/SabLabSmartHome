#!/usr/bin/env bash
# Run on sablab-srv as root. Docker, git, compose unit. Tunnel if secrets exist.
set -euo pipefail

if [[ "$(id -u)" -ne 0 ]]; then
  echo "run as root: sudo bash deploy/debian/bootstrap.sh" >&2
  exit 1
fi

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get install -y --no-install-recommends ca-certificates curl git

if ! command -v docker >/dev/null 2>&1; then
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/debian/gpg -o /etc/apt/keyrings/docker.asc
  chmod a+r /etc/apt/keyrings/docker.asc
  . /etc/os-release
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/debian ${VERSION_CODENAME} stable" \
    > /etc/apt/sources.list.d/docker.list
  apt-get update
  apt-get install -y --no-install-recommends docker-ce docker-ce-cli containerd.io docker-compose-plugin docker-buildx-plugin
fi

systemctl enable --now docker

if [[ -n "${SUDO_USER:-}" && "${SUDO_USER}" != "root" ]]; then
  usermod -aG docker "${SUDO_USER}"
  echo "added ${SUDO_USER} to docker group (re-login)"
fi

if [[ ! -f /etc/resolv.conf.head ]]; then
  printf 'nameserver 1.1.1.1\nnameserver 8.8.8.8\n' > /etc/resolv.conf.head
fi

install -m 0644 "${ROOT}/deploy/debian/sablab-compose.service" /etc/systemd/system/sablab-compose.service
systemctl daemon-reload
systemctl enable sablab-compose.service

bash "${ROOT}/deploy/debian/install-tunnel.sh"

echo "docker $(docker --version)"
echo "compose $(docker compose version)"
echo "next: copy /opt/sablab-secrets if this is a blank disk, then sudo bash deploy/debian/restore-secrets.sh && sudo bash deploy/debian/up.sh"
