from pathlib import Path

config = Path("/config/configuration.yaml")
text = config.read_text(encoding="utf-8")
if "packages: !include_dir_named packages" not in text:
    prefix = "homeassistant:\n  packages: !include_dir_named packages\n\n"
    config.write_text(prefix + text, encoding="utf-8")

Path("/config/packages").mkdir(parents=True, exist_ok=True)
Path("/config/custom_components").mkdir(parents=True, exist_ok=True)
print("packages enabled")
