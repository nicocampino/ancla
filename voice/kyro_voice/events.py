"""Estado del motor de voz para la interfaz de KYRO (y cualquier cliente local).

Servidor mínimo en 127.0.0.1 (sin dependencias):
- GET  /events  → Server-Sent Events con el estado cada vez que cambia
- GET  /state   → el estado actual en JSON
- POST /control → {"action": "pause" | "resume" | "stop_speaking" | "mute" | "unmute"}

Solo atiende a los orígenes de KYRO (CORS) y nunca sale de este ordenador.
"""

from __future__ import annotations

import json
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Callable


class Bus:
    """Guarda el último estado y avisa a quien espera cambios."""

    def __init__(self):
        self.state: dict = {}
        self.version = 0
        self.clients = 0  # páginas de KYRO conectadas ahora mismo
        self._cond = threading.Condition()

    def update(self, **changes) -> None:
        with self._cond:
            self.state.update(changes)
            self.version += 1
            self._cond.notify_all()

    def snapshot(self) -> tuple[int, dict]:
        with self._cond:
            return self.version, dict(self.state)

    def wait(self, after: int, timeout: float) -> tuple[int, dict]:
        with self._cond:
            self._cond.wait_for(lambda: self.version != after, timeout=timeout)
            return self.version, dict(self.state)


def serve(bus: Bus, port: int, origins: list[str], control: Callable[[str], bool], bridge=None) -> ThreadingHTTPServer:
    """`bridge` (opcional): atiende POST /claim y POST /reply de la página de KYRO (ver bridge.py)."""
    allowed = set(origins)

    class Handler(BaseHTTPRequestHandler):
        server_version = "KYRO-voice"

        def log_message(self, *args):  # sin ruido en la terminal
            pass

        def _origin_ok(self) -> bool:
            origin = self.headers.get("Origin")
            return origin is None or origin in allowed

        def _cors(self) -> None:
            origin = self.headers.get("Origin")
            if origin in allowed:
                self.send_header("Access-Control-Allow-Origin", origin)
                self.send_header("Vary", "Origin")
                self.send_header("Access-Control-Allow-Private-Network", "true")

        def _json(self, code: int, payload: dict) -> None:
            body = json.dumps(payload).encode()
            self.send_response(code)
            self._cors()
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_OPTIONS(self):
            if not self._origin_ok():
                return self._json(403, {"error": "origen no permitido"})
            self.send_response(204)
            self._cors()
            self.send_header("Access-Control-Allow-Methods", "GET, POST")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
            self.end_headers()

        def do_GET(self):
            if not self._origin_ok():
                return self._json(403, {"error": "origen no permitido"})
            if self.path == "/state":
                return self._json(200, bus.snapshot()[1])
            if self.path != "/events":
                return self._json(404, {"error": "no existe"})
            self.send_response(200)
            self._cors()
            self.send_header("Content-Type", "text/event-stream")
            self.send_header("Cache-Control", "no-cache")
            self.end_headers()
            version, state = bus.snapshot()
            page = self.headers.get("Origin") in allowed  # una página de KYRO (no curl ni otro programa)
            if page:
                with bus._cond:  # noqa: SLF001
                    bus.clients += 1
            try:
                self.wfile.write(f"data: {json.dumps(state)}\n\n".encode())
                self.wfile.flush()
                while True:
                    new_version, state = bus.wait(version, timeout=15)
                    if new_version == version:
                        self.wfile.write(b": sigo aqui\n\n")  # mantiene viva la conexión
                    else:
                        version = new_version
                        self.wfile.write(f"data: {json.dumps(state)}\n\n".encode())
                    self.wfile.flush()
            except (BrokenPipeError, ConnectionResetError):
                return
            finally:
                if page:
                    with bus._cond:  # noqa: SLF001
                        bus.clients -= 1

        def do_POST(self):
            if not self._origin_ok():
                return self._json(403, {"error": "origen no permitido"})
            try:
                length = min(int(self.headers.get("Content-Length") or 0), 4000)
                body = json.loads(self.rfile.read(length) or b"{}")
                if not isinstance(body, dict):
                    raise ValueError
            except (ValueError, AttributeError):
                return self._json(400, {"error": "petición no válida"})
            if self.path == "/control":
                ok = control(str(body.get("action", "")))
            elif self.path == "/claim" and bridge is not None:
                ok = bridge.claim(str(body.get("id", "")))
            elif self.path == "/reply" and bridge is not None:
                ok = bridge.reply(str(body.get("id", "")), body)
            else:
                return self._json(404, {"error": "no existe"})
            return self._json(200 if ok else 409, {"ok": ok})

    server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    server.daemon_threads = True
    threading.Thread(target=server.serve_forever, name="kyro-eventos", daemon=True).start()
    return server


def now_ms() -> int:
    return int(time.time() * 1000)
