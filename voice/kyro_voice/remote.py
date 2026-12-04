"""KYRO en el iPhone: la app del iPhone le pregunta a este Mac lo que solo sabe hacer JARVIS.

Servidor aparte del de la interfaz (events.py), en 127.0.0.1:47816, con dos rutas:
- GET  /ping → {"ok": true} si la clave es buena (para el botón «Probar» de la app)
- POST /ask  → {"text": "...", "lang": "es"|"en"}  →  {"text": respuesta, "sources": [...]}
               o {"local": true} cuando es de la agenda: eso lo hace la propia app del iPhone,
               que tiene tus tareas.

Todas las peticiones llevan `Authorization: Bearer <clave>`; la clave está en
~/.openjarvis/kyro-remote-token (solo la lee tu usuario) y se pasa al iPhone copiándola con
scripts/kyro-iphone.sh, sin enseñarla en pantalla. Desde fuera solo se llega a este puerto
por HTTPS con Tailscale (`tailscale serve`), que lo abre únicamente a tus dispositivos.

Lo que hace el Mac: memoria de KYRO, resumen del día, tu Google (correo de las dos cuentas y Drive,
solo lectura), búsquedas en internet y conversación con OpenJarvis. No habla en el Mac.
"""

from __future__ import annotations

import base64
import hmac
import json
import logging
import os
import secrets
import subprocess
import tempfile
import threading
import time
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from .brain import clean
from .knowledge import clock_answer, knowledge_question, weather_request
from .google import drive_text, mail_text, next_text, read_question
from .wake import briefing_request, control_command, is_agenda_request, memory_command, rejoin, research_command

log = logging.getLogger("kyro.remote")

TOKEN_FILE = Path.home() / ".openjarvis" / "kyro-remote-token"


def load_token(path: Path = TOKEN_FILE, create: bool = False) -> str:
    """La clave del iPhone. Con `create`, la genera (32 bytes aleatorios) si aún no existe."""
    try:
        token = path.read_text().strip()
        if token:
            return token
    except OSError:
        pass
    if not create:
        return ""
    path.parent.mkdir(parents=True, exist_ok=True)
    token = secrets.token_urlsafe(32)
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w") as fh:
        fh.write(token)
    return token


def route(text: str, now: datetime, *, google: bool = True) -> dict:
    """Quién contesta: {"kind": "local"} (la app del iPhone) o lo que hace el Mac. Lógica pura."""
    if not text or control_command(text):
        return {"kind": "local"}  # idioma, traducción, «para»…: son ajustes de la app
    if memory_command(text):
        return {"kind": "memory", "command": memory_command(text)}
    if briefing_request(text):
        return {"kind": "briefing"}
    weather = weather_request(text)
    if weather:
        return {"kind": "weather", **weather}
    if clock_answer(text, now):
        return {"kind": "clock"}
    question = read_question(text, now) if google else None
    if question and question["type"] in ("drive", "mail"):
        return {"kind": "google", "question": question}  # el Mac ve las dos cuentas
    query = research_command(text)
    if query:
        return {"kind": "research", "query": query}
    if question and question["type"] == "next":
        return {"kind": "local"}  # «¿qué es lo siguiente?»: tus tareas están en la app
    if is_agenda_request(text):
        return {"kind": "local"}
    doubt = knowledge_question(text)
    if doubt:  # dudas de conocimiento: se buscan en internet (el modelo pequeño se inventa los datos)
        return {"kind": "research", "query": doubt, "auto": True}
    return {"kind": "chat"}


VOICES = {"es": "Mónica"}  # inglés: la voz del motor (Samantha)


def synth(text: str, voice: str, rate: int = 185) -> str:
    """La respuesta en audio (WAV) con la voz de macOS, como «data:» para la app. '' si no se pudo.

    En el iPhone, Safari a veces no deja hablar a la web (o lo hace sin volumen después de escuchar);
    un audio normal sí suena, también con el iPhone en silencio.
    """
    try:
        with tempfile.TemporaryDirectory() as d:
            aiff, wav = Path(d) / "r.aiff", Path(d) / "r.wav"
            subprocess.run(["say", "-v", voice, "-r", str(rate), "-o", str(aiff), text[:1500]], check=True, timeout=30, capture_output=True)
            # WAV (16 kHz, mono): lo reproduce cualquier navegador; AAC no está en todos.
            subprocess.run(["afconvert", "-f", "WAVE", "-d", "LEI16@16000", "-c", "1", str(aiff), str(wav)], check=True, timeout=30, capture_output=True)
            return "data:audio/wav;base64," + base64.b64encode(wav.read_bytes()).decode()
    except (OSError, subprocess.SubprocessError) as exc:
        log.info("Sin audio para el iPhone: %s", exc)
        return ""


class Remote:
    """Contesta sin hablar: la voz la pone el iPhone."""

    def __init__(self, engine):
        self.engine = engine
        self._lock = threading.Lock()  # el modelo pequeño atiende de una en una

    def answer(self, text: str, lang: str = "en", audio: bool = False) -> dict:
        """La respuesta; con `audio`, también en voz (AAC) para que la reproduzca el iPhone."""
        out = self._answer(text, lang)
        if audio and out.get("text"):
            speaker = getattr(self.engine, "speaker", None)
            voice = VOICES.get(lang) or getattr(speaker, "voice", "Samantha")
            sound = synth(out["text"], voice, getattr(speaker, "rate", 185))
            if sound:
                out["audio"] = sound
        return out

    def _answer(self, text: str, lang: str = "en") -> dict:
        from .engine import TEXTS, recall_text, salute_for  # evita la importación circular

        lang = "es" if lang == "es" else "en"
        text = rejoin(text).strip()[:500]
        e = self.engine
        r = route(text, datetime.now(), google=e.google is not None)
        kind = r["kind"]
        log.info("iPhone (%s): %s", kind, text)
        if kind == "local":
            return {"local": True}
        if kind == "memory":
            if e.memory is None:
                return {"local": True}
            c = r["command"]
            try:
                if c["type"] == "remember":
                    return {"text": TEXTS["remembered" if e.memory.add(c["text"]) else "already"][lang]}
                if c["type"] == "forget":
                    return {"text": TEXTS["forgot" if e.memory.forget(c["text"]) else "not_found"][lang]}
                return {"text": recall_text(e.memory.items(), lang)}
            except OSError:
                return {"text": "I couldn't open my memory file." if lang == "en" else "No pude abrir mi archivo de memoria."}
        if kind == "briefing":
            if e.proactive is None:
                return {"local": True}
            # Sin tareas: las añade la app del iPhone (son suyas).
            return {"text": e.proactive.briefing_text(lang, salute_for(datetime.now(), lang)), "briefing": True}
        if kind == "weather":
            if getattr(e, "weather", None) is None:
                return {"local": True}
            return {"text": e.weather(r["place"], r["day"], lang)}
        if kind == "clock":
            return {"text": clock_answer(text, datetime.now(), lang)}
        if kind == "google":
            q = r["question"]
            try:
                if not e.google.connected():
                    return {"text": TEXTS["no_drive"][lang]}
                if q["type"] == "mail":
                    return {"text": mail_text(e.google.important_mail(account=q.get("account")), lang)}
                if q["type"] == "next":
                    return {"text": next_text(e.google.next_event(account=q.get("account")), lang)}
                return {"text": drive_text(e.google.drive_search(q["query"], account=q.get("account")), q["query"], lang)}
            except Exception as exc:
                log.warning("Google (iPhone) falló: %s", exc)
                return {"text": TEXTS["google_error"][lang]}
        with self._lock:
            try:
                if kind == "research":
                    if e.search is None:
                        return {"text": TEXTS["no_results"][lang]}
                    results, found = e.search(r["query"])
                    if not results and r.get("auto"):
                        kind = "chat"  # sin resultados: contesta el modelo con lo que sabe
                    elif not results:
                        return {"text": TEXTS["no_results"][lang]}
                if kind == "research":
                    reply = clean("".join(e.brain.research_stream(r["query"], results, lang)))
                    return {"text": reply or TEXTS["no_results"][lang], "sources": found}
                reply = clean("".join(e.brain.reply_stream(text, lang)))
                return {"text": reply or TEXTS["offline"][lang]}
            except Exception as exc:
                log.warning("OpenJarvis (iPhone) falló: %s", exc)
                return {"text": TEXTS["offline"][lang]}


def serve_remote(remote: Remote, port: int, origins: list[str], token_file: Path = TOKEN_FILE) -> ThreadingHTTPServer:
    allowed = set(origins)
    failures: list[float] = []  # intentos con clave mala: se frena a quien prueba claves

    class Handler(BaseHTTPRequestHandler):
        server_version = "KYRO-remote"

        def log_message(self, *args):
            pass

        def _cors(self) -> None:
            origin = self.headers.get("Origin")
            if origin in allowed:
                self.send_header("Access-Control-Allow-Origin", origin)
                self.send_header("Vary", "Origin")

        def _json(self, code: int, payload: dict) -> None:
            body = json.dumps(payload).encode()
            self.send_response(code)
            self._cors()
            self.send_header("Content-Type", "application/json")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def _authorized(self) -> bool:
            origin = self.headers.get("Origin")
            if origin is not None and origin not in allowed:
                return False
            now = time.monotonic()
            failures[:] = [t for t in failures if now - t < 60]
            if len(failures) >= 10:
                return False
            token = load_token(token_file)
            given = (self.headers.get("Authorization") or "").removeprefix("Bearer ").strip()
            if token and given and hmac.compare_digest(token, given):
                return True
            failures.append(now)
            return False

        def do_OPTIONS(self):
            if self.headers.get("Origin") not in allowed:
                return self._json(403, {"error": "origen no permitido"})
            self.send_response(204)
            self._cors()
            self.send_header("Access-Control-Allow-Methods", "GET, POST")
            self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization")
            self.send_header("Access-Control-Max-Age", "600")
            self.end_headers()

        def do_GET(self):
            if self.path != "/ping":
                return self._json(404, {"error": "no existe"})
            if not self._authorized():
                return self._json(401, {"error": "clave no válida"})
            return self._json(200, {"ok": True, "openjarvis": remote.engine.bus.state.get("openjarvis") is True})

        def do_POST(self):
            if self.path != "/ask":
                return self._json(404, {"error": "no existe"})
            if not self._authorized():
                return self._json(401, {"error": "clave no válida"})
            try:
                length = min(int(self.headers.get("Content-Length") or 0), 4000)
                body = json.loads(self.rfile.read(length) or b"{}")
                text = str(body.get("text", "")).strip()
            except (ValueError, AttributeError):
                return self._json(400, {"error": "petición no válida"})
            if not text:
                return self._json(400, {"error": "sin texto"})
            lang = "es" if body.get("lang") == "es" else "en"
            return self._json(200, remote.answer(text, lang, audio=body.get("audio") is True))

    server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    server.daemon_threads = True
    threading.Thread(target=server.serve_forever, name="kyro-iphone", daemon=True).start()
    return server
