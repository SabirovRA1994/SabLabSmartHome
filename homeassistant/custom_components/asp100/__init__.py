"""The Ballu ASP-100 (Syncleo local) integration."""

from __future__ import annotations

from homeassistant.components import zeroconf as ha_zeroconf
from homeassistant.config_entries import ConfigEntry
from homeassistant.const import Platform
from homeassistant.core import HomeAssistant

from .const import (
    CONF_HOST,
    CONF_MAC,
    CONF_PORT,
    CONF_PUBKEY,
    CONF_TOKEN,
    DEFAULT_PORT,
    DOMAIN,
)
from .coordinator import Asp100Coordinator
from .device import Asp100Device

PLATFORMS: list[Platform] = [
    Platform.CLIMATE,
    Platform.SENSOR,
    Platform.BINARY_SENSOR,
    Platform.SWITCH,
    Platform.SELECT,
]


async def async_setup_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    """Set up ASP-100 from a config entry."""
    zc = await ha_zeroconf.async_get_instance(hass)
    device = Asp100Device(
        mac=entry.data[CONF_MAC],
        token=entry.data[CONF_TOKEN],
        host=entry.data.get(CONF_HOST),
        port=entry.data.get(CONF_PORT, DEFAULT_PORT),
        pubkey=entry.data.get(CONF_PUBKEY),
        zeroconf=zc,
    )
    coordinator = Asp100Coordinator(hass, entry, device)
    await coordinator.async_config_entry_first_refresh()

    hass.data.setdefault(DOMAIN, {})[entry.entry_id] = coordinator
    await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)
    return True


async def async_unload_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    """Unload a config entry."""
    unloaded = await hass.config_entries.async_unload_platforms(entry, PLATFORMS)
    if unloaded:
        hass.data[DOMAIN].pop(entry.entry_id)
    return unloaded
