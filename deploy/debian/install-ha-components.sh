#!/usr/bin/env bash
# Copy repo HA packages + asp100; clone Xiaomi Home and Yandex Pogoda if missing.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
CFG="${SABLAB_HA_CONFIG:-/opt/homeassistant/config}"

mkdir -p "${CFG}/custom_components" "${CFG}/packages" "${CFG}/.storage"
if [[ ! -f "${CFG}/configuration.yaml" ]]; then
  cp "${ROOT}/homeassistant/configuration.yaml" "${CFG}/configuration.yaml"
elif ! grep -q '^http:' "${CFG}/configuration.yaml"; then
  cat >> "${CFG}/configuration.yaml" <<'EOF'

http:
  use_x_forwarded_for: true
  trusted_proxies:
    - 127.0.0.1
    - ::1
EOF
fi
cp -a "${ROOT}/homeassistant/packages/." "${CFG}/packages/"
rm -rf "${CFG}/custom_components/asp100"
cp -a "${ROOT}/homeassistant/custom_components/asp100" "${CFG}/custom_components/asp100"

if [[ ! -d "${CFG}/custom_components/xiaomi_home" ]]; then
  rm -rf /tmp/ha_xiaomi_home
  git clone --depth 1 https://github.com/XiaoMi/ha_xiaomi_home.git /tmp/ha_xiaomi_home
  cp -a /tmp/ha_xiaomi_home/custom_components/xiaomi_home "${CFG}/custom_components/"
fi
if [[ ! -d "${CFG}/custom_components/yandex_pogoda" ]]; then
  rm -rf /tmp/yandex_pogoda_src
  git clone --depth 1 https://github.com/yandex/pogoda-home-assistant.git /tmp/yandex_pogoda_src
  cp -a /tmp/yandex_pogoda_src/custom_components/yandex_pogoda "${CFG}/custom_components/"
fi
if [[ ! -d "${CFG}/custom_components/yandex_smart_home" ]]; then
  rm -rf /tmp/yandex_smart_home_src
  git clone --depth 1 https://github.com/dmitry-k/yandex_smart_home.git /tmp/yandex_smart_home_src
  cp -a /tmp/yandex_smart_home_src/custom_components/yandex_smart_home "${CFG}/custom_components/"
fi
echo "HA components ready in ${CFG}"
