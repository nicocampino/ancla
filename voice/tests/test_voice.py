"""Pruebas del motor de voz sin micrófono, sin modelos y sin OpenJarvis.

    ~/.openjarvis/.venv/bin/python -m unittest discover -s voice/tests -t voice
"""

import threading
import time
import unittest

import numpy as np

from kyro_voice.audio import FRAME, RATE, Endpointer, Utterance
from kyro_voice.brain import clean, looks_like_translation, split_sentences
from kyro_voice.engine import GREETING, Engine
from kyro_voice.events import Bus
from kyro_voice.wake import control_command, find_wake, interrupts, is_agenda_request, memory_command


class WakeTest(unittest.TestCase):
    def test_formas_de_kyro(self):
        self.assertEqual(find_wake("Oye, Kiro, ¿qué tengo mañana?").rest, "¿qué tengo mañana?")
        self.assertEqual(find_wake("Hey Kyro").rest, "")
        self.assertTrue(find_wake("Hey Kyro").found)
        self.assertEqual(find_wake("Hoy e Kiro, recuerda me pagar la luz").rest, "recuerda me pagar la luz")
        self.assertEqual(find_wake("Oye, Ciro, mueve el dentista").rest, "mueve el dentista")
        self.assertTrue(find_wake("Kairo, apunta pan").found)

    def test_en_espera_hace_falta_el_oye(self):
        self.assertFalse(find_wake("Kiro viene a cenar el sábado", strict=True).found)
        self.assertFalse(find_wake("Ciro viene a cenar el sábado").found)
        self.assertFalse(find_wake("el vuelo sale de El Cairo").found)
        self.assertTrue(find_wake("bueno, oye Kyro, ¿qué hora es?", strict=True).found)

    def test_junta_lo_que_whisper_separa(self):
        from kyro_voice.wake import rejoin
        self.assertEqual(rejoin("recuerda me llamar al dentista"), "recuerdame llamar al dentista")
        self.assertEqual(rejoin("Avisa me 10 minutos antes"), "Avisame 10 minutos antes")
        self.assertEqual(rejoin("mueve lo al lunes"), "muevelo al lunes")
        self.assertEqual(rejoin("lo que me dijo"), "lo que me dijo")  # nada que juntar

    def test_ordenes_de_control(self):
        self.assertEqual(control_command("¡Para!"), {"type": "stop"})
        self.assertEqual(control_command("duérmete"), {"type": "sleep"})
        self.assertEqual(control_command("respóndeme en español"), {"type": "lang", "lang": "es"})
        self.assertEqual(control_command("answer in English"), {"type": "lang", "lang": "en"})
        self.assertIsNone(control_command("para el viernes apunta el informe"))
        self.assertTrue(is_agenda_request("recuérdame pagar la luz antes del viernes"))
        self.assertTrue(is_agenda_request("¿Qué tengo mañana?"))
        self.assertTrue(is_agenda_request("¿tengo algún correo importante?"))
        self.assertTrue(is_agenda_request("mueve la reunión al lunes"))
        self.assertFalse(is_agenda_request("estoy cansado, cuéntame algo"))
        self.assertFalse(is_agenda_request("¿qué opinas de tomarme un café?"))
        self.assertTrue(interrupts("para, para"))
        self.assertTrue(interrupts("oye kyro"))
        self.assertFalse(interrupts("tomorrow at ten"))


class EndpointerTest(unittest.TestCase):
    def blocks(self, seconds, amplitude, rng):
        n = int(seconds * RATE / FRAME)
        if amplitude == 0:
            return [rng.normal(0, 0.001, FRAME).astype(np.float32) for _ in range(n)]
        t = np.arange(FRAME) / RATE
        return [(amplitude * np.sin(2 * np.pi * 220 * t) + rng.normal(0, 0.001, FRAME)).astype(np.float32) for _ in range(n)]

    def run_signal(self, parts, **kw):
        rng = np.random.default_rng(1)
        ep = Endpointer(**kw)
        found = []
        for seconds, amp in parts:
            for b in self.blocks(seconds, amp, rng):
                u = ep.feed(b)
                if u is not None:
                    found.append(u)
        return found, ep

    def test_corta_una_frase_con_audio_previo(self):
        found, _ = self.run_signal([(1.0, 0), (1.5, 0.2), (1.0, 0)])
        self.assertEqual(len(found), 1)
        seconds = len(found[0].audio) / RATE
        self.assertGreater(seconds, 1.5)  # incluye el audio previo y el silencio del final
        self.assertLess(seconds, 2.8)

    def test_ignora_golpes_cortos_y_corta_las_largas(self):
        found, _ = self.run_signal([(1.0, 0), (0.12, 0.3), (1.0, 0)])
        self.assertEqual(found, [])
        found, _ = self.run_signal([(0.5, 0), (5.0, 0.2), (1.0, 0)], max_seconds=2.0)
        self.assertGreaterEqual(len(found), 2)

    def test_mientras_habla_hace_falta_mas_voz(self):
        rng = np.random.default_rng(2)
        ep = Endpointer()
        for b in self.blocks(1.0, 0, rng):
            ep.feed(b)
        ep.boost = 1000  # eco flojo: no cuenta
        out = [ep.feed(b) for b in self.blocks(1.0, 0.01, rng) + self.blocks(1.0, 0, rng)]
        self.assertTrue(all(u is None for u in out))


class SentenceTest(unittest.TestCase):
    def test_traduccion_que_no_es_traduccion(self):
        self.assertTrue(looks_like_translation("cuéntame algo de los pulpos", "Tell me something about octopuses."))
        self.assertFalse(looks_like_translation("hola", "Hey! I was just thinking about that weird thing you said about bills and life."))
        self.assertFalse(looks_like_translation("hola", "Here is the translation: hello"))
        self.assertFalse(looks_like_translation("hola", ""))

    def test_frases_completas_y_cortas_juntas(self):
        self.assertEqual(split_sentences("Sure. I can help you with that. And"), (["Sure. I can help you with that."], "And"))
        self.assertEqual(split_sentences("No full stop yet"), ([], "No full stop yet"))
        self.assertEqual(clean("<think>x</think> **Hello** there"), "Hello there")


# ---------- Motor con piezas falsas ----------

class FakeSTT:
    """El «audio» es un número: el texto se busca en un diccionario."""

    def __init__(self, quick, full=None):
        self.quick_map, self.full_map = quick, full or quick
        self.calls = []

    def has_speech(self, audio):
        return True

    def transcribe(self, audio, quick=False, language="es"):
        key = int(audio[0])
        self.calls.append((key, quick))
        return (self.quick_map if quick else self.full_map).get(key, "")


class FakeBrain:
    def __init__(self, answer="Sure thing. Tomorrow you have the dentist at ten."):
        self.answer, self.asked, self.forgot = answer, [], 0

    def reply_stream(self, text, lang="en", cancelled=lambda: False):
        self.asked.append((text, lang))
        for word in self.answer.split(" "):
            yield word + " "

    def translate(self, text):
        return f"EN:{text}"

    def forget(self):
        self.forgot += 1


class FakeSpeaker:
    def __init__(self):
        self.said, self.stopped, self.muted, self.last_end, self._busy = [], 0, False, 0.0, False
        self.on_change = lambda s: None

    @property
    def speaking(self):
        return self._busy

    def busy(self):
        return self._busy

    def say(self, text):
        if not self.muted:
            self.said.append(text)

    def stop(self):
        self.stopped += 1
        self._busy = False


def utt(key, started=None):
    return Utterance(np.full(160, key, dtype=np.float32), started if started is not None else time.monotonic() + 10, 0)


class EngineTest(unittest.TestCase):
    def make(self, quick, full=None, **kw):
        self.clock = [100.0]
        stt, brain, speaker, bus = FakeSTT(quick, full), FakeBrain(), FakeSpeaker(), Bus()
        engine = Engine(stt, brain, speaker, bus, clock=lambda: self.clock[0], **kw)
        engine.ready()
        self.assertEqual(engine.phase, "standby")  # arranca esperando «Hey KYRO»
        engine.attend()
        return engine, stt, brain, speaker, bus

    def wait(self, engine):
        for _ in range(200):
            if not engine.responding and not engine._working and engine._inbox.empty():
                return
            time.sleep(0.01)

    def test_espera_ignora_lo_que_no_es_para_kyro(self):
        engine, stt, brain, speaker, bus = self.make({1: "Kiro viene a cenar el sábado", 2: "qué calor hace"})
        engine.set_phase("standby")
        engine.process(utt(1))
        engine.process(utt(2))
        self.assertEqual(brain.asked, [])
        self.assertEqual(engine.phase, "standby")
        self.assertNotIn("Kiro viene", str(bus.state))

    def test_hey_kyro_solo_saluda_y_escucha(self):
        engine, _, brain, speaker, _ = self.make({1: "Oye, Kiro."})
        engine.set_phase("standby")
        engine.process(utt(1))
        self.assertEqual(speaker.said, [GREETING["en"]])
        self.assertEqual(engine.phase, "attentive")
        self.assertEqual(brain.asked, [])

    def test_hey_kyro_con_orden_responde_en_ingles(self):
        engine, stt, brain, speaker, bus = self.make({1: "Hoy quiero, cuéntame algo"}, {1: "Oye Kiro, cuéntame algo curioso"})
        engine.set_phase("standby")
        engine.process(utt(1))  # el rápido falla; parece una llamada y el preciso la entiende
        self.wait(engine)
        self.assertEqual(brain.asked, [("cuéntame algo curioso", "en")])
        self.assertEqual(speaker.said, ["Sure thing. Tomorrow you have the dentist at ten."])  # «Sure thing.» es corta: va con la siguiente
        self.assertEqual(bus.state["heard_en"], "EN:cuéntame algo curioso")

    def test_agenda_aun_no_conectada_respuesta_honesta(self):
        engine, _, brain, speaker, _ = self.make({1: "recuérdame pagar la luz antes del viernes"})
        engine.process(utt(1))
        self.assertEqual(brain.asked, [])  # el modelo no llega a decir que lo ha apuntado
        self.assertIn("can't see or change your agenda", speaker.said[-1])

    def test_atento_no_hace_falta_la_palabra_y_luego_vuelve_a_esperar(self):
        engine, _, brain, _, _ = self.make({1: "y pasado mañana"})
        engine.process(utt(1))
        self.wait(engine)
        self.assertEqual(brain.asked[0][0], "y pasado mañana")
        self.assertEqual(engine.phase, "attentive")
        self.clock[0] += 31
        engine.tick()
        self.assertEqual(engine.phase, "standby")

    def test_mientras_habla_solo_corta_para(self):
        engine, _, brain, speaker, _ = self.make({1: "tomorrow you have", 2: "para"})
        speaker._busy = True
        engine.process(utt(1))  # su propio eco
        self.assertEqual((speaker.stopped, brain.asked), (0, []))
        engine.process(utt(2))
        self.assertEqual(speaker.stopped, 1)
        self.assertEqual(engine.phase, "attentive")

    def test_eco_justo_despues_de_hablar(self):
        engine, _, brain, speaker, _ = self.make({1: "dentist at ten"})
        speaker.last_end = time.monotonic()
        engine.process(utt(1, started=time.monotonic() - 0.2))
        self.assertEqual(brain.asked, [])

    def test_ordenes_de_conversacion(self):
        engine, _, brain, speaker, _ = self.make({1: "respóndeme en español", 2: "duérmete"})
        engine.process(utt(1))
        self.assertEqual(engine.reply_lang, "es")
        self.assertEqual(brain.forgot, 1)
        engine.process(utt(2))
        self.assertEqual(engine.phase, "standby")
        self.assertIn("Oye KYRO", speaker.said[-1])

    def test_conversacion_larga_de_fondo_atento(self):
        engine, _, brain, speaker, _ = self.make({1: "y entonces le dije que el sábado no podía porque tenía cosas"})
        long = Utterance(np.full(16000 * 10, 1, dtype=np.float32), time.monotonic() + 10, 0)
        engine.process(long)
        self.assertEqual((brain.asked, speaker.said), ([], []))

    def test_control_desde_la_interfaz(self):
        engine, _, _, speaker, _ = self.make({})
        self.assertTrue(engine.control("pause"))
        self.assertEqual(engine.phase, "paused")
        engine.process(utt(1))
        self.assertEqual(engine.phase, "paused")
        self.assertTrue(engine.control("resume"))
        self.assertEqual(engine.phase, "standby")  # reanudar no escucha todo: espera «Hey KYRO»
        self.assertTrue(engine.control("listen"))
        self.assertEqual(engine.phase, "attentive")
        self.assertTrue(engine.control("mute"))
        self.assertTrue(speaker.muted)
        self.assertFalse(engine.control("rm -rf"))


class MemoryTest(unittest.TestCase):
    def setUp(self):
        import tempfile
        from pathlib import Path
        self.dir = tempfile.TemporaryDirectory()
        self.path = Path(self.dir.name) / "personas" / "kyro" / "MEMORY.md"

    def tearDown(self):
        self.dir.cleanup()

    def test_recuerda_que_no_es_recuerdame(self):
        self.assertEqual(memory_command("Recuerda que trabajo en el sector inmobiliario."),
                         {"type": "remember", "text": "trabajo en el sector inmobiliario"})
        self.assertEqual(memory_command("acuérdate de que mi hermana se llama Lucía")["text"], "mi hermana se llama Lucía")
        self.assertEqual(memory_command("memoriza: prefiero el café solo")["text"], "prefiero el café solo")
        self.assertIsNone(memory_command("recuérdame comprar pan mañana"))  # eso es un aviso (agenda)
        self.assertEqual(memory_command("olvida que prefiero el café solo"), {"type": "forget", "text": "prefiero el café solo"})
        self.assertEqual(memory_command("Olvídalo de mi perro.")["text"], "mi perro")  # así lo escribe Whisper
        self.assertEqual(memory_command("olvídate de lo de mi perro")["text"], "mi perro")
        self.assertEqual(memory_command("¿Qué sabes de mí?"), {"type": "recall"})

    def test_guardar_repasar_olvidar_y_conservar_lo_escrito_a_mano(self):
        from datetime import date
        from kyro_voice.memory import Memory
        self.path.parent.mkdir(parents=True)
        self.path.write_text("# Memory\n\nNota escrita a mano.\n")
        memory = Memory(self.path)
        self.assertTrue(memory.add("trabajo en el sector inmobiliario", today=date(2026, 12, 1)))
        self.assertFalse(memory.add("Trabajo en el sector inmobiliario."))  # repetida
        self.assertTrue(memory.add("prefiero el café solo"))
        self.assertEqual([t for _, t in memory.items()], ["trabajo en el sector inmobiliario", "prefiero el café solo"])
        self.assertEqual(memory.forget("el café"), ["prefiero el café solo"])
        self.assertEqual(memory.forget("los perros"), [])
        text = self.path.read_text()
        self.assertIn("Nota escrita a mano.", text)
        self.assertIn("- 2026-12-01: trabajo en el sector inmobiliario", text)
        self.assertIn("Things the user asked KYRO to remember", text)

    def test_el_motor_usa_la_memoria_sin_preguntar_al_modelo(self):
        from kyro_voice.memory import Memory
        memory = Memory(self.path)
        stt, brain, speaker, bus = FakeSTT({1: "recuerda que mi perro se llama Toby", 2: "¿qué sabes de mí?", 3: "olvida lo de mi perro"}), FakeBrain(), FakeSpeaker(), Bus()
        engine = Engine(stt, brain, speaker, bus, memory=memory)
        engine.attend()
        engine.process(utt(1))
        engine.process(utt(2))
        engine.process(utt(3))
        self.assertEqual(brain.asked, [])
        self.assertEqual(speaker.said, ["Got it, I'll remember that.", "You asked me to remember: «mi perro se llama Toby».", "Done, I've forgotten that."])
        self.assertEqual(memory.items(), [])

    def test_el_idioma_elegido_se_guarda(self):
        saved = []
        engine = Engine(FakeSTT({1: "respóndeme en español"}), FakeBrain(), FakeSpeaker(), Bus(), on_settings=saved.append)
        engine.attend()
        engine.process(utt(1))
        self.assertEqual(saved, [{"reply_language": "es", "translate": True}])


class ResearchTest(unittest.TestCase):
    def test_que_cuenta_como_buscar(self):
        from kyro_voice.wake import research_command
        self.assertEqual(research_command("busca cuánto mide la torre Eiffel"), "cuánto mide la torre Eiffel")
        self.assertEqual(research_command("Búscame en internet información sobre los pulpos."), "los pulpos")
        self.assertEqual(research_command("investiga sobre el precio de la vivienda en Madrid"), "el precio de la vivienda en Madrid")
        self.assertEqual(research_command("mira en internet qué tiempo hace en Sevilla"), "qué tiempo hace en Sevilla")
        self.assertEqual(research_command("¿qué dice internet de OpenJarvis?"), "OpenJarvis")
        self.assertIsNone(research_command("mira a ver si llueve"))  # «mira» suelto no es buscar
        self.assertIsNone(research_command("recuérdame buscar las llaves"))
        self.assertIsNone(research_command("busca"))

    def test_fuentes_del_formato_de_openjarvis(self):
        from kyro_voice.research import sources
        text = "### Torre Eiffel - Wikipedia\nSource: https://es.wikipedia.org/wiki/Torre_Eiffel\nSummary: 300 m\n\n### Otra\nSource: javascript:alert(1)\n"
        self.assertEqual(sources(text), [{"title": "Torre Eiffel - Wikipedia", "url": "https://es.wikipedia.org/wiki/Torre_Eiffel", "site": "es.wikipedia.org"}])

    def test_busca_avisa_resume_y_ensena_fuentes(self):
        found = [{"title": "Torre Eiffel", "url": "https://es.wikipedia.org/wiki/Torre_Eiffel", "site": "es.wikipedia.org"}]
        searched = []

        def search(query):
            searched.append(query)
            return "### Torre Eiffel\nSource: https://es.wikipedia.org/wiki/Torre_Eiffel\nSummary: 300 metros", found

        brain = FakeBrain("According to Wikipedia, the Eiffel Tower is 300 meters tall.")

        def research_stream(question, results, lang, cancelled=None):
            yield from (word + " " for word in brain.answer.split(" "))

        brain.research_stream = research_stream
        speaker, bus = FakeSpeaker(), Bus()
        engine = Engine(FakeSTT({1: "busca cuánto mide la torre Eiffel"}), brain, speaker, bus, search=search)
        engine.attend()
        engine.process(utt(1))
        for _ in range(200):
            if not engine.responding:
                break
            time.sleep(0.01)
        self.assertEqual(searched, ["cuánto mide la torre Eiffel"])
        self.assertEqual(speaker.said, ["Let me look that up.", "According to Wikipedia, the Eiffel Tower is 300 meters tall."])
        self.assertEqual(bus.state["sources"], found)

    def test_sin_resultados_lo_dice(self):
        speaker = FakeSpeaker()
        engine = Engine(FakeSTT({1: "busca algo inexistente xyz"}), FakeBrain(), speaker, Bus(), search=lambda q: ("", []))
        engine.attend()
        engine.process(utt(1))
        for _ in range(200):
            if not engine.responding:
                break
            time.sleep(0.01)
        self.assertEqual(speaker.said[-1], "I couldn't find anything useful about that online.")


class GoogleTest(unittest.TestCase):
    NOW = __import__("datetime").datetime(2026, 12, 1, 9, 0)  # martes

    def test_que_se_pregunta(self):
        from datetime import date
        from kyro_voice.google import read_question
        q = lambda text: read_question(text, self.NOW)  # noqa: E731
        self.assertEqual(q("¿Qué tengo mañana?"), {"type": "events", "start": date(2026, 12, 2), "days": 1, "label": "tomorrow", "account": None})
        self.assertEqual(q("¿qué tengo hoy?")["start"], date(2026, 12, 1))
        self.assertEqual(q("¿qué tengo el viernes?")["start"], date(2026, 12, 4))
        self.assertEqual(q("¿qué tengo el martes?")["start"], date(2026, 12, 8))  # el próximo, no hoy
        self.assertEqual(q("¿qué hay esta semana?")["days"], 7)
        self.assertEqual(q("¿qué es lo siguiente?"), {"type": "next", "account": None})
        self.assertEqual(q("¿tengo correos importantes?"), {"type": "mail", "account": None})
        self.assertEqual(q("¿tengo correos del trabajo?"), {"type": "mail", "account": "trabajo"})
        self.assertEqual(q("¿qué tengo mañana en el personal?")["account"], "personal")
        self.assertEqual(q("busca en mi Drive el contrato de Pérez"), {"type": "drive", "query": "contrato Pérez", "account": None})
        self.assertEqual(q("búscame el presupuesto en drive"), {"type": "drive", "query": "presupuesto", "account": None})
        self.assertIsNone(q("cuéntame algo"))

    def test_respuestas_fijas(self):
        from datetime import date, datetime
        from kyro_voice.google import drive_text, events_text, mail_text
        today = date(2026, 12, 1)
        events = [{"title": "Dentista", "start": datetime(2026, 12, 2, 10, 0), "all_day": False},
                  {"title": "Cumple de Ana", "start": date(2026, 12, 2), "all_day": True}]
        self.assertEqual(events_text(events, date(2026, 12, 2), 1, today),
                         "Tomorrow you have 2 things in your Google Calendar: at 10 AM, Dentista; and Cumple de Ana.")
        self.assertEqual(events_text([], today, 1, today, "es"), "No tienes nada en tu Google Calendar hoy.")
        self.assertEqual(mail_text([{"from": "Ana", "subject": "Contrato"}]), "You have one important unread email: from Ana, «Contrato».")
        self.assertEqual(drive_text([], "contrato"), "I couldn't find anything called “contrato” in your Drive.")

    def test_dos_cuentas_se_marcan(self):
        from kyro_voice.google import mail_text
        mails = [{"from": "Ana", "subject": "Contrato", "account": "trabajo"}, {"from": "Mamá", "subject": "Cena", "account": "personal"}]
        self.assertEqual(mail_text(mails), "You have 2 important unread emails: from Ana, «Contrato» (work); and from Mamá, «Cena» (personal).")
        self.assertEqual(mail_text(mails[:1], "es"), "Tienes un correo importante sin leer: de Ana, «Contrato».")  # una sola cuenta: sin etiqueta

    def test_sin_app_lee_google_y_con_app_va_a_la_app(self):
        class FakeGoogle:
            def __init__(self):
                self.calls = []

            def connected(self):
                return True

            def events(self, start, days=1, account=None):
                self.calls.append(("events", start, days))
                return []

            def drive_search(self, query, limit=3, account=None):
                self.calls.append(("drive", query))
                return [{"name": "Contrato Pérez.pdf", "modified": ""}]

        google = FakeGoogle()
        offline = FakeBridge([], online=False)
        speaker = FakeSpeaker()
        engine = Engine(FakeSTT({1: "¿qué tengo mañana?", 2: "busca en mi drive el contrato", 3: "recuérdame llamar a Ana"}),
                        FakeBrain(), speaker, Bus(), bridge=offline, google=google, search=lambda q: ("", []))
        engine.attend()
        for key in (1, 2, 3):
            engine.process(utt(key))
            for _ in range(200):
                if not engine.responding:
                    break
                time.sleep(0.01)
        self.assertEqual([c[0] for c in google.calls], ["events", "drive"])
        self.assertTrue(speaker.said[0].startswith("Nothing in your Google Calendar tomorrow"))
        self.assertEqual(speaker.said[1], "I found one file in your Drive: «Contrato Pérez.pdf».")
        self.assertIn("open KYRO in Chrome", speaker.said[2])  # cambiar algo sigue necesitando la app
        online = FakeBridge([{"text": "Tomorrow you have nothing pending.", "ask": None}])
        engine.bridge = online
        engine.process(utt(1))
        for _ in range(200):
            if not engine.responding:
                break
            time.sleep(0.01)
        self.assertEqual([t for t, _ in online.asked], ["¿qué tengo mañana?"])  # con la app abierta, manda la app


class FakeBridge:
    """Hace de página de KYRO: contesta con lo que le digamos."""

    def __init__(self, answers, online=True):
        self.answers, self.online, self.asked = list(answers), online, []

    def available(self):
        return self.online

    def ask(self, text, lang):
        self.asked.append((text, lang))
        return self.answers.pop(0) if self.answers else None


class BridgeTest(unittest.TestCase):
    def make(self, quick, bridge):
        engine = Engine(FakeSTT(quick), FakeBrain(), FakeSpeaker(), Bus(), bridge=bridge)
        engine.attend()
        return engine

    def wait(self, engine):
        for _ in range(200):
            if not engine.responding:
                return
            time.sleep(0.01)

    def test_la_agenda_va_a_la_app_y_se_dice_su_respuesta(self):
        bridge = FakeBridge([{"text": "Tomorrow you have one thing: at 10 AM, Dentista.", "ask": None}])
        engine = self.make({1: "¿qué tengo mañana?"}, bridge)
        engine.process(utt(1))
        self.wait(engine)
        self.assertEqual(bridge.asked, [("¿qué tengo mañana?", "en")])
        self.assertEqual(engine.speaker.said, ["Tomorrow you have one thing: at 10 AM, Dentista."])
        self.assertEqual(engine.brain.asked, [])  # el modelo no interviene

    def test_si_la_app_pregunta_la_siguiente_frase_es_para_ella(self):
        bridge = FakeBridge([{"text": "Should I delete “Comprar pan”?", "ask": "confirm"}, {"text": "Deleted: Comprar pan.", "ask": None}])
        engine = self.make({1: "borra comprar pan", 2: "sí"}, bridge)
        engine.process(utt(1))
        self.wait(engine)
        engine.process(utt(2))  # «sí» no es una orden de agenda, pero contesta a la app
        self.wait(engine)
        self.assertEqual([t for t, _ in bridge.asked], ["borra comprar pan", "sí"])
        self.assertEqual(engine.speaker.said[-1], "Deleted: Comprar pan.")
        self.assertEqual(engine.app_question_until, 0.0)

    def test_sin_la_app_abierta_lo_dice(self):
        bridge = FakeBridge([], online=False)
        engine = self.make({1: "recuérdame llamar a mamá mañana"}, bridge)
        engine.process(utt(1))
        self.assertEqual(bridge.asked, [])
        self.assertIn("open KYRO in Chrome", engine.speaker.said[-1])

    def test_si_la_app_no_contesta(self):
        engine = self.make({1: "¿qué tengo hoy?"}, FakeBridge([]))
        engine.process(utt(1))
        self.wait(engine)
        self.assertIn("didn't answer", engine.speaker.said[-1])

    def test_puente_real_solo_actua_una_pestana(self):
        from kyro_voice.bridge import Bridge
        bus = Bus()
        bus.clients = 1
        bridge = Bridge(bus, timeout=2)
        result = {}
        worker = threading.Thread(target=lambda: result.update(r=bridge.ask("qué tengo hoy", "en")))
        worker.start()
        for _ in range(100):
            if bus.state.get("command"):
                break
            time.sleep(0.01)
        cid = bus.state["command"]["id"]
        self.assertTrue(bridge.claim(cid))
        self.assertFalse(bridge.claim(cid))  # la segunda pestaña no la ejecuta
        self.assertFalse(bridge.reply("otra", {"text": "x"}))
        self.assertTrue(bridge.reply(cid, {"text": "Today you have nothing pending.", "ask": "rm -rf"}))
        worker.join()
        self.assertEqual(result["r"], {"text": "Today you have nothing pending.", "ask": None})
        self.assertIsNone(bus.state["command"])


if __name__ == "__main__":
    unittest.main()


class ProactiveTest(unittest.TestCase):
    def test_horas_de_silencio_y_resumen(self):
        from datetime import datetime, time
        from kyro_voice.proactive import briefing_due, in_quiet
        quiet = (time(22, 0), time(8, 0))
        self.assertTrue(in_quiet(datetime(2026, 12, 2, 23, 30), *quiet))
        self.assertTrue(in_quiet(datetime(2026, 12, 2, 7, 59), *quiet))
        self.assertFalse(in_quiet(datetime(2026, 12, 2, 8, 30), *quiet))
        at = time(8, 30)
        self.assertFalse(briefing_due(datetime(2026, 12, 2, 8, 29), at, None))
        self.assertTrue(briefing_due(datetime(2026, 12, 2, 8, 30), at, None))
        self.assertTrue(briefing_due(datetime(2026, 12, 2, 10, 15), at, "2026-12-01"))  # el Mac dormía: al volver
        self.assertFalse(briefing_due(datetime(2026, 12, 2, 10, 15), at, "2026-12-02"))  # ya se dio hoy
        self.assertFalse(briefing_due(datetime(2026, 12, 2, 12, 5), at, None))  # pasado el mediodía, no

    def test_avisos_una_vez_y_solo_con_hora(self):
        from datetime import date, datetime, timedelta, timezone
        from kyro_voice.proactive import due_reminders
        now = datetime(2026, 12, 2, 9, 52, tzinfo=timezone.utc)
        events = [{"id": "a", "title": "Dentista", "start": now + timedelta(minutes=8), "all_day": False, "account": "personal"},
                  {"id": "b", "title": "Reunión", "start": now + timedelta(minutes=40), "all_day": False, "account": "trabajo"},
                  {"id": "c", "title": "Cumple", "start": date(2026, 12, 2), "all_day": True}]
        sent = set()
        first = due_reminders(events, now, 10, sent)
        self.assertEqual([e["title"] for e in first], ["Dentista"])
        self.assertEqual(first[0]["minutes"], 8)
        sent.add(first[0]["key"])
        self.assertEqual(due_reminders(events, now, 10, sent), [])

    def test_resumen_y_orden_hablada(self):
        from datetime import datetime
        from kyro_voice.proactive import Proactive, mail_summary
        from kyro_voice.wake import briefing_request
        self.assertTrue(briefing_request("Buenos días"))
        self.assertTrue(briefing_request("dame el resumen del día"))
        self.assertFalse(briefing_request("buenos días, recuérdame llamar a Ana"))
        self.assertEqual(mail_summary([{"account": "trabajo"}, {"account": "trabajo"}, {"account": "personal"}]),
                         "You have 3 important unread emails (2 work, 1 personal).")

        class G:
            def connected(self):
                return True

            def events(self, start, days=1, account=None):
                return []

            def important_mail(self, limit=3, account=None):
                return []

        p = Proactive(G(), clock=lambda: datetime(2026, 12, 2, 8, 30))
        self.assertEqual(p.briefing_text("en", "Good morning. Here's your day.", "Today you have one thing: Comprar pan."),
                         "Good morning. Here's your day. Nothing in your Google Calendar today. No important unread emails. Today you have one thing: Comprar pan.")


class RemoteTest(unittest.TestCase):
    """KYRO en el iPhone: qué contesta el Mac y qué se queda en la app; la clave es obligatoria."""

    def test_route(self):
        from datetime import datetime
        from kyro_voice.remote import route

        now = datetime(2026, 12, 2, 10, 0)
        kind = lambda t: route(t, now)["kind"]  # noqa: E731
        self.assertEqual(kind("recuérdame comprar pan mañana"), "local")
        self.assertEqual(kind("qué tengo hoy"), "local")
        self.assertEqual(kind("respóndeme en español"), "local")
        self.assertEqual(kind("recuerda que mi perro se llama Toby"), "memory")
        self.assertEqual(kind("buenos días"), "briefing")
        self.assertEqual(kind("busca el tiempo en Madrid"), "weather")
        self.assertEqual(kind("busca la historia de Roma"), "research")
        self.assertEqual(kind("¿tengo correos importantes?"), "google")
        self.assertEqual(kind("cuéntame un chiste"), "chat")

    def test_token_required(self):
        import json
        import tempfile
        import urllib.error
        import urllib.request
        from pathlib import Path
        from kyro_voice.remote import Remote, load_token, serve_remote

        class E:
            bus = Bus()
            memory = None
            proactive = None
            google = None
            search = None

            class brain:  # noqa: N801
                @staticmethod
                def reply_stream(text, lang):
                    yield "Hola desde el Mac."

        with tempfile.TemporaryDirectory() as d:
            token_file = Path(d) / "token"
            token = load_token(token_file, create=True)
            self.assertEqual(oct(token_file.stat().st_mode & 0o777), "0o600")
            server = serve_remote(Remote(E()), 0, ["https://nicocampino.github.io"], token_file)
            url = f"http://127.0.0.1:{server.server_address[1]}"

            def ask(text, key):
                req = urllib.request.Request(f"{url}/ask", data=json.dumps({"text": text, "lang": "es"}).encode(),
                                             headers={"Authorization": f"Bearer {key}", "Content-Type": "application/json"})
                with urllib.request.urlopen(req, timeout=5) as res:
                    return json.loads(res.read())

            with self.assertRaises(urllib.error.HTTPError) as bad:
                ask("hola", "mala")
            self.assertEqual(bad.exception.code, 401)
            self.assertEqual(ask("cuéntame algo", token), {"text": "Hola desde el Mac."})
            self.assertEqual(ask("apunta comprar pan", token), {"local": True})
            server.shutdown()


class SynthTest(unittest.TestCase):
    def test_audio_for_iphone(self):
        from kyro_voice.remote import synth

        sound = synth("Hola, soy KYRO.", "Mónica")
        self.assertTrue(sound.startswith("data:audio/wav;base64,"))
        self.assertGreater(len(sound), 1000)


class KnowledgeTest(unittest.TestCase):
    def test_que_cuenta_como_tiempo_hora_o_duda(self):
        from datetime import datetime
        from kyro_voice.knowledge import clock_answer, knowledge_question, weather_request
        self.assertEqual(weather_request("¿Qué temperatura hace?"), {"place": None, "day": "today"})
        self.assertEqual(weather_request("qué tiempo hace en Madrid"), {"place": "Madrid", "day": "today"})
        self.assertEqual(weather_request("¿va a llover mañana?")["day"], "tomorrow")
        self.assertIsNone(weather_request("qué tengo hoy"))
        self.assertTrue(knowledge_question("¿Quién escribió Cien años de soledad?"))
        self.assertTrue(knowledge_question("dime cuánto mide la torre Eiffel"))
        self.assertIsNone(knowledge_question("cómo estás"))
        self.assertIsNone(knowledge_question("qué me recomiendas"))
        now = datetime(2026, 12, 4, 15, 30)
        self.assertEqual(clock_answer("¿Qué hora es?", now, "es"), "Son las 15:30.")
        self.assertEqual(clock_answer("qué día es hoy", now, "es"), "Hoy es viernes, 4 de diciembre de 2026.")
        self.assertIsNone(clock_answer("qué hora es la reunión", now, "es"))

    def test_respuesta_del_tiempo(self):
        from kyro_voice.knowledge import weather_text
        data = {"current": {"temperature_2m": 15.6, "apparent_temperature": 12.9, "weather_code": 2},
                "daily": {"temperature_2m_max": [17.2, 14], "temperature_2m_min": [9.8, 8], "precipitation_probability_max": [20, 60], "weather_code": [2, 61]}}
        self.assertEqual(weather_text(data, "Barcelona", "today", "es"),
                         "Ahora en Barcelona hace 16 grados, parcialmente nublado, con sensación de 13. Hoy, máxima de 17 y mínima de 10, y un 20 % de probabilidad de lluvia.")
        self.assertIn("60 %", weather_text(data, "Barcelona", "tomorrow", "es"))

    def test_rutas_del_iphone(self):
        from datetime import datetime
        from kyro_voice.remote import route
        now = datetime(2026, 12, 4, 10)
        self.assertEqual(route("qué temperatura hace", now)["kind"], "weather")
        self.assertEqual(route("qué hora es", now)["kind"], "clock")
        r = route("¿Quién pintó la Gioconda?", now)
        self.assertEqual((r["kind"], r.get("auto")), ("research", True))
        self.assertEqual(route("qué tengo hoy", now)["kind"], "local")
        self.assertEqual(route("cómo estás", now)["kind"], "chat")


class TelegramTest(unittest.TestCase):
    def make(self):
        import tempfile, time
        from pathlib import Path
        from kyro_voice.telegram import TelegramBot, code_hash, save_state
        self.dir = tempfile.TemporaryDirectory()
        state = Path(self.dir.name) / "tg.json"
        save_state({"pair_hash": code_hash("codigo-secreto-123"), "pair_until": time.time() + 600}, state)

        class FakeMemory:
            def __init__(self): self.items = []
            def add(self, t): self.items.append(t); return True

        class FakeRemote:
            def __init__(self):
                self.engine = type("E", (), {"memory": FakeMemory()})()
                self.asked = []
            def answer(self, text, lang="en", audio=False):
                self.asked.append(text)
                return {"local": True} if "tengo hoy" in text else {"text": "16 grados", "sources": [{"site": "x.com", "url": "https://x.com"}]}

        remote = FakeRemote()
        bot = TelegramBot(remote, "123456:" + "a" * 35, state_file=state)
        bot.sent = []
        bot.send = lambda chat, text: bot.sent.append((chat, text))
        bot._api = lambda *a, **k: {}
        return bot, remote

    def tearDown(self):
        self.dir.cleanup()

    def msg(self, user, text, kind="private"):
        return {"message": {"chat": {"id": user, "type": kind}, "from": {"id": user}, "text": text}}

    def test_solo_contesta_a_quien_se_enlaza(self):
        bot, remote = self.make()
        bot.handle(self.msg(7, "hola"))
        bot.handle(self.msg(7, "/start codigo-equivocado"))
        self.assertEqual(bot.sent, [])
        bot.handle(self.msg(8, "/start codigo-secreto-123"))
        self.assertEqual(bot.state["user_id"], 8)
        bot.handle(self.msg(9, "/start codigo-secreto-123"))  # de un solo uso
        self.assertEqual(bot.state["user_id"], 8)
        bot.handle(self.msg(8, "hola", kind="group"))
        self.assertEqual(len(bot.sent), 1)

    def test_notas_preguntas_y_agenda(self):
        bot, remote = self.make()
        bot.state["user_id"] = 8
        bot.handle(self.msg(8, "/nota el portal es el 4B"))
        self.assertEqual(remote.engine.memory.items, ["el portal es el 4B"])
        bot.handle(self.msg(8, "nota: comprar pilas"))
        self.assertEqual(remote.engine.memory.items[-1], "comprar pilas")
        bot.handle(self.msg(8, "¿Qué temperatura hace?"))
        self.assertIn("16 grados", bot.sent[-1][1])
        self.assertIn("x.com", bot.sent[-1][1])
        bot.handle(self.msg(8, "qué tengo hoy"))
        self.assertIn("app de KYRO", bot.sent[-1][1])
        bot.handle(self.msg(8, "respóndeme en inglés"))
        self.assertEqual(bot.state["lang"], "en")
