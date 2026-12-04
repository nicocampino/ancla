"""Arranca el motor de voz de KYRO.

    python -m kyro_voice                 # micrófono real
    python -m kyro_voice --file a.wav    # prueba con grabaciones (16 kHz) en vez del micrófono
    python -m kyro_voice --no-speak      # sin voz (solo texto)
    python -m kyro_voice --voices        # voces de macOS disponibles
"""

from __future__ import annotations

import argparse
import json
import logging
import sys
import threading
import time
from datetime import time as dtime
from pathlib import Path

from .audio import Endpointer, MicSource, file_blocks
from .brain import Brain
from .config import CONFIG_PATH, load_config
from .engine import Engine
from .bridge import Bridge
from .events import Bus, serve
from .memory import Memory
from .google import GoogleReader
from .proactive import Proactive, parse_hhmm
from .remote import Remote, serve_remote
from .telegram import start_telegram
from .knowledge import Weather
from .research import WebSearch
from .speaker import Speaker, voices
from .stt import Transcriber

log = logging.getLogger("kyro")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="kyro-voice", description="Motor de voz de KYRO sobre OpenJarvis")
    parser.add_argument("--file", nargs="+", type=Path, help="WAV de 16 kHz en lugar del micrófono (pruebas)")
    parser.add_argument("--no-speak", action="store_true", help="no reproducir la voz")
    parser.add_argument("--voices", action="store_true", help="listar las voces de macOS")
    parser.add_argument("--config", type=Path, default=CONFIG_PATH)
    parser.add_argument("--verbose", action="store_true", help="explica qué hace con cada frase")
    parser.add_argument("--keep", action="store_true", help="con --file: sigue en marcha al terminar (para probar la interfaz)")
    parser.add_argument("--wait-page", action="store_true", help="con --file: espera a que se conecte una página de KYRO")
    args = parser.parse_args(argv)

    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(message)s", datefmt="%H:%M:%S")
    if args.verbose:
        logging.getLogger("kyro").setLevel(logging.DEBUG)
    for noisy in ("httpx", "faster_whisper"):
        logging.getLogger(noisy).setLevel(logging.WARNING)

    if args.voices:
        for name, lang in voices():
            if lang.startswith(("en", "es")):
                print(f"{name:32} {lang}")
        return 0

    cfg = load_config(args.config)
    # Lo que cambiaste por voz («respóndeme en español», «deja de traducir») se mantiene entre arranques.
    state_path = Path(cfg.state_file).expanduser()
    try:
        saved = json.loads(state_path.read_text())
        cfg.reply_language = saved.get("reply_language", cfg.reply_language) if saved.get("reply_language") in ("en", "es") else cfg.reply_language
        cfg.translate = bool(saved.get("translate", cfg.translate))
    except (OSError, ValueError):
        pass

    def save_settings(settings: dict) -> None:
        try:
            state_path.parent.mkdir(parents=True, exist_ok=True)
            state_path.write_text(json.dumps(settings))
        except OSError as exc:
            log.warning("No pude guardar los ajustes de voz: %s", exc)

    bus = Bus()
    bus.update(phase="starting", wake_phrase="Hey KYRO", openjarvis=None, mic="off", level=0.0, heard="", heard_en=None, reply="")
    speaker = Speaker(cfg.voice, cfg.voice_rate, command="" if args.no_speak else "say")
    stt = Transcriber(cfg.wake_model, cfg.command_model, cfg.device)
    brain = Brain(cfg.openjarvis_url, cfg.key_file, cfg.model)
    engine = Engine(stt, brain, speaker, bus, reply_lang=cfg.reply_language, translate=cfg.translate,
                    attentive_seconds=cfg.attentive_seconds, memory=Memory(Path(cfg.memory_file).expanduser()),
                    on_settings=save_settings, bridge=None)
    bridge = Bridge(bus)
    engine.bridge = bridge
    engine.search = WebSearch()
    engine.weather = Weather(cfg.weather_place)
    engine.google = GoogleReader(cfg.google_main_account)  # solo lectura; si no está conectado, no se usa
    engine.proactive = Proactive(
        engine.google, briefing_at=parse_hhmm(cfg.briefing_time, dtime(8, 30)), reminder_minutes=cfg.reminder_minutes,
        quiet_start=parse_hhmm(cfg.quiet_start, dtime(22, 0)), quiet_end=parse_hhmm(cfg.quiet_end, dtime(8, 0)),
        state_file=Path(cfg.state_file).expanduser().with_name("kyro-proactive.json"),
    )
    speaker.on_change = engine.on_speaking

    try:
        serve(bus, cfg.events_port, cfg.allowed_origins, engine.control, bridge)
        log.info("Estado para la interfaz en http://127.0.0.1:%s/events", cfg.events_port)
    except OSError as exc:
        log.error("No puedo abrir el puerto %s (%s). ¿Ya hay otro motor de voz en marcha?", cfg.events_port, exc)
        return 1
    remote = Remote(engine)  # iPhone y Telegram comparten el turno del modelo
    if cfg.remote_port:
        try:
            serve_remote(remote, cfg.remote_port, cfg.allowed_origins)
            log.info("App del iPhone: http://127.0.0.1:%s (con clave)", cfg.remote_port)
        except OSError as exc:
            log.warning("No pude abrir el puerto del iPhone %s: %s", cfg.remote_port, exc)

    start_telegram(remote)  # solo si existe ~/.openjarvis/kyro-telegram-token (scripts/kyro-telegram.sh)

    log.info("Cargando Whisper (%s para esperar, %s para órdenes)…", cfg.wake_model, cfg.command_model)
    stt.load()
    bus.update(models={k: f"{m}@{stt.devices[k]}" for k, m in (("wake", cfg.wake_model), ("command", cfg.command_model))})
    online = brain.health()
    bus.update(openjarvis=online)
    if not online:
        log.warning("OpenJarvis no responde en %s: arráncalo con bash ~/m1/scripts/kyro-openjarvis.sh", cfg.openjarvis_url)

    endpointer = Endpointer()
    engine.endpointer = endpointer
    last_level = [0.0]

    def feed(block) -> None:
        utterance = endpointer.feed(block)
        now = time.monotonic()
        if now - last_level[0] > 0.12:  # actividad de voz para la interfaz, unas 8 veces por segundo
            last_level[0] = now
            bus.update(level=round(endpointer.level, 3))
        if utterance is not None:
            engine.submit(utterance)

    engine.ready()

    if args.file:
        bus.update(mic="file")
        if args.wait_page:
            log.info("Esperando a que se conecte una página de KYRO…")
            while not bridge.available():
                time.sleep(0.2)
            time.sleep(1)
        # En tiempo real, como un micrófono: entre grabaciones se espera a que KYRO termine de contestar.
        for block in file_blocks(args.file):
            before = engine.received
            feed(block)
            engine.tick()
            time.sleep(len(block) / 16000)
            if engine.received > before:
                time.sleep(0.2)
                while not engine.idle() or engine.responding:
                    time.sleep(0.05)
                    engine.tick()
        time.sleep(0.5)
        while not engine.idle() or engine.responding:
            time.sleep(0.05)
        time.sleep(3)  # la traducción llega después de la respuesta
        try:
            while args.keep:
                time.sleep(0.25)
                engine.tick()
        except KeyboardInterrupt:
            pass
        return 0

    mic = MicSource(feed, cfg.input_device or None)
    # Si macOS está preguntando por el permiso del micrófono, esto espera a que respondas.
    bus.update(mic="waiting")
    log.info("Abriendo el micrófono (si macOS pregunta por el permiso, acéptalo)…")
    try:
        mic.start()
    except Exception as exc:
        log.error("No pude abrir el micrófono: %s", exc)
        bus.update(mic="error", phase="error", error=str(exc))
        return 1
    bus.update(mic="on")
    log.info("Escuchando. Di «Hey KYRO» (o «Oye KYRO»). Ctrl+C para salir.")
    started = time.monotonic()
    warned = False
    last_health = started
    last_proactive = 0.0
    try:
        while True:
            time.sleep(0.25)
            engine.tick()
            # macOS entrega silencio absoluto cuando no da permiso al micrófono.
            if not warned and time.monotonic() - started > 5 and mic.peak == 0.0:
                warned = True
                log.warning("El micrófono solo da silencio: macOS no le ha dado permiso a este programa.")
                bus.update(mic="silent")
            elif warned and mic.peak > 0.0:
                warned = False
                bus.update(mic="on")
            # Cada 30 s: ¿toca el resumen de la mañana? ¿alguna cita empieza pronto?
            if time.monotonic() - last_proactive > 30:
                last_proactive = time.monotonic()
                if engine.proactive.briefing_due() and engine.phase in ("standby", "attentive") and not engine.busy():
                    engine.brief()
                threading.Thread(target=engine.proactive.check_reminders, daemon=True).start()
            if bus.state.get("openjarvis") is not True and time.monotonic() - last_health > 15:
                last_health = time.monotonic()
                bus.update(openjarvis=brain.health())
    except KeyboardInterrupt:
        log.info("Hasta luego.")
    finally:
        mic.stop()
        speaker.stop()
    return 0


if __name__ == "__main__":
    sys.exit(main())
