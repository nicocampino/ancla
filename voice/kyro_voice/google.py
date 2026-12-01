"""Tu Google (Calendar, Gmail, Drive) leído con los conectores de OpenJarvis. Solo lectura.

Se usa cuando la página de KYRO no está abierta: así «¿qué tengo mañana?» o «¿tengo correos
importantes?» funcionan con el Mac solo. Cambiar algo (apuntar, mover, borrar) sigue haciéndolo la app.

La conexión se hace con `python -m kyro_voice.google_setup` (permisos de solo lectura); los tokens los
guarda y renueva OpenJarvis en ~/.openjarvis/connectors/.
"""

from __future__ import annotations

import re
from datetime import date, datetime, time, timedelta, timezone
from email.utils import parseaddr
from typing import Optional

import httpx

from .wake import plain

WEEKDAYS = ["lunes", "martes", "miercoles", "jueves", "viernes", "sabado", "domingo"]
WEEKDAYS_EN = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]


# ---------- Qué se pregunta (lógica pura) ----------

def _norm(text: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"[¿¡?!.,;:]", " ", plain(text))).strip()


MAIL = re.compile(r"\b(?:correos?|emails?|e-mails?|mails?|gmail|bandeja de entrada)\b")
DRIVE = re.compile(r"^(?:busca(?:me)?|encuentra(?:me)?|mira)\s+(?:en\s+)?(?:mi\s+)?drive\s+(.+)$|^(?:busca(?:me)?|encuentra(?:me)?)\s+(.+?)\s+en\s+(?:mi\s+)?drive$")
AGENDA_Q = re.compile(r"\b(?:que tengo|que hay|tengo algo|mi agenda|mi calendario|lo siguiente|que me toca|que sigue|planes)\b")


DRIVE_STOP = set(("el la los las un una unos unas mi mis de del en con para por que y o archivo archivos documento documentos "
                  "busca buscame encuentra encuentrame mira drive").split())


def drive_words(query: str) -> list[str]:
    """Palabras útiles para buscar por nombre en Drive (tal cual las dijiste, con tildes)."""
    words = re.findall(r"[\wÀ-ÿ]+", query)
    return [w for w in words if plain(w) not in DRIVE_STOP and len(w) >= 2][:4]


def read_question(text: str, now: datetime) -> Optional[dict]:
    """Preguntas de solo lectura sobre tu Google: eventos de un día, correo importante o buscar en Drive."""
    n = _norm(text)
    if DRIVE.match(n):
        # Se busca con tus palabras originales (Drive distingue «Pérez» de «perez»).
        query = " ".join(drive_words(str(text or "")))
        return {"type": "drive", "query": query} if query else None
    if MAIL.search(n) and not re.match(r"^(?:manda|envia|escribe|responde|borra)", n):
        return {"type": "mail"}
    if not AGENDA_Q.search(n):
        return None
    if re.search(r"\b(?:lo siguiente|que me toca|que sigue)\b", n):
        return {"type": "next"}
    today = now.date()
    if "esta semana" in n or "la semana" in n:
        return {"type": "events", "start": today, "days": 7, "label": "week"}
    if "pasado manana" in n:
        return {"type": "events", "start": today + timedelta(days=2), "days": 1, "label": "day"}
    if re.search(r"\bmanana\b", n):
        return {"type": "events", "start": today + timedelta(days=1), "days": 1, "label": "tomorrow"}
    for i, name in enumerate(WEEKDAYS):
        if re.search(rf"\b{name}\b", n):
            ahead = (i - today.weekday()) % 7 or 7
            return {"type": "events", "start": today + timedelta(days=ahead), "days": 1, "label": "day"}
    return {"type": "events", "start": today, "days": 1, "label": "today"}


# ---------- Respuestas habladas (lógica pura) ----------

def _at(dt: datetime, en: bool) -> str:
    if en:
        h = dt.hour % 12 or 12
        return f"at {h}{'' if dt.minute == 0 else f':{dt.minute:02d}'} {'AM' if dt.hour < 12 else 'PM'}"
    return f"a las {dt.hour}:{dt.minute:02d}"


def _day_name(d: date, today: date, en: bool) -> str:
    if d == today:
        return "today" if en else "hoy"
    if d == today + timedelta(days=1):
        return "tomorrow" if en else "mañana"
    return f"on {WEEKDAYS_EN[d.weekday()]}" if en else f"el {WEEKDAYS[d.weekday()].replace('miercoles', 'miércoles').replace('sabado', 'sábado')}"


def _join(parts: list[str], en: bool) -> str:
    if len(parts) <= 1:
        return "".join(parts)
    return "; ".join(parts[:-1]) + ("; and " if en else "; y ") + parts[-1]


def events_text(events: list[dict], start: date, days: int, today: date, lang: str = "en") -> str:
    en = lang != "es"
    when = ("this week" if en else "esta semana") if days > 1 else _day_name(start, today, en)
    if not events:
        return f"Nothing in your Google Calendar {when}." if en else f"No tienes nada en tu Google Calendar {when}."
    items = []
    for e in events[:6]:
        label = e["title"]
        if days > 1:
            label = f"{_day_name(e['start'].date() if isinstance(e['start'], datetime) else e['start'], today, en)}, {label}"
        if isinstance(e["start"], datetime) and not e.get("all_day"):
            label = f"{_at(e['start'], en)}, {label}" if days == 1 else f"{label} {_at(e['start'], en)}"
        items.append(label)
    more = len(events) - len(items)
    count = len(events)
    if en:
        head = f"{when[0].upper() + when[1:]} you have {'one thing' if count == 1 else f'{count} things'} in your Google Calendar: "
        return head + _join(items, True) + (f"; and {more} more." if more else ".")
    head = f"{when[0].upper() + when[1:]} tienes {'una cosa' if count == 1 else f'{count} cosas'} en tu Google Calendar: "
    return head + _join(items, False) + (f"; y {more} más." if more else ".")


def next_text(event: Optional[dict], lang: str = "en") -> str:
    en = lang != "es"
    if not event:
        return "Nothing else coming up in your Google Calendar today." if en else "No te queda nada más hoy en tu Google Calendar."
    at = _at(event["start"], en) if isinstance(event["start"], datetime) else ""
    return f"Next up in your Google Calendar: {event['title']} {at}.".replace(" .", ".") if en else f"Lo siguiente en tu Google Calendar: {event['title']} {at}.".replace(" .", ".")


def mail_text(mails: list[dict], lang: str = "en") -> str:
    en = lang != "es"
    if not mails:
        return "No important unread emails right now." if en else "Ahora no tienes correos importantes sin leer."
    items = [f"from {m['from']}, «{m['subject']}»" if en else f"de {m['from']}, «{m['subject']}»" for m in mails[:3]]
    n = len(mails)
    if en:
        return f"You have {'one important unread email' if n == 1 else f'{n} important unread emails'}: " + _join(items, True) + "."
    return f"Tienes {'un correo importante sin leer' if n == 1 else f'{n} correos importantes sin leer'}: " + _join(items, False) + "."


def drive_text(files: list[dict], query: str, lang: str = "en") -> str:
    en = lang != "es"
    if not files:
        return f"I couldn't find anything called “{query}” in your Drive." if en else f"No encontré nada llamado «{query}» en tu Drive."
    names = [f"«{f['name']}»" for f in files[:3]]
    n = len(files)
    if en:
        return f"I found {'one file' if n == 1 else f'{n} files'} in your Drive: " + _join(names, True) + "."
    return f"Encontré {'un archivo' if n == 1 else f'{n} archivos'} en tu Drive: " + _join(names, False) + "."


# ---------- Lectura con los conectores de OpenJarvis ----------

def _parse_start(raw: dict) -> tuple[datetime | date, bool]:
    if raw.get("dateTime"):
        return datetime.fromisoformat(raw["dateTime"].replace("Z", "+00:00")).astimezone(), False
    return date.fromisoformat(raw.get("date", "1970-01-01")), True


def _drive_search(token: str, query: str, limit: int) -> dict:
    escape = lambda w: w.replace("\\", "\\\\").replace("'", "\\'")  # noqa: E731
    terms = " and ".join(f"name contains '{escape(w)}'" for w in (drive_words(query) or [query]))
    resp = httpx.get(
        "https://www.googleapis.com/drive/v3/files",
        headers={"Authorization": f"Bearer {token}"},
        params={"q": f"{terms} and trashed = false", "pageSize": limit,
                "orderBy": "modifiedTime desc", "fields": "files(id,name,modifiedTime,mimeType)"},
        timeout=15.0,
    )
    resp.raise_for_status()
    return resp.json()


class GoogleReader:
    """Solo lectura. Cada llamada usa los tokens de OpenJarvis y los renueva si han caducado."""

    def connected(self) -> bool:
        try:
            from openjarvis.connectors.gcalendar import GCalendarConnector

            return GCalendarConnector().is_connected()
        except Exception:
            return False

    def _creds(self, connector: str) -> str:
        from openjarvis.connectors.oauth import _CONNECTORS_DIR, resolve_google_credentials

        return resolve_google_credentials(str(_CONNECTORS_DIR / f"{connector}.json"))

    def events(self, start: date, days: int = 1) -> list[dict]:
        from openjarvis.connectors.gcalendar import _gcal_api_calendars_list, _gcal_api_events_list
        from openjarvis.connectors.google_auth import call_with_refresh

        creds = self._creds("gcalendar")
        begin = datetime.combine(start, time.min).astimezone()
        end = begin + timedelta(days=days)
        time_min = begin.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        calendars = call_with_refresh(_gcal_api_calendars_list, creds).get("items", [])
        found: list[dict] = []
        for cal in calendars:
            if not cal.get("id") or cal.get("selected") is False:
                continue
            items = call_with_refresh(_gcal_api_events_list, creds, cal["id"], time_min=time_min).get("items", [])
            for item in items:
                if item.get("status") == "cancelled":
                    continue
                when, all_day = _parse_start(item.get("start", {}))
                moment = datetime.combine(when, time.min).astimezone() if all_day else when
                if begin <= moment < end:
                    found.append({"title": item.get("summary") or "(sin título)", "start": when, "all_day": all_day, "sort": moment})
        found.sort(key=lambda e: e["sort"])
        return found

    def next_event(self, now: Optional[datetime] = None) -> Optional[dict]:
        now = (now or datetime.now()).astimezone()
        upcoming = [e for e in self.events(now.date(), 1) if not e["all_day"] and e["start"] >= now]
        return upcoming[0] if upcoming else None

    def important_mail(self, limit: int = 3) -> list[dict]:
        from openjarvis.connectors.gmail import _gmail_api_get_message, _gmail_api_list_messages
        from openjarvis.connectors.google_auth import call_with_refresh

        creds = self._creds("gmail")
        listing = call_with_refresh(_gmail_api_list_messages, creds, query="is:unread is:important newer_than:7d")
        found = []
        for ref in (listing.get("messages") or [])[:limit]:
            msg = call_with_refresh(_gmail_api_get_message, creds, ref["id"])
            headers = {h.get("name", "").lower(): h.get("value", "") for h in msg.get("payload", {}).get("headers", [])}
            name, address = parseaddr(headers.get("from", ""))
            found.append({"from": (name or address or "?")[:60], "subject": (headers.get("subject") or "(sin asunto)")[:120]})
        return found

    def drive_search(self, query: str, limit: int = 3) -> list[dict]:
        from openjarvis.connectors.google_auth import call_with_refresh

        files = call_with_refresh(_drive_search, self._creds("gdrive"), query, limit).get("files", [])
        return [{"name": f.get("name", "?"), "modified": f.get("modifiedTime", "")} for f in files]
