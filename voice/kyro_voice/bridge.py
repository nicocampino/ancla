"""Puente con la página de KYRO abierta en este Mac.

Tus tareas, avisos y la conexión con Google (Calendar, Gmail) viven en la app web de KYRO, que ya
sabe entender órdenes de agenda en español (con confirmación para borrar y deshacer). Así que las
peticiones de agenda que oye el motor de voz se pasan a esa página:

    motor → estado {"command": {id, text, lang}} → la página lo reclama (POST /claim)
          → lo ejecuta con sus reglas → responde (POST /reply {id, text, ask}) → el motor lo dice

Solo actúa la primera pestaña que reclama cada orden. Si no hay ninguna página conectada, el motor
lo dice en vez de fingir que lo ha hecho.
"""

from __future__ import annotations

import threading
import uuid
from typing import Optional

from .events import Bus


class Bridge:
    def __init__(self, bus: Bus, timeout: float = 25.0):
        self.bus = bus
        self.timeout = timeout
        self._lock = threading.Lock()
        self._waiting: dict[str, list] = {}  # id → [evento, respuesta]
        self._claimed: set[str] = set()

    def available(self) -> bool:
        return self.bus.clients > 0

    def ask(self, text: str, lang: str) -> Optional[dict]:
        """Manda la orden a la página y espera su respuesta. None si nadie contesta a tiempo."""
        cid = uuid.uuid4().hex[:10]
        done = threading.Event()
        with self._lock:
            self._waiting[cid] = [done, None]
        self.bus.update(command={"id": cid, "text": text, "lang": lang})
        answered = done.wait(self.timeout)
        with self._lock:
            result = self._waiting.pop(cid, [None, None])[1]
            self._claimed.discard(cid)
        self.bus.update(command=None)
        return result if answered else None

    def claim(self, cid: str) -> bool:
        """La primera pestaña que la pide se la queda; las demás no la ejecutan."""
        with self._lock:
            if cid in self._waiting and cid not in self._claimed:
                self._claimed.add(cid)
                return True
            return False

    def reply(self, cid: str, payload: dict) -> bool:
        with self._lock:
            entry = self._waiting.get(cid)
            if entry is None or cid not in self._claimed:
                return False
            text = str(payload.get("text") or "").strip()[:600]
            ask = payload.get("ask") if payload.get("ask") in ("confirm", "choose") else None
            entry[1] = {"text": text, "ask": ask}
            entry[0].set()
            return True
