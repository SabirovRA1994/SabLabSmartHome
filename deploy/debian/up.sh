#!/usr/bin/env bash
# Build and start Command API, frontend, Home Assistant.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "${ROOT}"

if [[ ! -f .env ]]; then
  echo "copy .env.example to .env (or restore from /opt/sablab-secrets)" >&2
  exit 1
fi

if ! grep -qE '^AUTH_BOOTSTRAP_PASSWORD=.{8,}' .env; then
  echo "AUTH_BOOTSTRAP_PASSWORD missing or shorter than 8 characters in .env" >&2
  exit 1
fi

read_dotenv() {
  local key="$1"
  local line
  line="$(grep -E "^${key}=" .env | tail -n 1 || true)"
  line="${line#*=}"
  line="${line%$'\r'}"
  line="${line#\"}"
  line="${line%\"}"
  line="${line#\'}"
  line="${line%\'}"
  printf '%s' "${line}"
}

export ALICE_EXTERNAL_URL="${ALICE_EXTERNAL_URL:-$(read_dotenv ALICE_EXTERNAL_URL)}"
export HA_INTERNAL_URL="${HA_INTERNAL_URL:-$(read_dotenv HA_INTERNAL_URL)}"
export PC_WOL_MAC="${PC_WOL_MAC:-$(read_dotenv PC_WOL_MAC)}"
export PC_WOL_IP="${PC_WOL_IP:-$(read_dotenv PC_WOL_IP)}"
export PC_WOL_BROADCAST="${PC_WOL_BROADCAST:-$(read_dotenv PC_WOL_BROADCAST)}"
export KITCHEN_HOOD_IP="${KITCHEN_HOOD_IP:-$(read_dotenv KITCHEN_HOOD_IP)}"

export SABLAB_HA_CONFIG="${SABLAB_HA_CONFIG:-/opt/homeassistant/config}"
export SABLAB_NOTES_DIR="${SABLAB_NOTES_DIR:-/opt/sablab-notes}"
mkdir -p "${SABLAB_NOTES_DIR}"
bash "${ROOT}/deploy/debian/install-ha-components.sh"

if docker inspect homeassistant >/dev/null 2>&1; then
  project="$(docker inspect -f '{{index .Config.Labels "com.docker.compose.project"}}' homeassistant 2>/dev/null || true)"
  if [[ "${project}" != "sablab" && "${project}" != "$(basename "${ROOT}")" ]]; then
    docker stop homeassistant
    docker rm homeassistant
  fi
fi

docker compose up -d --build
docker compose ps
echo "UI  http://$(hostname -I | awk '{print $1}'):${SABLAB_UI_PORT:-8088}"
echo "API http://$(hostname -I | awk '{print $1}'):${SABLAB_API_PORT:-8081}/api/v1/health"
echo "HA  http://$(hostname -I | awk '{print $1}'):8123"
