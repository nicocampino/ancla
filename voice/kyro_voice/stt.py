"""Voz a texto con el Whisper de OpenJarvis, en el propio Mac.

Reutiliza `FasterWhisperBackend` de OpenJarvis para cargar los modelos. Usa dos tamaños:
uno rápido para esperar «Hey KYRO» (base, ~0,3 s por frase en la GPU del M2) y uno preciso
para las órdenes (small, ~1,3 s). Si la GPU (MPS, experimental en CTranslate2) falla, usa la CPU.
"""

from __future__ import annotations

import logging
import re
import threading
from typing import Optional

import numpy as np

log = logging.getLogger("kyro.stt")

# Frases que Whisper se inventa con ruido o silencio (sobre todo en español).
HALLUCINATIONS = re.compile(
    r"^(?:gracias(?: por ver(?: el v[ií]deo)?)?|subt[ií]tulos? (?:realizados|hechos|creados) por.*|suscr[ií]bete.*|"
    r"amara\.org.*|m[uú]sica|\[m[uú]sica\]|\(m[uú]sica\)|thank you(?: for watching)?|you|\.+|¡?gracias!?)[.!]*$",
    re.IGNORECASE,
)


def _load(model_size: str, device: str):
    """Carga un modelo con el backend de OpenJarvis, probando la GPU de Apple y luego la CPU."""
    from openjarvis.speech.faster_whisper import FasterWhisperBackend

    attempts = [("mps", "float16"), ("cpu", "int8")] if device == "auto" else [(device, "float16" if device != "cpu" else "int8")]
    last: Optional[Exception] = None
    for dev, ctype in attempts:
        try:
            backend = FasterWhisperBackend(model_size=model_size, device=dev, compute_type=ctype)
            model = backend._ensure_model()  # noqa: SLF001 — el backend no expone el modelo de otra forma
            silence = np.zeros(8000, dtype=np.float32)
            list(model.transcribe(silence, language="es", beam_size=1)[0])  # calienta y comprueba que funciona
            log.info("Whisper %s en %s (%s)", model_size, dev, ctype)
            return model, dev
        except Exception as exc:  # pragma: no cover - depende del equipo
            last = exc
            log.warning("Whisper %s no carga en %s: %s", model_size, dev, exc)
    raise RuntimeError(f"No pude cargar Whisper {model_size}: {last}")


# Pistas de vocabulario para Whisper: sin ellas oía «Voy a llamar» por «Borra llamar» y «recuerda me»
# por «recuérdame» (medido con las mismas grabaciones).
HINTS = "KYRO, recuérdame, apunta, borra, mueve, avísame, olvida"  # sin frases: «qué tengo» hacía que se la saltara


class Transcriber:
    def __init__(self, wake_model: str = "base", command_model: str = "small", device: str = "auto", hotwords: str = HINTS):
        self.wake_model, self.command_model, self.device, self.hotwords = wake_model, command_model, device, hotwords
        self._quick = None
        self._full = None
        self.devices: dict[str, str] = {}
        self._lock = threading.Lock()  # un modelo de Whisper no debe usarse desde dos hilos a la vez

    def load(self) -> None:
        self._quick, self.devices["wake"] = _load(self.wake_model, self.device)
        if self.command_model == self.wake_model:
            self._full, self.devices["command"] = self._quick, self.devices["wake"]
        else:
            self._full, self.devices["command"] = _load(self.command_model, self.device)

    @staticmethod
    def has_speech(audio: np.ndarray, min_ms: int = 150) -> bool:
        """Silero VAD (incluido en faster-whisper): descarta ruidos antes de gastar en transcribir."""
        from faster_whisper.vad import VadOptions, get_speech_timestamps

        stamps = get_speech_timestamps(audio, VadOptions(min_speech_duration_ms=min_ms))
        return sum(s["end"] - s["start"] for s in stamps) >= min_ms * 16

    def transcribe(self, audio: np.ndarray, quick: bool = False, language: str = "es") -> str:
        model = self._quick if quick else self._full
        if model is None:
            raise RuntimeError("Whisper no está cargado")
        with self._lock:
            segments, _info = model.transcribe(
                audio, language=language or None, beam_size=1 if quick else 3, hotwords=self.hotwords,
                condition_on_previous_text=False, without_timestamps=True,
            )
            kept = [s for s in segments if not (s.no_speech_prob > 0.6 and s.avg_logprob < -0.8)]
        text = " ".join(s.text.strip() for s in kept).strip()
        return "" if not text or HALLUCINATIONS.match(text) else text
