"""DataUpdateCoordinator that polls the breezer state."""

from __future__ import annotations

import asyncio
import logging
from datetime import timedelta

from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant
from homeassistant.helpers.update_coordinator import DataUpdateCoordinator, UpdateFailed

from .const import CONF_HOST, CONF_PORT, CONF_PUBKEY, DEFAULT_SCAN_INTERVAL, DOMAIN
from .device import Asp100Device, AuthError, DeviceUnavailable

_LOGGER = logging.getLogger(__name__)


class Asp100Coordinator(DataUpdateCoordinator[dict]):
    """Polls device state and caches it for all entities."""

    def __init__(self, hass: HomeAssistant, entry: ConfigEntry, device: Asp100Device) -> None:
        super().__init__(
            hass,
            _LOGGER,
            name=f"{DOMAIN} {device.mac}",
            update_interval=timedelta(seconds=DEFAULT_SCAN_INTERVAL),
        )
        self.entry = entry
        self.device = device
        self._lock = asyncio.Lock()

    def _persist_endpoint_if_changed(self) -> None:
        """Save discovered host/port/pubkey to ConfigEntry so restarts don't need mDNS."""
        host = self.device.host
        pubkey = self.device.pubkey_hex
        port = self.device.port
        if not host or not pubkey:
            return
        cur = self.entry.data
        if (
            cur.get(CONF_HOST) == host
            and cur.get(CONF_PUBKEY) == pubkey
            and cur.get(CONF_PORT) == port
        ):
            return
        new_data = {**cur, CONF_HOST: host, CONF_PORT: port, CONF_PUBKEY: pubkey}
        self.hass.config_entries.async_update_entry(self.entry, data=new_data)
        _LOGGER.info("ASP-100 %s cached endpoint %s:%s in config entry", self.device.mac, host, port)

    async def _async_update_data(self) -> dict:
        async with self._lock:
            try:
                data = await self.hass.async_add_executor_job(self.device.read_state)
            except AuthError as err:
                # token invalid -> trigger reauth in the UI
                raise UpdateFailed(f"authentication failed: {err}") from err
            except DeviceUnavailable as err:
                raise UpdateFailed(str(err)) from err
        self._persist_endpoint_if_changed()
        return data

    async def async_send(self, func, *args) -> None:
        """Run a blocking write sequentially per breezer, then refresh state."""
        async with self._lock:
            await self.hass.async_add_executor_job(func, *args)
        await self.async_request_refresh()
