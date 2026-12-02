"""Palabra de activación («Hey KYRO» / «Oye KYRO») y órdenes de control de la conversación.

Versión en Python de js/lib/wake.js (la de la app web), con las formas en que Whisper
escribe «KYRO» («Kiro», «Kairo», «Quiro»…). Lógica pura: se prueba sin micrófono.
"""

from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass


def plain(text: str) -> str:
    """Minúsculas y sin tildes, conservando la longitud (los índices valen para el texto original)."""
    return "".join(unicodedata.normalize("NFD", c)[0] for c in str(text or "")).lower()


# Las formas dudosas («Ciro», «Cairo») solo valen detrás de «oye/hey».
NAME = r"(?:kyro|kiro|kairo|quiro|kyros|kiros|kairos|kyrou|kirou)"
LOOSE = r"(?:ciro|cairo|giro|guiro|tiro|chiro)"
CALL = r"(?:oye|hey|hei|ey|ei|eh|ok|okey|okay|hola|hello|hi|hoy e|oy|que hay|hay|ay)"
WAKE_RE = re.compile(rf"(?:^|[\s,.¿¡])(?:{CALL}[\s,]+(?:{NAME}|{LOOSE})|{NAME})\b[\s,.:;!?]*")
# En espera hace falta el «hey/oye»: «Kiro viene a cenar» habla de alguien, no llama a KYRO.
# Excepción: una frase que es solo el nombre («KYRO.») sí es una llamada.
WAKE_STRICT = re.compile(rf"(?:^|[\s,.¿¡]){CALL}[\s,]+(?:{NAME}|{LOOSE})\b[\s,.:;!?]*|^[\s¿¡]*{NAME}[\s,.:;!?]*$")


@dataclass(frozen=True)
class Wake:
    found: bool
    rest: str


def find_wake(text: str, strict: bool = False) -> Wake:
    """¿Lleva la palabra de activación? `rest` es lo dicho después («Oye KYRO, apunta pan» → «apunta pan»).

    `strict`: exige «hey/oye» delante (se usa en espera, para no despertar con nombres parecidos).
    """
    original = str(text or "")
    match = (WAKE_STRICT if strict else WAKE_RE).search(plain(original))
    if not match:
        return Wake(False, original.strip())
    rest = original[match.end():].lstrip(" ,.:;!?").strip()
    return Wake(True, rest)


ENCLITIC = re.compile(r"\b(recuerda|avisa|apunta|anota|agenda|dime|borra|mueve|pon|marca|quita|cambia)\s+(me|lo|la|le|melo|mela)\b", re.IGNORECASE)


def rejoin(text: str) -> str:
    """Whisper a veces separa «recuérdame» en «recuerda me»: se vuelve a juntar (sin tilde; las reglas no la necesitan)."""
    return ENCLITIC.sub(lambda m: m.group(1) + m.group(2), str(text or ""))


def _norm(text: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"[¿¡?!.,;:]", " ", plain(text))).strip()


STOP = re.compile(r"^(?:para|paralo|stop|calla|callate|silencio|basta|espera|corta|ya esta|vale ya|shh+)$")
SLEEP = re.compile(r"^(?:duermete|a dormir|deja de escuchar|para de escuchar|no escuches|adios|hasta luego|hasta manana|stop listening|go to sleep|thats all|eso es todo)(?: kyro| kiro)?$")
SAY_SPANISH = re.compile(r"\b(?:respondeme|contestame|hablame|habla|responde|contesta|dimelo)(?: siempre| ya)? en (?:espanol|castellano)\b")
SAY_ENGLISH = re.compile(r"\b(?:respondeme|contestame|hablame|habla|responde|contesta|dimelo)(?: siempre| ya)? en ingles\b|\b(?:speak|answer|reply|talk)(?: to me)? in english\b")
TRANSLATE_OFF = re.compile(r"\b(?:deja de traducir|no traduzcas|sin traducir|quita la traduccion)\b")
TRANSLATE_ON = re.compile(r"\b(?:traduce(?:me)? (?:lo que digo|todo|al ingles)|vuelve a traducir|pon la traduccion)\b")


def control_command(text: str) -> dict | None:
    """Órdenes sobre la propia conversación (no sobre la agenda). None si no es ninguna."""
    n = _norm(text)
    if not n:
        return None
    if STOP.match(n):
        return {"type": "stop"}
    if SLEEP.match(n):
        return {"type": "sleep"}
    if SAY_SPANISH.search(n):
        return {"type": "lang", "lang": "es"}
    if SAY_ENGLISH.search(n):
        return {"type": "lang", "lang": "en"}
    if TRANSLATE_OFF.search(n):
        return {"type": "translate", "on": False}
    if TRANSLATE_ON.search(n):
        return {"type": "translate", "on": True}
    return None


# Memoria: «recuerda que…» (un dato) no es «recuérdame…» (un aviso, que es de la agenda).
REMEMBER = re.compile(
    r"^[\s¿¡,]*(?:(?:recuerda|acuerdate(?: de)?|no olvides|que no se te olvide)[\s,:]+que|memoriza(?:[\s,:]+que)?|"
    r"(?:apunta|guarda|anota) en (?:tu|la) memoria(?:[\s,:]+que)?)[\s,:]+(.+)$"
)
# Whisper escribe a veces «Olvídalo de mi perro» por «Olvida lo de mi perro».
FORGET = re.compile(r"^[\s¿¡,]*(?:olvida(?:lo|te)?(?: de)?|borra de tu memoria|quita de tu memoria)[\s,:]+(?:que\s+|lo de\s+|lo que te dije de\s+)?(.+)$")
RECALL = re.compile(r"^(?:que (?:sabes|recuerdas) (?:de mi|sobre mi)|que (?:tienes|hay|guardas) en tu memoria|que te he pedido que recuerdes|que recuerdas)$")


def memory_command(text: str) -> dict | None:
    """«recuerda que X» → guardar X; «olvida que X» → quitar X; «¿qué sabes de mí?» → repasar. None si no es eso."""
    original = str(text or "")
    flat = plain(original)  # misma longitud que el original: los índices sirven para recortar
    if m := REMEMBER.match(flat):
        return {"type": "remember", "text": original[m.start(1):].strip(" .,;:!?¡¿")}
    if m := FORGET.match(flat):
        return {"type": "forget", "text": original[m.start(1):].strip(" .,;:!?¡¿")}
    if RECALL.match(_norm(original)):
        return {"type": "recall"}
    return None


BRIEFING = re.compile(r"^(?:buenos dias|buen dia|resumen(?: del dia| de hoy| de la manana)?|dame el resumen(?: del dia| de hoy)?|como viene (?:el|mi) dia|que me espera hoy)$")


def briefing_request(text: str) -> bool:
    """«Buenos días», «resumen del día», «¿cómo viene el día?» → resumen de la mañana."""
    return bool(BRIEFING.match(_norm(text)))


# Búsqueda en internet: «busca…», «búscame…», «investiga…», «averigua…», «mira en internet…».
# «mira» suelto no cuenta («mira a ver si…» es otra cosa).
RESEARCH = re.compile(
    r"^[\s¿¡,]*(?:busca(?:me)?|buscar|investiga|averigua|consulta|googlea|mira)"
    r"(?:[\s,]+(?:en|por)\s+(?:internet|la web|google))?"
    r"(?:[\s,]+(?:informacion|info|algo)\s+(?:sobre|de|acerca de))?"
    r"(?:[\s,]+(?:sobre|acerca de))?[\s,:]+(.+)$"
)
SAYS_WEB = re.compile(r"^[\s¿¡,]*que dice (?:internet|google|la web) (?:de|sobre)\s+(.+)$")


def research_command(text: str) -> str | None:
    """La consulta a buscar en internet, o None si no se pide buscar."""
    original = str(text or "")
    flat = plain(original)
    m = RESEARCH.match(flat) or SAYS_WEB.match(flat)
    if not m:
        return None
    if flat.lstrip(" ¿¡,").startswith("mira") and not re.match(r"^[\s¿¡,]*mira[\s,]+(?:en|por)\s+(?:internet|la web|google)", flat):
        return None
    query = original[m.start(1):].strip(" .,;:!?¡¿")
    return query if len(query) >= 3 else None


# Peticiones sobre la agenda, avisos, correo o calendario. Hasta conectar las herramientas (fase 4),
# KYRO responde con una frase fija y honesta: el modelo pequeño tiende a decir que ya lo ha hecho.
AGENDA = re.compile(
    r"^(?:y )?(?:recuerdame|recordarme|recuerda(?:me)?|que no se me olvide|apunta(?:me)?|anota(?:me)?|agenda(?:me)?|avisame|ponme|"
    r"pon (?:un|una)|mueve|cambia (?:la|el)|pospon|aplaza|borra|elimina|cancela (?:la|el)|marca|ya (?:he|me|tome)|tengo que|"
    r"que tengo|que hay (?:hoy|manana)|cuando (?:es|tengo)|a que hora (?:es|tengo)|que es lo siguiente|lo siguiente|que me toca|que sigue|deshaz|deshacer)\b"
    r"|\b(?:recordatorios?|avisos?|alarmas?|agenda|calendario|correos?|emails?|mails?|gmail|tareas?|citas?|reunion(?:es)?|pendientes?)\b"
)


def is_agenda_request(text: str) -> bool:
    return bool(AGENDA.search(_norm(text)))


def interrupts(text: str) -> bool:
    """Mientras KYRO habla solo cortan «para», «calla»… o «Hey KYRO»: lo demás puede ser su propia voz."""
    return bool(re.match(r"^(?:para|stop|calla|callate|silencio|basta|espera|corta)\b", _norm(text))) or find_wake(text).found
