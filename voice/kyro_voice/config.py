"""Ajustes del motor de voz. Lee ~/.openjarvis/kyro-voice.toml si existe; lo que no esté, usa estos valores."""

from __future__ import annotations

import tomllib
from dataclasses import dataclass, field, fields
from pathlib import Path

OJ_HOME = Path.home() / ".openjarvis"
CONFIG_PATH = OJ_HOME / "kyro-voice.toml"


@dataclass
class VoiceConfig:
    openjarvis_url: str = "http://127.0.0.1:8000"
    key_file: str = str(OJ_HOME / "kyro-api-key")
    model: str = "qwen3.5:2b"
    reply_language: str = "en"  # "en" o "es"
    translate: bool = True  # enseñar en inglés lo que dices (con OpenJarvis, aproximado)
    wake_model: str = "base"  # Whisper rápido para esperar «Hey KYRO»
    command_model: str = "small"  # Whisper preciso para las órdenes
    device: str = "auto"  # "auto" (GPU de Apple y, si falla, CPU), "mps" o "cpu"
    voice: str = "Samantha"  # voz de macOS (las «Mejorada/Premium» suenan más naturales)
    voice_rate: int = 185  # palabras por minuto
    attentive_seconds: float = 30.0
    input_device: str = ""  # vacío = micrófono por defecto
    events_port: int = 47815
    remote_port: int = 47816  # la app del iPhone (con clave; desde fuera, solo por Tailscale). 0 = apagado
    weather_place: str = ""  # tu ciudad para el tiempo (vacío = la aproximada de tu conexión)
    briefing_time: str = "08:30"  # resumen de la mañana en voz alta (hasta las 12:00 si el Mac dormía)
    reminder_minutes: int = 10  # notificación del Mac antes de cada cita con hora (0 = sin avisos)
    quiet_start: str = "22:00"  # horas de silencio: no habla por su cuenta
    quiet_end: str = "08:00"
    google_main_account: str = "personal"  # nombre de la cuenta de Google principal; las demás: `kyro-google.sh add <nombre>`
    memory_file: str = str(OJ_HOME / "personas" / "kyro" / "MEMORY.md")  # lo que le pides que recuerde
    state_file: str = str(OJ_HOME / "kyro-voice-state.json")  # idioma y traducción elegidos por voz
    allowed_origins: list[str] = field(default_factory=lambda: [
        "https://nicocampino.github.io", "http://localhost:4173", "http://localhost:4174",
    ])


def load_config(path: Path = CONFIG_PATH) -> VoiceConfig:
    cfg = VoiceConfig()
    if path.exists():
        with path.open("rb") as fh:
            data = tomllib.load(fh)
        known = {f.name for f in fields(VoiceConfig)}
        for key, value in data.items():
            if key in known:
                setattr(cfg, key, value)
    if cfg.reply_language not in ("en", "es"):
        cfg.reply_language = "en"
    return cfg
