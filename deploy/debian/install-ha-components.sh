#!/usr/bin/env bash
# Copy repo HA packages + asp100; clone Xiaomi Home and Yandex Pogoda if missing.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
CFG="${SABLAB_HA_CONFIG:-/opt/homeassistant/config}"

mkdir -p "${CFG}/custom_components" "${CFG}/packages" "${CFG}/.storage"
if [[ ! -f "${CFG}/configuration.yaml" ]]; then
  cp "${ROOT}/homeassistant/configuration.yaml" "${CFG}/configuration.yaml"
fi
if [[ -n "${ALICE_EXTERNAL_URL:-}" ]] && ! grep -q 'external_url:' "${CFG}/configuration.yaml"; then
  sed -i "/time_zone:/a\\  external_url: \"${ALICE_EXTERNAL_URL}\"" "${CFG}/configuration.yaml"
fi
if [[ -n "${HA_INTERNAL_URL:-}" ]] && ! grep -q 'internal_url:' "${CFG}/configuration.yaml"; then
  sed -i "/time_zone:/a\\  internal_url: \"${HA_INTERNAL_URL}\"" "${CFG}/configuration.yaml"
fi
cp -a "${ROOT}/homeassistant/packages/." "${CFG}/packages/"
if [[ -f "${CFG}/packages/pc_wol_mqtt.yaml" ]]; then
  if [[ -n "${PC_WOL_MAC:-}" && -n "${PC_WOL_IP:-}" ]]; then
    pc_wol_broadcast="${PC_WOL_BROADCAST:-255.255.255.255}"
    sed -i \
      -e "s|__PC_WOL_MAC__|${PC_WOL_MAC}|g" \
      -e "s|__PC_WOL_IP__|${PC_WOL_IP}|g" \
      -e "s|__PC_WOL_BROADCAST__|${pc_wol_broadcast}|g" \
      "${CFG}/packages/pc_wol_mqtt.yaml"
  else
    rm -f "${CFG}/packages/pc_wol_mqtt.yaml"
  fi
fi
if [[ -f "${CFG}/packages/kitchen_hood_mqtt.yaml" ]]; then
  if [[ -n "${KITCHEN_HOOD_IP:-}" ]]; then
    sed -i \
      -e "s|__KITCHEN_HOOD_IP__|${KITCHEN_HOOD_IP}|g" \
      "${CFG}/packages/kitchen_hood_mqtt.yaml"
  else
    rm -f "${CFG}/packages/kitchen_hood_mqtt.yaml"
  fi
fi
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
