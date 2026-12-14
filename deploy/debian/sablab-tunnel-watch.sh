#!/bin/bash
# Restart cloudflared if LAN UI is up but PUBLIC_URL (from /opt/sablab/.env) is not.
set -u
ENV_FILE="${SABLAB_ROOT:-/opt/sablab}/.env"
while true; do
  PUBLIC_URL=""
  if [[ -f "${ENV_FILE}" ]]; then
    PUBLIC_URL="$(grep -E '^PUBLIC_URL=' "${ENV_FILE}" | tail -n 1 | cut -d= -f2- | tr -d '"\r' | sed 's:/*$::')"
  fi
  if [[ -z "${PUBLIC_URL}" ]]; then
    sleep 30
    continue
  fi
  if ! curl -sf --max-time 5 http://127.0.0.1:8088/api/v1/health | grep -q '"status":"ok"'; then
    sleep 15
    continue
  fi
  if curl -sf --max-time 10 "${PUBLIC_URL}/api/v1/health" | grep -q '"status":"ok"'; then
    sleep 15
    continue
  fi
  logger -t sablab-tunnel-watch "public tunnel (${PUBLIC_URL}) down, restarting cloudflared"
  systemctl restart cloudflared
  sleep 12
done
