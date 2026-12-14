"""Select entities for the ASP-100 (melody)."""

from __future__ import annotations

from homeassistant.components.select import SelectEntity
from homeassistant.config_entries import ConfigEntry
from homeassistant.const import EntityCategory
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity_platform import AddEntitiesCallback

from .const import DOMAIN, MELODY_BY_VALUE, MELODY_OPTIONS, MELODY_TO_VALUE
from .entity import Asp100Entity


async def async_setup_entry(
    hass: HomeAssistant, entry: ConfigEntry, async_add_entities: AddEntitiesCallback
) -> None:
    coordinator = hass.data[DOMAIN][entry.entry_id]
    async_add_entities([Asp100MelodySelect(coordinator)])


class Asp100MelodySelect(Asp100Entity, SelectEntity):
    _attr_translation_key = "melody"
    _attr_icon = "mdi:music-note"
    _attr_entity_category = EntityCategory.CONFIG
    _attr_options = MELODY_OPTIONS
    _attr_name = "Melody"

    def __init__(self, coordinator) -> None:
        super().__init__(coordinator)
        self._attr_unique_id = f"{coordinator.device.mac}_melody"

    @property
    def current_option(self) -> str | None:
        value = self._state.get("amount")
        if value is None:
            return None
        return MELODY_BY_VALUE.get(int(value), "mute")

    async def async_select_option(self, option: str) -> None:
        value = MELODY_TO_VALUE.get(option)
        if value is None:
            return
        await self.coordinator.async_send(self.coordinator.device.set_melody, value)
