"""Del micrófono a frases: detección de voz por energía con ruido de fondo adaptable.

`Endpointer` es lógica pura (se prueba con señales sintéticas). `MicSource` y `FileSource`
le dan audio de 16 kHz en bloques de 30 ms.
"""

from __future__ import annotations

import queue
import threading
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Callable, Iterable, Optional

import numpy as np

RATE = 16000
FRAME = 480  # 30 ms


@dataclass
class Utterance:
    audio: np.ndarray  # float32, 16 kHz, mono
    started: float  # reloj del sistema (time.monotonic) al empezar a hablar
    ended: float


class Endpointer:
    """Corta el audio en frases.

    Empieza cuando la energía supera el ruido de fondo durante unos bloques seguidos y termina
    tras un silencio. Guarda un poco de audio previo para no perder la primera sílaba.
    `boost` sube el listón (mientras KYRO habla, solo cuenta una voz más fuerte que su eco).
    """

    def __init__(self, rate: int = RATE, frame: int = FRAME, start_frames: int = 3, end_ms: int = 700,
                 preroll_ms: int = 400, max_seconds: float = 15.0, min_seconds: float = 0.35,
                 factor: float = 3.0, floor_min: float = 0.004, clock: Callable[[], float] = time.monotonic):
        self.rate, self.frame = rate, frame
        self.frame_s = frame / rate
        self.start_frames = start_frames
        self.end_frames = max(1, int(end_ms / 1000 / self.frame_s))
        self.preroll = max(1, int(preroll_ms / 1000 / self.frame_s))
        self.max_frames = int(max_seconds / self.frame_s)
        self.min_frames = int(min_seconds / self.frame_s)
        self.factor, self.floor_min = factor, floor_min
        self.clock = clock
        self.boost = 1.0
        self.floor = floor_min
        self.level = 0.0  # 0..1 para dibujar la actividad de voz
        self._recent: list[np.ndarray] = []
        self._loud = 0
        self._quiet = 0
        self._voiced: list[np.ndarray] | None = None
        self._speech = 0  # bloques con voz dentro de la frase (sin contar el audio previo ni el silencio)
        self._started = 0.0

    def threshold(self) -> float:
        return max(self.floor * self.factor, self.floor_min) * self.boost

    def feed(self, block: np.ndarray) -> Optional[Utterance]:
        rms = float(np.sqrt(np.mean(np.square(block, dtype=np.float64)))) if block.size else 0.0
        self.level = min(1.0, rms / 0.1)
        limit = self.threshold()
        if self._voiced is None:
            self._recent.append(block)
            if len(self._recent) > self.preroll:
                self._recent.pop(0)
            if rms > limit:
                self._loud += 1
                if self._loud >= self.start_frames:
                    self._voiced = list(self._recent)
                    self._quiet = 0
                    self._speech = self._loud
                    self._started = self.clock() - len(self._voiced) * self.frame_s
            else:
                self._loud = 0
                # El ruido de fondo se adapta despacio, solo cuando nadie habla.
                self.floor = 0.95 * self.floor + 0.05 * max(rms, self.floor_min / 4)
            return None
        self._voiced.append(block)
        if rms < limit * 0.7:
            self._quiet += 1
        else:
            self._quiet = 0
            self._speech += 1
        if self._quiet >= self.end_frames or len(self._voiced) >= self.max_frames:
            frames, speech = self._voiced, self._speech
            self.reset()
            if speech < self.min_frames:
                return None  # un golpe o un ruido corto, no una frase
            return Utterance(np.concatenate(frames).astype(np.float32), self._started, self.clock())
        return None

    def reset(self) -> None:
        self._voiced, self._recent, self._loud, self._quiet = None, [], 0, 0


class MicSource:
    """Micrófono real (sounddevice). Entrega bloques de 30 ms a `on_block` desde su propio hilo."""

    def __init__(self, on_block: Callable[[np.ndarray], None], device: Optional[str] = None):
        self.on_block = on_block
        self.device = device or None
        self._stream = None
        self._queue: "queue.Queue[np.ndarray]" = queue.Queue(maxsize=400)
        self._thread: Optional[threading.Thread] = None
        self._running = False
        self.peak = 0.0  # para saber si macOS está dando silencio absoluto (sin permiso)

    def start(self) -> None:
        import sounddevice as sd

        def callback(indata, frames, time_info, status):  # hilo de audio: solo copiar
            try:
                self._queue.put_nowait(indata[:, 0].copy())
            except queue.Full:
                pass

        self._stream = sd.InputStream(samplerate=RATE, channels=1, dtype="float32", blocksize=FRAME,
                                      device=self.device, callback=callback)
        self._stream.start()
        self._running = True
        self._thread = threading.Thread(target=self._pump, name="kyro-mic", daemon=True)
        self._thread.start()

    def _pump(self) -> None:
        while self._running:
            try:
                block = self._queue.get(timeout=0.5)
            except queue.Empty:
                continue
            self.peak = max(self.peak * 0.999, float(np.max(np.abs(block))) if block.size else 0.0)
            self.on_block(block)

    def stop(self) -> None:
        self._running = False
        if self._stream is not None:
            self._stream.stop()
            self._stream.close()
            self._stream = None


def file_blocks(paths: Iterable[Path], gap_seconds: float = 1.2) -> Iterable[np.ndarray]:
    """Bloques de 30 ms de unos WAV de 16 kHz, con silencio (y un poco de ruido) entre ellos. Para pruebas."""
    import soundfile as sf

    rng = np.random.default_rng(0)
    gap = int(gap_seconds * RATE)
    for path in paths:
        audio, rate = sf.read(str(path), dtype="float32", always_2d=False)
        if audio.ndim > 1:
            audio = audio.mean(axis=1)
        if rate != RATE:
            raise ValueError(f"{path}: el audio debe ser de 16 kHz (es de {rate} Hz)")
        signal = np.concatenate([rng.normal(0, 0.001, gap), audio, rng.normal(0, 0.001, gap)]).astype(np.float32)
        for i in range(0, len(signal) - FRAME + 1, FRAME):
            yield signal[i:i + FRAME]
