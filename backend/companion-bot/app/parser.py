from __future__ import annotations

import re
from dataclasses import dataclass

_BULLET_RE = re.compile(r"^\s*(?:[-*•–—]+|\d+[.)])\s*")
_QTY_SUFFIX_RE = re.compile(
    r"^(?P<title>.+?)\s*(?:[-–—:]\s*|\s+)"
    r"(?P<qty>(?:[xх]\s*\d+|\d+(?:[.,]\d+)?\s*"
    r"(?:кг|г|гр|мл|л|шт|уп|пач(?:ка|ки|ек)?|бан(?:ка|ки|ок)?|бут(?:ылка|ылки|ылок)?|"
    r"дес(?:ят(?:ок|ка|ков))?|рул(?:он|она|онов)?|кор(?:обка|обки)?|п|к)\.?))\s*$",
    re.IGNORECASE,
)
_SPACE_RE = re.compile(r"\s+")


@dataclass(frozen=True)
class ParsedItem:
    title: str
    quantity: str = ""


def _capitalize_first(text: str) -> str:
    if not text:
        return ""
    return text[0].upper() + text[1:]


def _parse_single_fragment(raw: str) -> ParsedItem | None:
    cleaned = _BULLET_RE.sub("", raw).strip(" \t\r\n,.;:")
    cleaned = _SPACE_RE.sub(" ", cleaned)
    if not cleaned:
        return None

    match = _QTY_SUFFIX_RE.match(cleaned)
    if match:
        title = match.group("title").strip(" -–—:,;")
        qty = _SPACE_RE.sub(" ", match.group("qty").strip())
        if title:
            return ParsedItem(title=_capitalize_first(title), quantity=qty)

    return ParsedItem(title=_capitalize_first(cleaned), quantity="")


def parse_shopping_message(text: str) -> list[ParsedItem]:
    """Parse a free-form Russian shopping message into structured items.

    Supports:
    - multi-line lists (with or without bullets / numbering)
    - comma or semicolon separated single-line lists
    - optional trailing quantities like 'молоко 2л', 'яйца 2 дес', 'хлеб x2'
    """
    if not text or not text.strip():
        return []

    raw_lines = [line.strip() for line in text.splitlines() if line.strip()]
    fragments: list[str] = []
    if len(raw_lines) > 1:
        for line in raw_lines:
            if ";" in line:
                fragments.extend(part for part in line.split(";") if part.strip())
            else:
                fragments.append(line)
    else:
        single = raw_lines[0]
        # Split on ';' or ',' only when commas are not decimal separators like "1,5 кг"
        parts = re.split(r"[;]|(?<!\d),(?!\d)", single)
        fragments.extend(part for part in parts if part.strip())

    items: list[ParsedItem] = []
    seen: set[tuple[str, str]] = set()
    for fragment in fragments:
        parsed = _parse_single_fragment(fragment)
        if parsed is None:
            continue
        key = (parsed.title.lower(), parsed.quantity.lower())
        if key not in seen:
            seen.add(key)
            items.append(parsed)
    return items
