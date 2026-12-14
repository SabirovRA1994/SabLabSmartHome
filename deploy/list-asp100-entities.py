import json
from pathlib import Path

ents = json.loads(Path("/config/.storage/core.entity_registry").read_text(encoding="utf-8"))
for e in ents.get("data", {}).get("entities", []):
    plat = e.get("platform") or e.get("entity_id", "").split(".", 1)[0]
    eid = e.get("entity_id", "")
    if "asp" in eid.lower() or plat == "asp100":
        print(
            f"{eid} | orig={e.get('original_name')} | name={e.get('name')} | unique={e.get('unique_id')}"
        )
