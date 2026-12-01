"""Voz de KYRO con las voces del propio macOS (`say`): sin descargas, poca memoria y se puede cortar al instante.

Las frases van a una cola y se dicen una tras otra mientras llega el resto de la respuesta.
"""

from __future__ import annotations

import queue
import subprocess
import threading
import time
from typing import Callable, Optional


def voices() -> list[tuple[str, str]]:
    """(nombre, idioma) de las voces instaladas en macOS."""
    out = subprocess.run(["say", "-v", "?"], capture_output=True, text=True, check=False).stdout
    result = []
    for line in out.splitlines():
        head = line.split("#", 1)[0].rstrip()
        parts = head.rsplit(None, 1)
        if len(parts) == 2:
            result.append((parts[0].strip(), parts[1].strip()))
    return result


class Speaker:
    def __init__(self, voice: str = "Samantha", rate: int = 185, on_change: Callable[[bool], None] = lambda speaking: None,
                 command: str = "say"):
        self.voice, self.rate, self.on_change, self.command = voice, rate, on_change, command
        self.muted = False
        self.last_end = 0.0  # cuándo terminó de hablar (para ignorar el eco que llega justo después)
        self._queue: "queue.Queue[tuple[int, str]]" = queue.Queue()
        self._proc: Optional[subprocess.Popen] = None
        self._speaking = False
        self._generation = 0
        self._lock = threading.Lock()
        threading.Thread(target=self._run, name="kyro-voz", daemon=True).start()

    @property
    def speaking(self) -> bool:
        return self._speaking

    def say(self, text: str) -> None:
        if text and not self.muted:
            self._queue.put((self._generation, text))

    def stop(self) -> None:
        """Corta ya: vacía la cola y para la frase en curso."""
        with self._lock:
            self._generation += 1
            while not self._queue.empty():
                try:
                    self._queue.get_nowait()
                except queue.Empty:
                    break
            if self._proc and self._proc.poll() is None:
                self._proc.terminate()
        self._set(False)

    def busy(self) -> bool:
        return self._speaking or not self._queue.empty()

    def _set(self, speaking: bool) -> None:
        if speaking != self._speaking:
            self._speaking = speaking
            if not speaking:
                self.last_end = time.monotonic()
            self.on_change(speaking)

    def _run(self) -> None:
        while True:
            generation, text = self._queue.get()
            with self._lock:
                if generation != self._generation:
                    continue  # se cortó después de ponerla en cola
                self._set(True)
                if not self.command:  # modo silencioso (pruebas): no suena, pero cuenta como hablar un momento
                    self._proc = None
                else:
                    self._proc = subprocess.Popen([self.command, "-v", self.voice, "-r", str(self.rate), text],
                                                  stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            if self._proc is not None:
                self._proc.wait()
            else:
                time.sleep(0.05)
            if generation == self._generation and self._queue.empty():
                self._set(False)
