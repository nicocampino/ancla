"""KYRO por Telegram: un bot tuyo que lleva notas a la memoria de KYRO y contesta como JARVIS.

- El Mac pregunta a Telegram si hay mensajes (no abre ningún puerto) y solo atiende a TU usuario,
  el que se enlazó con el código de un solo uso de scripts/kyro-telegram.sh. A los demás no les contesta.
- La clave del bot está en ~/.openjarvis/kyro-telegram-token (solo la lee tu usuario) y nunca se escribe
  en el registro. Lo que guardas va a la misma memoria que «recuerda que…» por voz, en este Mac.
- Ojo: los mensajes a un bot no van cifrados de extremo a extremo (pasan por los servidores de Telegram).

Qué entiende:
  /nota <texto>  (o «nota: …», «apunta: …»)  → a la memoria
  «recuerda que…», «olvida que…», «¿qué sabes de mí?»  → memoria, como por voz
  notas de voz → las transcribe con Whisper y las trata igual
  cualquier otra cosa → el tiempo, la hora, dudas (busca en internet), Google, charla
"""

from __future__ import annotations

import hashlib
import hmac
import json
import logging
import os
import re
import tempfile
import threading
import time
from pathlib import Path

import httpx

from .wake import control_command

log = logging.getLogger("kyro.telegram")

TOKEN_FILE = Path.home() / ".openjarvis" / "kyro-telegram-token"
STATE_FILE = Path.home() / ".openjarvis" / "kyro-telegram.json"
TOKEN_SHAPE = re.compile(r"^\d{5,15}:[A-Za-z0-9_-]{30,60}$")
NOTE = re.compile(r"^\s*(?:/nota(?:@\w+)?|nota\s*:|apunta\s*:|guarda\s*:)\s*(.+)$", re.I | re.S)

HELP = {
    "es": ("Soy KYRO. Puedes:\n"
           "• Guardar algo en mi memoria: «/nota …» o «recuerda que …»\n"
           "• Preguntarme qué sé de ti: «¿qué sabes de mí?»\n"
           "• Preguntar el tiempo, la hora o cualquier duda (busco en internet)\n"
           "• Mandarme notas de voz\n"
           "Las tareas y la agenda están en la app de KYRO."),
    "en": ("I'm KYRO. You can:\n"
           "• Save something to my memory: \"/nota …\" or \"recuerda que …\"\n"
           "• Ask what I know about you\n"
           "• Ask the weather, the time or any question (I search the web)\n"
           "• Send me voice notes\n"
           "Tasks and the agenda live in the KYRO app."),
}
TEXT = {
    "agenda": {"es": "Eso es de la agenda: pídeselo a la app de KYRO.", "en": "That's for the agenda: ask the KYRO app."},
    "saved": {"es": "Guardado en mi memoria.", "en": "Saved to my memory."},
    "already": {"es": "Eso ya lo tenía.", "en": "I already had that."},
    "no_memory": {"es": "No puedo abrir mi memoria ahora.", "en": "I can't open my memory right now."},
    "paired": {"es": "Enlazado. A partir de ahora solo te contesto a ti. Escribe /ayuda para ver qué puedo hacer.",
               "en": "Paired. From now on I only answer you. Send /ayuda to see what I can do."},
    "no_voice": {"es": "No he entendido la nota de voz.", "en": "I couldn't understand the voice note."},
    "lang": {"es": "Vale, te contesto en español.", "en": "OK, I'll answer in English."},
    "thinking": {"es": "Un momento…", "en": "One moment…"},
}


def load_state(path: Path = STATE_FILE) -> dict:
    try:
        return json.loads(path.read_text())
    except (OSError, ValueError):
        return {}


def save_state(state: dict, path: Path = STATE_FILE) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w") as fh:
        json.dump(state, fh)


def code_hash(code: str) -> str:
    return hashlib.sha256(code.encode()).hexdigest()


def pairing_ok(state: dict, code: str, now: float) -> bool:
    """¿Es el código de un solo uso de kyro-telegram.sh y no ha caducado (30 min)?"""
    want, until = state.get("pair_hash"), state.get("pair_until", 0)
    return bool(want and code and now < until and hmac.compare_digest(want, code_hash(code)))


def note_text(text: str) -> str | None:
    m = NOTE.match(text or "")
    return m.group(1).strip() if m else None


class TelegramBot:
    def __init__(self, remote, token: str, state_file: Path = STATE_FILE, lang: str = "es"):
        self.remote, self.engine = remote, remote.engine
        self._token = token
        self.state_file = state_file
        self.state = load_state(state_file)
        self.state.setdefault("lang", lang)
        self._client = httpx.Client(timeout=70)

    # --- Telegram ---------------------------------------------------------------------------------
    def _api(self, method: str, **params) -> dict:
        r = self._client.post(f"https://api.telegram.org/bot{self._token}/{method}", json=params)
        data = r.json()
        if not data.get("ok"):
            raise RuntimeError(f"Telegram {method}: {data.get('description', r.status_code)}")
        return data["result"]

    def send(self, chat: int, text: str) -> None:
        for i in range(0, len(text), 4000):
            self._api("sendMessage", chat_id=chat, text=text[i:i + 4000], disable_web_page_preview=True)

    def _voice_text(self, file_id: str) -> str:
        info = self._api("getFile", file_id=file_id)
        if int(info.get("file_size") or 0) > 10_000_000:
            return ""
        r = self._client.get(f"https://api.telegram.org/file/bot{self._token}/{info['file_path']}")
        r.raise_for_status()
        from faster_whisper.audio import decode_audio  # ogg/opus sin ffmpeg (PyAV)

        with tempfile.NamedTemporaryFile(suffix=".oga") as fh:
            fh.write(r.content)
            fh.flush()
            audio = decode_audio(fh.name, sampling_rate=16000)
        return self.engine.stt.transcribe(audio, quick=False, language="es")

    # --- Mensajes ---------------------------------------------------------------------------------
    def reply_to(self, text: str) -> str:
        """La respuesta a un mensaje de tu usuario (sin Telegram: se puede probar)."""
        lang = self.state["lang"]
        text = text.strip()
        if text.split("@")[0] in ("/start", "/ayuda", "/help"):
            return HELP[lang]
        note = note_text(text)
        if note is not None:
            memory = getattr(self.engine, "memory", None)
            if memory is None or not note:
                return TEXT["no_memory"][lang]
            try:
                return TEXT["saved" if memory.add(note) else "already"][lang]
            except OSError:
                return TEXT["no_memory"][lang]
        control = control_command(text)
        if control and control["type"] == "lang":
            self.state["lang"] = control["lang"]
            save_state(self.state, self.state_file)
            return TEXT["lang"][control["lang"]]
        out = self.remote.answer(text, lang)
        if out.get("local"):
            return TEXT["agenda"][lang]
        reply = out.get("text") or ""
        sources = out.get("sources") or []
        if sources:
            reply += "\n\n" + "\n".join(f"• {s['site']}: {s['url']}" for s in sources)
        return reply

    def handle(self, update: dict) -> None:
        msg = update.get("message") or {}
        chat, user = msg.get("chat") or {}, (msg.get("from") or {}).get("id")
        if chat.get("type") != "private" or not user:
            return
        text = msg.get("text") or ""
        owner = self.state.get("user_id")
        if owner != user:
            m = re.match(r"^/start\s+([A-Za-z0-9_-]{8,64})$", text.strip())
            if m and pairing_ok(self.state, m.group(1), time.time()):
                self.state.update(user_id=user, pair_hash=None, pair_until=0)
                save_state(self.state, self.state_file)
                log.info("Telegram: enlazado tu usuario")
                self.send(chat["id"], TEXT["paired"][self.state["lang"]])
            return  # a nadie más se le contesta
        lang = self.state["lang"]
        if msg.get("voice") or msg.get("audio"):
            try:
                text = self._voice_text((msg.get("voice") or msg.get("audio"))["file_id"])
            except Exception as exc:
                log.warning("Telegram: nota de voz falló (%s)", type(exc).__name__)
                text = ""
            if not text:
                return self.send(chat["id"], TEXT["no_voice"][lang])
            self.send(chat["id"], f"🎙️ «{text}»")
        if not text:
            return
        log.info("Telegram: %s", text[:200])
        try:
            self._api("sendChatAction", chat_id=chat["id"], action="typing")
        except Exception:
            pass
        self.send(chat["id"], self.reply_to(text) or TEXT["no_voice"][lang])

    def run(self) -> None:
        offset = None
        wait = 5
        while True:
            try:
                updates = self._api("getUpdates", timeout=50, offset=offset, allowed_updates=["message"])
                wait = 5
                for u in updates:
                    offset = u["update_id"] + 1
                    try:
                        self.handle(u)
                    except Exception as exc:  # un mensaje que falla no para el bot
                        log.warning("Telegram: no pude contestar (%s)", type(exc).__name__)
            except Exception as exc:  # sin red, Mac dormido…: se reintenta (sin escribir la URL, que lleva la clave)
                log.info("Telegram: sin conexión (%s); reintento en %d s", type(exc).__name__, wait)
                time.sleep(wait)
                wait = min(wait * 2, 300)


def start_telegram(remote, token_file: Path = TOKEN_FILE) -> TelegramBot | None:
    try:
        token = token_file.read_text().strip()
    except OSError:
        return None
    if not TOKEN_SHAPE.match(token):
        log.warning("La clave del bot de Telegram no tiene el formato esperado")
        return None
    bot = TelegramBot(remote, token, lang="es")  # por escrito, en español (se cambia con «respóndeme en inglés»)
    threading.Thread(target=bot.run, name="kyro-telegram", daemon=True).start()
    log.info("Telegram: bot en marcha")
    return bot
