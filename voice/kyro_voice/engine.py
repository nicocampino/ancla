"""Máquina de estados de la conversación por voz.

    ESPERA («Hey KYRO») → ATENTO → PENSANDO → HABLANDO → ATENTO (30 s) → ESPERA

- En espera solo despierta con «Hey/Oye KYRO» (con el «hey/oye»: «Kiro viene a cenar» no cuenta).
- «Hey KYRO» solo → «Yes, I'm here. What do you need?»; «Hey KYRO, …» → atiende directamente.
- Atento: todo lo que dices es para KYRO, sin repetir la palabra.
- Mientras habla (o justo después), solo cortan «para», «calla»… o «Hey KYRO»: lo demás suele ser su eco.
- Las respuestas llegan de OpenJarvis en streaming y se dicen frase a frase.

Las piezas (transcripción, cerebro, voz) se inyectan: las pruebas usan versiones falsas.
"""

from __future__ import annotations

import logging
import queue
import re
import threading
import time
from datetime import datetime
from datetime import time as time_of_day
from typing import Callable, Optional

from .audio import Utterance
from .brain import clean, split_sentences
from .events import Bus, now_ms
from .wake import _norm as normalize
from .knowledge import clock_answer, knowledge_question, weather_request
from .google import drive_text, events_text, mail_text, next_text, read_question
from .wake import briefing_request, control_command, find_wake, interrupts, is_agenda_request, memory_command, rejoin, research_command

log = logging.getLogger("kyro.engine")

ECHO_SECONDS = 0.6  # lo que empieza tan poco después de que KYRO calle suele ser su propia voz
SHORT_SECONDS = 2.5  # una llamada («Oye, KYRO») dura menos que esto: se repasa siempre con el modelo preciso
LONG_SECONDS = 8.0  # atento, lo que dura más que esto sin decir «KYRO» suele ser una conversación con otra persona
# El modelo rápido a veces no escribe bien el nombre: si la frase empieza como una llamada, se repasa con el preciso.
MAYBE_CALL = re.compile(r"^(?:oye|hey|hei|ey|ei|eh|hoy|oy|hola|ok|okay|okey)\b|k[iy]r|kair|quir|cair|ciro")

GREETING = {"en": "Yes, I'm here. What do you need?", "es": "Sí, aquí estoy. ¿Qué necesitas?"}
TEXTS = {
    "sleep": {"en": "Okay. Say Hey KYRO whenever you need me.", "es": "Vale. Di «Oye KYRO» cuando me necesites."},
    "lang_en": {"en": "Sure, I'll answer in English from now on.", "es": "Sure, I'll answer in English from now on."},
    "lang_es": {"en": "Claro, a partir de ahora te respondo en español.", "es": "Claro, a partir de ahora te respondo en español."},
    "tr_on": {"en": "Okay, I'll show what you say in English again.", "es": "Vale, vuelvo a traducir al inglés lo que dices."},
    "tr_off": {"en": "Okay, I'll stop translating what you say.", "es": "Vale, dejo de traducir lo que dices."},
    "offline": {"en": "I can't reach OpenJarvis right now. Start it on your Mac and try again.",
                "es": "Ahora no llego a OpenJarvis. Arráncalo en tu Mac y vuelve a intentarlo."},
    "agenda": {"en": "I can't see or change your agenda from here yet. Tell the assistant in the KYRO app and it'll take care of it.",
               "es": "Desde aquí todavía no puedo ver ni cambiar tu agenda. Díselo al asistente de la app de KYRO y lo apunta."},
    "no_app": {"en": "To manage your agenda, open KYRO in Chrome on this Mac and turn on the Mac voice engine in Más, Asistente de voz.",
               "es": "Para tu agenda, abre KYRO en Chrome en este Mac y activa el motor de voz del Mac en Más, Asistente de voz."},
    "app_timeout": {"en": "The KYRO app didn't answer in time. Check that it's open in Chrome.",
                    "es": "La app de KYRO no ha contestado a tiempo. Mira que esté abierta en Chrome."},
    "done": {"en": "Done.", "es": "Hecho."},
    "searching": {"en": "Let me look that up.", "es": "Lo busco."},
    "google_error": {"en": "I couldn't read your Google account right now.", "es": "Ahora no he podido leer tu cuenta de Google."},
    "no_drive": {"en": "Your Google Drive isn't connected yet. Run kyro-google on your Mac to connect it.",
                 "es": "Tu Google Drive aún no está conectado. Ejecuta kyro-google en el Mac para conectarlo."},
    "no_results": {"en": "I couldn't find anything useful about that online.", "es": "No he encontrado nada útil sobre eso en internet."},
    "remembered": {"en": "Got it, I'll remember that.", "es": "Hecho, lo recordaré."},
    "already": {"en": "I already had that one.", "es": "Eso ya lo tenía."},
    "forgot": {"en": "Done, I've forgotten that.", "es": "Hecho, lo he olvidado."},
    "not_found": {"en": "I don't have anything like that in my memory.", "es": "No tengo nada parecido en mi memoria."},
    "empty": {"en": "You haven't asked me to remember anything yet. Just say: recuerda que, and then the thing.",
              "es": "Todavía no me has pedido que recuerde nada. Dime: recuerda que, y lo que sea."},
}


def recall_text(items: list[tuple[str, str]], lang: str) -> str:
    """Repaso literal de lo guardado (lo más reciente primero, como mucho seis)."""
    recent = [text for _, text in items][-6:][::-1]
    if not recent:
        return TEXTS["empty"][lang]
    joined = "; ".join(f"«{t}»" for t in recent)
    more = len(items) - len(recent)
    if lang == "es":
        return f"Me pediste que recordara: {joined}." + (f" Y {more} cosas más." if more else "")
    return f"You asked me to remember: {joined}." + (f" And {more} more." if more else "")


def salute_for(now: datetime, lang: str) -> str:
    hour = now.hour
    if lang == "es":
        word = "Buenos días" if 5 <= hour < 14 else "Buenas tardes" if hour < 21 else "Buenas noches"
        return f"{word}. Así viene tu día."
    word = "Good morning" if 5 <= hour < 12 else "Good afternoon" if hour < 18 else "Good evening"
    return f"{word}. Here's your day."


class Engine:
    def __init__(self, stt, brain, speaker, bus: Bus, *, reply_lang: str = "en", translate: bool = True,
                 attentive_seconds: float = 30.0, clock: Callable[[], float] = time.monotonic,
                 memory=None, on_settings: Callable[[dict], None] = lambda settings: None, bridge=None, search=None,
                 google=None):
        self.stt, self.brain, self.speaker, self.bus = stt, brain, speaker, bus
        self.weather = None  # el tiempo (knowledge.Weather, con Open-Meteo)
        self.search = search  # búsqueda en internet (research.py, con la herramienta de OpenJarvis)
        self.google = google  # tu Google en solo lectura, con los conectores de OpenJarvis (google.py)
        self.proactive = None  # resumen de la mañana y avisos (proactive.py)
        self.bridge = bridge  # la página de KYRO: agenda, avisos, Google (ver bridge.py)
        self.app_question_until = 0.0  # la app preguntó algo («¿lo borro?»): la siguiente frase es para ella
        self.memory = memory  # memoria de KYRO en OpenJarvis (personas/kyro/MEMORY.md)
        self.on_settings = on_settings  # guarda el idioma y la traducción para el próximo arranque
        self.reply_lang, self.translate, self.attentive_seconds, self.clock = reply_lang, translate, attentive_seconds, clock
        self.phase = "starting"
        self.until = 0.0
        self.responding = False
        self.cancelled = False
        self.turn = 0
        self.endpointer = None  # lo pone quien arranca el micrófono (para subir el listón mientras habla)
        self._inbox: "queue.Queue[Utterance]" = queue.Queue()
        self._working = False
        self.received = 0
        threading.Thread(target=self._work, name="kyro-motor", daemon=True).start()

    # ---------- estado ----------

    def _publish(self, **extra) -> None:
        phase = "speaking" if self.speaker.speaking else ("thinking" if self.responding and self.phase not in ("paused",) else self.phase)
        self.bus.update(phase=phase, muted=self.speaker.muted, lang=self.reply_lang, translate=self.translate, updated=now_ms(), **extra)

    def set_phase(self, phase: str, **extra) -> None:
        self.phase = phase
        self._publish(**extra)

    def attend(self) -> None:
        self.until = self.clock() + self.attentive_seconds
        self.set_phase("attentive")

    def ready(self) -> None:
        """Modelos cargados: espera «Hey KYRO» (arranca con el Mac, así que no hay nadie hablándole todavía)."""
        self.set_phase("standby")

    def tick(self) -> None:
        if self.phase == "attentive" and self.clock() > self.until and not self.busy():
            self.set_phase("standby")

    def busy(self) -> bool:
        return self.responding or self.speaker.busy()

    def idle(self) -> bool:
        return self._inbox.empty() and not self._working and not self.busy()

    def on_speaking(self, speaking: bool) -> None:
        if self.endpointer is not None:
            self.endpointer.boost = 1.8 if speaking else 1.0
        if not speaking and not self.responding and self.phase not in ("paused", "standby"):
            self.attend()
        else:
            self._publish()

    # ---------- audio ----------

    def submit(self, utterance: Utterance) -> None:
        self.received += 1
        self._inbox.put(utterance)

    def _work(self) -> None:
        while True:
            utterance = self._inbox.get()
            self._working = True
            try:
                self.process(utterance)
            except Exception:  # pragma: no cover - que un fallo no pare la escucha
                log.exception("Error atendiendo una frase")
            finally:
                self._working = False

    def process(self, utt: Utterance) -> None:
        if self.phase in ("paused", "starting", "error"):
            log.debug("Frase ignorada: estado %s", self.phase)
            return
        if not self.stt.has_speech(utt.audio):
            log.debug("Frase sin voz (ruido)")
            return
        # Eco solo mientras suena su voz (o justo después). Pensando todavía no habla: lo que digas es tuyo.
        echo = self.speaker.busy() or utt.started < self.speaker.last_end + ECHO_SECONDS
        log.debug("Frase de %.1f s en %s%s", len(utt.audio) / 16000, self.phase, " (posible eco)" if echo else "")
        if echo:
            text = self.stt.transcribe(utt.audio, quick=True)
            if not text or not interrupts(text):
                return  # su propia voz u otra cosa mientras habla
            log.info("Interrupción: %s", text)
            self.interrupt()
            wake = find_wake(text)
            if wake.found and wake.rest:
                full = find_wake(self.stt.transcribe(utt.audio))
                self.handle(full.rest if full.found and full.rest else wake.rest)
            else:
                self.attend()
            return
        if self.phase == "standby":
            quick = self.stt.transcribe(utt.audio, quick=True)
            log.debug("En espera, rápido oyó: %r", quick)
            wake = find_wake(quick, strict=True)
            if not wake.found:
                # Repaso con el modelo preciso si empieza como una llamada o es corta (como «Oye, KYRO»).
                short = len(utt.audio) / 16000 <= SHORT_SECONDS
                if not short and not MAYBE_CALL.search(normalize(quick)):
                    return  # no era para KYRO: ni se guarda ni se enseña
                precise = self.stt.transcribe(utt.audio)
                log.debug("En espera, preciso oyó: %r", precise)
                wake = find_wake(precise, strict=True)
                if not wake.found:
                    return
            else:
                full = find_wake(self.stt.transcribe(utt.audio))
                if full.found:
                    wake = full
            log.info("Despierta: %s", wake.rest or "(solo la palabra)")
            if not wake.rest:
                warm = getattr(self.brain, "warm", None)
                if warm:  # carga el modelo mientras saluda: la primera respuesta llega antes
                    threading.Thread(target=warm, name="kyro-calentar", daemon=True).start()
                self.greet()
            else:
                self.handle(wake.rest)
            return
        # Atento: todo es para KYRO, salvo las frases muy largas sin su nombre (suelen ser conversación con otros).
        began = time.monotonic()
        text = self.stt.transcribe(utt.audio)
        if not text:
            return
        log.info("Transcrito en %.2f s", time.monotonic() - began)
        wake = find_wake(text)
        if not wake.found and len(utt.audio) / 16000 > LONG_SECONDS:
            log.debug("Frase larga sin «Hey KYRO»: no parece para KYRO (%r)", text)
            return
        if wake.found and not wake.rest:
            self.greet()
            return
        self.handle(wake.rest if wake.found else text)

    # ---------- acciones ----------

    def say(self, text: str) -> None:
        self._publish(reply=text)
        self.speaker.say(text)
        if not self.speaker.busy():
            self.attend()

    def greet(self) -> None:
        self.until = self.clock() + self.attentive_seconds
        self.phase = "attentive"
        self.say(GREETING.get(self.reply_lang, GREETING["en"]))

    def interrupt(self) -> None:
        self.cancelled = True
        self.speaker.stop()

    def handle(self, text: str) -> None:
        text = rejoin(text).strip()
        if not text:
            return self.attend()
        self.bus.update(sources=None)  # las fuentes son de la búsqueda anterior
        control = control_command(text)
        if control:
            return self.run_control(control)
        if self.bridge is not None and self.clock() < self.app_question_until:
            return self.via_app(text)  # contesta a lo que preguntó la app («sí», «no», «el segundo»…)
        remember = memory_command(text) if self.memory is not None else None
        if remember:
            return self.run_memory(remember, text)
        if self.proactive is not None and briefing_request(text):
            return self.brief(text)
        question = read_question(text, datetime.now()) if self.google is not None else None
        if question and question["type"] == "drive":
            return self.via_google(question, text)  # «busca en mi Drive…» (antes que buscar en internet)
        weather = weather_request(text) if self.weather is not None else None
        if weather:
            return self.via_fact(text, lambda lang: self.weather(weather["place"], weather["day"], lang))
        clock = clock_answer(text, datetime.now(), self.reply_lang)
        if clock:
            return self.via_fact(text, lambda lang: clock_answer(text, datetime.now(), lang))
        query = research_command(text) if self.search is not None else None
        if query:
            return self.via_research(query, text)
        if is_agenda_request(text) and self.bridge is not None:
            if self.bridge.available():
                return self.via_app(text)
            # Sin la app abierta: lo que solo es leer se contesta con tu Google, si está conectado.
            if question and self.google.connected():
                return self.via_google(question, text)
            log.info("Tú (agenda, sin la app abierta): %s", text)
            self.phase = "attentive"
            self._publish(heard=text, heard_en=None)
            return self.say(TEXTS["no_app"][self.reply_lang])
        if is_agenda_request(text):
            log.info("Tú (agenda, aún sin conectar): %s", text)
            self.phase = "attentive"
            self._publish(heard=text, heard_en=None)
            return self.say(TEXTS["agenda"][self.reply_lang])
        doubt = knowledge_question(text) if self.search is not None else None
        if doubt:  # dudas de conocimiento: se buscan (el modelo pequeño se inventa los datos)
            return self.via_research(doubt, text, auto=True)
        if self.responding:  # hablas mientras piensa: la nueva frase sustituye a la anterior
            self.speaker.stop()
        self.turn += 1
        turn = self.turn
        log.info("Tú: %s", text)
        self.phase = "attentive"
        self.cancelled = False
        self.responding = True
        self._publish(heard=text, heard_en=None, reply="", turn=turn)
        threading.Thread(target=self._respond, args=(text, turn), name="kyro-respuesta", daemon=True).start()

    def _respond(self, text: str, turn: int) -> None:
        buffer = ""
        full = ""
        started = time.monotonic()
        first: float | None = None
        stale = lambda: self.cancelled or turn != self.turn  # noqa: E731 — cortado, o ya hay otra pregunta
        try:
            for chunk in self.brain.reply_stream(text, self.reply_lang, cancelled=stale):
                buffer += chunk
                full += chunk
                ready, buffer = split_sentences(buffer)
                for sentence in ready:
                    if not stale():
                        first = first or time.monotonic() - started
                        self.speaker.say(clean(sentence))
                if not stale():
                    self._publish(reply=clean(full))
            if not stale() and clean(buffer):
                first = first or time.monotonic() - started
                self.speaker.say(clean(buffer))
            log.info("KYRO (primera frase a los %.1f s, completa a los %.1f s): %s", first or 0, time.monotonic() - started, clean(full))
        except Exception as exc:
            log.warning("OpenJarvis falló: %s", exc)
            full = TEXTS["offline"][self.reply_lang]
            if not stale():
                self.speaker.say(full)
            self.bus.update(openjarvis=False)
        finally:
            if turn == self.turn:
                self.responding = False
                self._publish(reply=clean(full))
                if not self.speaker.busy() and self.phase != "paused":
                    self.attend()
        if self.translate and self.reply_lang == "en" and not stale():
            # Después de responder, para no retrasar la respuesta: el modelo atiende de una en una.
            try:
                english = self.brain.translate(text)
                log.info("EN: %s", english)
                if turn == self.turn and english:
                    self._publish(heard_en=english)
            except Exception as exc:  # la traducción es un extra: si falla, no pasa nada
                log.info("Sin traducción: %s", exc)

    def via_fact(self, text: str, answer) -> None:
        """Respuestas que no pasan por el modelo (el tiempo, la hora): se buscan aparte y se dicen."""
        if self.responding:
            self.speaker.stop()
        self.turn += 1
        turn = self.turn
        log.info("Tú (dato): %s", text)
        self.phase = "attentive"
        self.cancelled = False
        self.responding = True
        self._publish(heard=text, heard_en=None, reply="", sources=None, turn=turn)

        def work():
            reply = ""
            try:
                reply = answer(self.reply_lang) or ""
                if reply and not (self.cancelled or turn != self.turn):
                    self.speaker.say(reply)
                log.info("KYRO (dato): %s", reply)
            finally:
                if turn == self.turn:
                    self.responding = False
                    self._publish(reply=reply)
                    if not self.speaker.busy() and self.phase != "paused":
                        self.attend()

        threading.Thread(target=work, name="kyro-dato", daemon=True).start()

    def via_research(self, query: str, text: str, auto: bool = False) -> None:
        """«Busca…»: avisa, busca con OpenJarvis y resume en voz solo lo encontrado, con sus fuentes."""
        if self.responding:
            self.speaker.stop()
        self.turn += 1
        turn = self.turn
        log.info("Tú (buscar en internet): %s", query)
        self.phase = "attentive"
        self.cancelled = False
        self.responding = True
        self._publish(heard=text, heard_en=None, reply="", sources=None, turn=turn)
        self.speaker.say(TEXTS["searching"][self.reply_lang])  # la búsqueda y el resumen tardan unos segundos
        threading.Thread(target=self._research_worker, args=(query, text, turn, auto), name="kyro-busqueda", daemon=True).start()

    def _research_worker(self, query: str, text: str, turn: int, auto: bool = False) -> None:
        started = time.monotonic()
        stale = lambda: self.cancelled or turn != self.turn  # noqa: E731
        full = ""
        try:
            results, found = self.search(query)
            log.info("Búsqueda (%.1f s): %d fuentes %s", time.monotonic() - started, len(found), [s["site"] for s in found])
            if stale():
                return
            if not results and not auto:
                full = TEXTS["no_results"][self.reply_lang]
                self.speaker.say(full)
            else:
                # Sin resultados en una duda que no pediste buscar: contesta el modelo con lo que sabe.
                if results:
                    self._publish(sources=found)
                    stream = self.brain.research_stream(query, results, self.reply_lang, cancelled=stale)
                else:
                    stream = self.brain.reply_stream(text, self.reply_lang, cancelled=stale)
                buffer = ""
                for chunk in stream:
                    buffer += chunk
                    full += chunk
                    ready, buffer = split_sentences(buffer)
                    for sentence in ready:
                        if not stale():
                            self.speaker.say(clean(sentence))
                    if not stale():
                        self._publish(reply=clean(full))
                if not stale() and clean(buffer):
                    self.speaker.say(clean(buffer))
            log.info("KYRO (búsqueda, %.1f s): %s", time.monotonic() - started, clean(full))
        except Exception as exc:
            log.warning("La búsqueda falló: %s", exc)
            full = TEXTS["no_results"][self.reply_lang]
            if not stale():
                self.speaker.say(full)
        finally:
            if turn == self.turn:
                self.responding = False
                self._publish(reply=clean(full))
                if not self.speaker.busy() and self.phase != "paused":
                    self.attend()
        if self.translate and self.reply_lang == "en" and not stale():
            try:
                english = self.brain.translate(text)
                if turn == self.turn and english:
                    self._publish(heard_en=english)
            except Exception as exc:
                log.info("Sin traducción: %s", exc)

    def brief(self, text: str = "") -> None:
        """Resumen del día: lo pides («buenos días») o llega solo a la hora elegida (text vacío)."""
        if self.responding:
            return
        self.turn += 1
        turn = self.turn
        log.info("Resumen del día (%s)", "pedido" if text else "a su hora")
        self.phase = "attentive"
        self.cancelled = False
        self.responding = True
        self._publish(heard=text or None, heard_en=None, reply="", sources=None, turn=turn)
        threading.Thread(target=self._brief_worker, args=(turn,), name="kyro-resumen", daemon=True).start()

    def _brief_worker(self, turn: int) -> None:
        lang = self.reply_lang
        now = datetime.now()
        hello = salute_for(now, lang)
        app_tasks = None
        if self.bridge is not None and self.bridge.available():
            # Tus tareas de hoy están en la app: se le pregunta como si lo dijeras tú.
            answer = self.bridge.ask("¿qué tengo hoy?", lang)
            app_tasks = (answer or {}).get("text")
        try:
            reply = self.proactive.briefing_text(lang, hello, app_tasks)
        except Exception as exc:
            log.warning("Resumen falló: %s", exc)
            reply = hello
        if now.time() < time_of_day(12, 0):
            self.proactive.mark_briefed(now.date())
        if turn != self.turn or self.cancelled:
            return
        self.responding = False
        self._publish(reply=reply)
        self.speaker.say(reply)
        if not self.speaker.busy() and self.phase != "paused":
            self.attend()

    def via_google(self, question: dict, text: str) -> None:
        """Lectura de tu Google con los conectores de OpenJarvis. Respuesta fija, sin pasar por el modelo."""
        if self.responding:
            self.speaker.stop()
        self.turn += 1
        turn = self.turn
        log.info("Tú (Google, solo lectura): %s", text)
        self.phase = "attentive"
        self.cancelled = False
        self.responding = True
        self._publish(heard=text, heard_en=None, reply="", turn=turn)
        threading.Thread(target=self._google_worker, args=(question, turn), name="kyro-google", daemon=True).start()

    def _google_worker(self, question: dict, turn: int) -> None:
        lang = self.reply_lang
        started = time.monotonic()
        try:
            if not self.google.connected():
                reply = TEXTS["no_drive"][lang]
            elif question["type"] == "events":
                events = self.google.events(question["start"], question["days"], account=question.get("account"))
                reply = events_text(events, question["start"], question["days"], datetime.now().date(), lang)
            elif question["type"] == "next":
                reply = next_text(self.google.next_event(account=question.get("account")), lang)
            elif question["type"] == "mail":
                reply = mail_text(self.google.important_mail(account=question.get("account")), lang)
            else:
                reply = drive_text(self.google.drive_search(question["query"], account=question.get("account")), question["query"], lang)
        except Exception as exc:  # sin conexión, permiso retirado, API sin activar…
            log.warning("Google falló: %s", exc)
            reply = TEXTS["google_error"][lang]
        log.info("Google (%.1f s): %s", time.monotonic() - started, reply)
        if turn != self.turn or self.cancelled:
            return
        self.responding = False
        self._publish(reply=reply)
        self.speaker.say(reply)
        if not self.speaker.busy() and self.phase != "paused":
            self.attend()

    def via_app(self, text: str) -> None:
        """La agenda la lleva la app de KYRO: se le pasa la frase y se dice lo que conteste."""
        if self.responding:
            self.speaker.stop()
        self.turn += 1
        turn = self.turn
        log.info("Tú (agenda → app de KYRO): %s", text)
        self.phase = "attentive"
        self.cancelled = False
        self.responding = True
        self.app_question_until = 0.0
        self._publish(heard=text, heard_en=None, reply="", turn=turn)
        threading.Thread(target=self._app_worker, args=(text, turn), name="kyro-app", daemon=True).start()

    def _app_worker(self, text: str, turn: int) -> None:
        started = time.monotonic()
        result = self.bridge.ask(text, self.reply_lang)
        if turn != self.turn or self.cancelled:
            return
        if result is None:
            reply = TEXTS["app_timeout"][self.reply_lang]
        else:
            reply = result.get("text") or TEXTS["done"][self.reply_lang]
            if result.get("ask"):
                self.app_question_until = self.clock() + 120
        log.info("App de KYRO (%.1f s): %s", time.monotonic() - started, reply)
        self.responding = False
        self._publish(reply=reply)
        self.speaker.say(reply)
        if not self.speaker.busy() and self.phase != "paused":
            self.attend()
        if self.translate and self.reply_lang == "en":
            try:
                english = self.brain.translate(text)
                if turn == self.turn and english:
                    self._publish(heard_en=english)
            except Exception as exc:  # la traducción es un extra
                log.info("Sin traducción: %s", exc)

    def run_memory(self, command: dict, text: str) -> None:
        log.info("Tú (memoria): %s", text)
        self.phase = "attentive"
        self._publish(heard=text, heard_en=None)
        lang = self.reply_lang
        try:
            if command["type"] == "remember":
                saved = self.memory.add(command["text"])
                reply = TEXTS["remembered" if saved else "already"][lang]
            elif command["type"] == "forget":
                reply = TEXTS["forgot" if self.memory.forget(command["text"]) else "not_found"][lang]
            else:
                reply = recall_text(self.memory.items(), lang)
        except OSError as exc:
            log.warning("Memoria no disponible: %s", exc)
            reply = "I couldn't open my memory file." if lang == "en" else "No pude abrir mi archivo de memoria."
        self.say(reply)

    def run_control(self, control: dict) -> None:
        kind = control["type"]
        if kind == "stop":
            self.interrupt()
            self.attend()
        elif kind == "sleep":
            self.interrupt()
            self.speaker.say(TEXTS["sleep"][self.reply_lang])
            self.set_phase("standby", reply=TEXTS["sleep"][self.reply_lang])
        elif kind == "lang":
            self.reply_lang = control["lang"]
            self.brain.forget()  # el historial en el otro idioma confundiría al modelo
            self.on_settings({"reply_language": self.reply_lang, "translate": self.translate})
            self.say(TEXTS["lang_en" if self.reply_lang == "en" else "lang_es"][self.reply_lang])
        elif kind == "translate":
            self.translate = control["on"]
            self.on_settings({"reply_language": self.reply_lang, "translate": self.translate})
            self.say(TEXTS["tr_on" if self.translate else "tr_off"][self.reply_lang])

    # ---------- control desde la interfaz ----------

    def control(self, action: str) -> bool:
        if action == "pause":
            self.interrupt()
            self.set_phase("paused")
        elif action == "resume":
            self.set_phase("standby")  # vuelve a esperar «Hey KYRO»; solo «listen» escucha sin la palabra
        elif action == "listen":
            self.interrupt()
            self.attend()
        elif action == "stop_speaking":
            self.interrupt()
            self.attend()
        elif action in ("mute", "unmute"):
            self.speaker.muted = action == "mute"
            if self.speaker.muted:
                self.speaker.stop()
            self._publish()
        else:
            return False
        return True
