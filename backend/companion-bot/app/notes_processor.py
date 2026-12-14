from __future__ import annotations

import re
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

try:
    MOSCOW = ZoneInfo("Europe/Moscow")
except ZoneInfoNotFoundError:
    MOSCOW = timezone(timedelta(hours=3))
_TAG_RE = re.compile(r"#([\w-]{2,40})", re.UNICODE)

_TRANSLIT = {
    "а": "a", "б": "b", "в": "v", "г": "g", "д": "d", "е": "e", "ё": "e",
    "ж": "zh", "з": "z", "и": "i", "й": "y", "к": "k", "л": "l", "м": "m",
    "н": "n", "о": "o", "п": "p", "р": "r", "с": "s", "т": "t", "у": "u",
    "ф": "f", "х": "h", "ц": "ts", "ч": "ch", "ш": "sh", "щ": "sch",
    "ъ": "", "ы": "y", "ь": "", "э": "e", "ю": "yu", "я": "ya",
}


@dataclass(frozen=True)
class FormattedNote:
    title: str
    tags: list[str]
    markdown_body: str
    slug: str


def slugify(text: str, max_len: int = 48) -> str:
    lowered = text.lower()
    translit = "".join(_TRANSLIT.get(ch, ch) for ch in lowered)
    slug = re.sub(r"[^a-z0-9]+", "-", translit).strip("-")
    if not slug:
        return "note"
    return slug[:max_len].strip("-") or "note"


def extract_tags(text: str) -> list[str]:
    found: list[str] = []
    seen: set[str] = set()
    for match in _TAG_RE.finditer(text or ""):
        tag = match.group(1).lower()
        if tag not in seen:
            seen.add(tag)
            found.append(tag)
    return found


def derive_title(text: str) -> str:
    first_line = (text or "").strip().splitlines()[0].strip() if (text or "").strip() else "Заметка"
    cleaned = re.sub(r"^#+\s*", "", first_line).strip()
    if len(cleaned) <= 72:
        return cleaned or "Заметка"
    return cleaned[:69].rstrip() + "…"


def format_note_markdown(
    raw_text: str,
    *,
    author: str = "",
    source_type: str = "text",
    transcript: str = "",
    created_at: datetime | None = None,
) -> FormattedNote:
    """Format a Telegram note into clean Obsidian-ready Markdown with YAML frontmatter.

    Future LLM/STT providers can replace or enrich the body while preserving this contract.
    """
    now = created_at or datetime.now(MOSCOW)
    body_source = (raw_text or transcript or "").strip()
    title = derive_title(body_source)
    tags = extract_tags(f"{raw_text} {transcript}")

    lines = [
        "---",
        f'title: "{title.replace(chr(34), chr(92) + chr(34))}"',
        f'created: "{now.strftime("%Y-%m-%d %H:%M")}"',
        f'source: "{source_type}"',
    ]
    if author:
        lines.append(f'author: "{author.replace(chr(34), chr(92) + chr(34))}"')
    if tags:
        lines.append(f"tags: [{', '.join(tags)}]")
    lines.append("status: inbox")
    lines.append("---")
    lines.append("")
    lines.append(f"# {title}")
    lines.append("")
    lines.append(body_source)
    if transcript and transcript.strip() != body_source:
        lines.extend(
            [
                "",
                "<details>",
                "<summary>Расшифровка</summary>",
                "",
                transcript.strip(),
                "",
                "</details>",
            ]
        )
    lines.append("")

    return FormattedNote(
        title=title,
        tags=tags,
        markdown_body="\n".join(lines),
        slug=slugify(title),
    )


def export_note_to_file(
    export_dir: str | Path,
    note_id: int | str,
    formatted: FormattedNote,
    created_at: datetime | None = None,
) -> Path:
    now = created_at or datetime.now(MOSCOW)
    inbox_dir = Path(export_dir) / "inbox"
    inbox_dir.mkdir(parents=True, exist_ok=True)
    filename = f"{now.strftime('%Y-%m-%d')}-{note_id}-{formatted.slug}.md"
    target = inbox_dir / filename
    target.write_text(formatted.markdown_body, encoding="utf-8")
    return target
