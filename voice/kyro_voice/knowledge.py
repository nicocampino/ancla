"""Lo que KYRO sabe sin preguntar al modelo pequeño: el tiempo, la hora y la fecha.

El tiempo viene de Open-Meteo (gratis, sin cuenta ni clave). El sitio: el que nombras («¿qué tiempo hace
en Madrid?»), si no `weather_place` de ~/.openjarvis/kyro-voice.toml y, si está vacío, la ubicación
aproximada de tu conexión (por la IP, con ipapi.co). Solo se envía el nombre del sitio o las coordenadas.
"""

from __future__ import annotations

import logging
import re
import threading
import time
from datetime import datetime

import httpx

from .wake import plain

log = logging.getLogger("kyro.knowledge")

# --- ¿Qué se pregunta? --------------------------------------------------------------------------

WEATHER = re.compile(
    r"\b(?:temperatura|que tiempo (?:hace|va a hacer|hara)|el tiempo (?:de |para )?(?:hoy|manana|ahora|en)|clima|pronostico|"
    r"va a llover|esta lloviendo|llueve|llovera|hace (?:frio|calor)|cuantos grados|"
    r"weather|temperature|forecast|is it (?:raining|cold|hot)|will it rain|how (?:hot|cold) is it)\b"
)
PLACE = re.compile(r"\b(?:en|in|de|para|for)\s+([a-zñ][a-zñ .'-]{1,40}?)\s*(?:hoy|ahora|manana|esta semana|today|now|tomorrow)?\s*$")
NOT_A_PLACE = {"la calle", "casa", "mi casa", "la casa", "este momento", "estos momentos", "grados", "celsius",
               "hoy", "ahora", "manana", "here", "outside", "aqui", "fuera", "la zona", "mi zona"}


def _flat(text: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"[¿¡?!.,;:]", " ", plain(text))).strip()


def weather_request(text: str) -> dict | None:
    """{"place": "Madrid" | None, "day": "today" | "tomorrow"} si preguntas por el tiempo; None si no."""
    flat = _flat(text)
    if not WEATHER.search(flat):
        return None
    day = "tomorrow" if re.search(r"\b(?:manana|tomorrow)\b", flat) else "today"
    place = None
    m = PLACE.search(flat)
    if m:
        candidate = m.group(1).strip()
        candidate = re.sub(r"^(?:la ciudad de|the city of)\s+", "", candidate)
        if candidate not in NOT_A_PLACE and not WEATHER.search(candidate):
            # El nombre como lo dijiste (con tildes): mismas posiciones en el texto aplanado sin signos.
            words = len(candidate.split())
            original = re.sub(r"[¿¡?!.,;:]", " ", str(text)).split()
            tail = [w for w in original if plain(w) not in ("hoy", "ahora", "manana", "today", "now", "tomorrow")]
            place = " ".join(tail[-words:]) if len(tail) >= words else candidate
    return {"place": place, "day": day}


CLOCK_TIME = re.compile(r"^(?:y |oye |kyro )?(?:que hora es|que horas son|me dices la hora|dime la hora|what time is it|whats the time)$")
CLOCK_DATE = re.compile(r"^(?:y |oye |kyro )?(?:que dia es hoy|que dia es|a que (?:dia|fecha) estamos|que fecha es(?: hoy)?|"
                        r"en que dia estamos|what day is (?:it|today)|whats the date(?: today)?|what is the date(?: today)?)$")
DAYS = {"es": ["lunes", "martes", "miércoles", "jueves", "viernes", "sábado", "domingo"],
        "en": ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]}
MONTHS = {"es": ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"],
          "en": ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]}


def clock_answer(text: str, now: datetime, lang: str = "en") -> str | None:
    """La hora o la fecha del Mac, si es lo que preguntas. None si no."""
    flat = _flat(text)
    if CLOCK_TIME.match(flat):
        return f"Son las {now:%H:%M}." if lang == "es" else f"It's {now:%-I:%M %p}."
    if CLOCK_DATE.match(flat):
        d, m = DAYS[lang][now.weekday()], MONTHS[lang][now.month - 1]
        return f"Hoy es {d}, {now.day} de {m} de {now.year}." if lang == "es" else f"Today is {d}, {m} {now.day}, {now.year}."
    return None


# Dudas de conocimiento («¿quién escribió…?», «¿cuánto mide…?», «¿cómo funciona…?»): se buscan en internet,
# porque el modelo pequeño se inventa los datos. Lo personal («¿cómo estás?») y las opiniones van a la charla.
QUESTION = re.compile(
    r"^(?:(?:oye|y|kyro|kiro|una pregunta|pregunta)\s+)*"
    r"(?:(?:dime|me (?:puedes|podrias) decir|sabes|explicame|me explicas|cuentame|can you tell me|tell me|do you know|explain)\s+)?"
    r"(?:que|quien|quienes|cuando|donde|cuanto|cuanta|cuantos|cuantas|como|por que|porque|cual|cuales|en que|de que|"
    r"what|whats|who|whos|when|where|how|why|which|is|are|was|were|does|did)\b"
)
PERSONAL = re.compile(
    r"\b(?:tu|tus|te|ti|contigo|eres|estas|llamas|kyro|kiro|me|mi|mis|yo|conmigo|nosotros|"
    r"opinas|piensas|crees|sientes|recomiendas|harias|prefieres|puedes hacer|sabes hacer|"
    r"you|your|yourself|i|my|me|we|our|think|feel|recommend|prefer)\b"
)
ASKING = re.compile(r"^(?:(?:oye|y|kyro|kiro|una pregunta|pregunta)\s+)*(?:dime|me (?:puedes|podrias) decir|sabes|explicame|me explicas|cuentame|can you tell me|tell me|do you know|explain)\s+")


def knowledge_question(text: str) -> str | None:
    """La pregunta para buscar en internet si es una duda de conocimiento; None si es charla o personal."""
    flat = _flat(text)
    if not QUESTION.match(flat):
        return None
    rest = ASKING.sub("", flat)  # «dime…» o «me puedes decir…» no hacen personal la pregunta
    if PERSONAL.search(rest) or len(rest.split()) < 3:
        return None
    return str(text).strip(" ¿¡?!.,;:")


# --- El tiempo ----------------------------------------------------------------------------------

SKY = {  # códigos WMO de Open-Meteo
    0: ("despejado", "clear"), 1: ("casi despejado", "mostly clear"), 2: ("parcialmente nublado", "partly cloudy"),
    3: ("nublado", "overcast"), 45: ("con niebla", "foggy"), 48: ("con niebla", "foggy"),
    51: ("con llovizna", "drizzling"), 53: ("con llovizna", "drizzling"), 55: ("con llovizna", "drizzling"),
    56: ("con llovizna helada", "freezing drizzle"), 57: ("con llovizna helada", "freezing drizzle"),
    61: ("con lluvia débil", "light rain"), 63: ("con lluvia", "rain"), 65: ("con lluvia fuerte", "heavy rain"),
    66: ("con lluvia helada", "freezing rain"), 67: ("con lluvia helada", "freezing rain"),
    71: ("con nieve débil", "light snow"), 73: ("con nieve", "snow"), 75: ("con nieve fuerte", "heavy snow"), 77: ("con nieve", "snow"),
    80: ("con chubascos", "showers"), 81: ("con chubascos", "showers"), 82: ("con chubascos fuertes", "heavy showers"),
    85: ("con chubascos de nieve", "snow showers"), 86: ("con chubascos de nieve", "snow showers"),
    95: ("con tormenta", "thunderstorms"), 96: ("con tormenta y granizo", "thunderstorms with hail"), 99: ("con tormenta y granizo", "thunderstorms with hail"),
}


def sky(code, lang: str) -> str:
    es, en = SKY.get(int(code or 0), ("", ""))
    return es if lang == "es" else en


def weather_text(data: dict, place: str, day: str, lang: str) -> str:
    """La respuesta hablada a partir de lo que devuelve Open-Meteo (lógica pura, para probarla)."""
    cur, daily = data.get("current") or {}, data.get("daily") or {}
    i = 1 if day == "tomorrow" else 0

    def at(key):
        values = daily.get(key) or []
        return values[i] if len(values) > i and values[i] is not None else None

    hi, lo, rain, code = at("temperature_2m_max"), at("temperature_2m_min"), at("precipitation_probability_max"), at("weather_code")
    r = lambda v: round(v)  # noqa: E731
    where = f" en {place}" if lang == "es" and place else (f" in {place}" if place else "")
    if day == "tomorrow":
        if hi is None:
            return "No tengo el pronóstico de mañana." if lang == "es" else "I don't have tomorrow's forecast."
        if lang == "es":
            out = f"Mañana{where} estará {sky(code, lang) or 'variable'}, con máxima de {r(hi)} y mínima de {r(lo)} grados"
            return out + (f", con un {r(rain)} % de probabilidad de lluvia." if rain is not None else ".")
        out = f"Tomorrow{where}: {sky(code, lang) or 'mixed'}, a high of {r(hi)} and a low of {r(lo)} degrees"
        return out + (f", with a {r(rain)} percent chance of rain." if rain is not None else ".")
    temp, feels = cur.get("temperature_2m"), cur.get("apparent_temperature")
    if temp is None:
        return "No pude ver el tiempo ahora." if lang == "es" else "I couldn't get the weather right now."
    if lang == "es":
        out = f"Ahora{where} hace {r(temp)} grados, {sky(cur.get('weather_code'), lang) or 'variable'}"
        if feels is not None and abs(feels - temp) >= 2:
            out += f", con sensación de {r(feels)}"
        out += "."
        if hi is not None:
            out += f" Hoy, máxima de {r(hi)} y mínima de {r(lo)}"
            out += f", y un {r(rain)} % de probabilidad de lluvia." if rain is not None else "."
        return out
    out = f"Right now{where} it's {r(temp)} degrees and {sky(cur.get('weather_code'), lang) or 'mixed'}"
    if feels is not None and abs(feels - temp) >= 2:
        out += f", feeling like {r(feels)}"
    out += "."
    if hi is not None:
        out += f" Today, a high of {r(hi)} and a low of {r(lo)}"
        out += f", with a {r(rain)} percent chance of rain." if rain is not None else "."
    return out


class Weather:
    """El tiempo con Open-Meteo. `home`: tu ciudad (vacío = la de tu conexión, aproximada)."""

    def __init__(self, home: str = "", timeout: float = 8.0):
        self.home, self.timeout = home.strip(), timeout
        self._home_spot: tuple[float, float, str] | None = None
        self._home_at = 0.0
        self._lock = threading.Lock()

    def _get(self, url: str, params: dict | None = None) -> dict:
        r = httpx.get(url, params=params, timeout=self.timeout, headers={"User-Agent": "KYRO-voice"})
        r.raise_for_status()
        return r.json()

    def geocode(self, name: str, lang: str = "es") -> tuple[float, float, str] | None:
        data = self._get("https://geocoding-api.open-meteo.com/v1/search", {"name": name, "count": 1, "language": lang, "format": "json"})
        hit = (data.get("results") or [None])[0]
        return (hit["latitude"], hit["longitude"], hit.get("name") or name) if hit else None

    def here(self, lang: str = "es") -> tuple[float, float, str] | None:
        """Tu sitio: el de la configuración o, si no, el aproximado de tu conexión (se guarda 6 horas)."""
        with self._lock:
            if self._home_spot and time.monotonic() - self._home_at < 6 * 3600:
                return self._home_spot
            spot = None
            if self.home:
                spot = self.geocode(self.home, lang)
            else:
                d = self._get("https://ipapi.co/json/")
                if d.get("latitude") is not None:
                    spot = (float(d["latitude"]), float(d["longitude"]), d.get("city") or "")
            if spot:
                self._home_spot, self._home_at = spot, time.monotonic()
            return spot

    def __call__(self, place: str | None, day: str = "today", lang: str = "es") -> str:
        try:
            spot = self.geocode(place, lang) if place else self.here(lang)
            if not spot:
                if place:
                    return f"No encuentro «{place}»." if lang == "es" else f"I can't find {place}."
                return "No sé dónde estás. Dime la ciudad." if lang == "es" else "I don't know where you are. Tell me the city."
            lat, lon, name = spot
            data = self._get("https://api.open-meteo.com/v1/forecast", {
                "latitude": lat, "longitude": lon, "timezone": "auto", "forecast_days": 2,
                "current": "temperature_2m,apparent_temperature,weather_code",
                "daily": "temperature_2m_max,temperature_2m_min,precipitation_probability_max,weather_code",
            })
            return weather_text(data, name, day, lang)
        except (httpx.HTTPError, ValueError, KeyError) as exc:
            log.warning("El tiempo falló: %s", exc)
            return "Ahora no puedo ver el tiempo." if lang == "es" else "I can't check the weather right now."
