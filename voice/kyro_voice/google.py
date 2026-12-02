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
from urllib.parse import quote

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
                  "busca buscame encuentra encuentrame mira drive trabajo personal").split())


def drive_words(query: str) -> list[str]:
    """Palabras útiles para buscar por nombre en Drive (tal cual las dijiste, con tildes)."""
    words = re.findall(r"[\wÀ-ÿ]+", query)
    return [w for w in words if plain(w) not in DRIVE_STOP and len(w) >= 2][:4]


WORK = re.compile(r"\b(?:trabajo|laboral|curro|oficina|empresa)\b")
PERSONAL = re.compile(r"\b(?:personal|personales|privad[oa]s?)\b")


def account_in(text: str) -> Optional[str]:
    """«del trabajo» → 'trabajo'; «personal» → 'personal'; si no, None (todas las cuentas)."""
    n = _norm(text)
    if WORK.search(n):
        return "trabajo"
    if PERSONAL.search(n):
        return "personal"
    return None


def read_question(text: str, now: datetime) -> Optional[dict]:
    """Preguntas de solo lectura sobre tu Google: eventos de un día, correo importante o buscar en Drive."""
    question = _read_question(text, now)
    if question is not None:
        question["account"] = account_in(text)
    return question


def _read_question(text: str, now: datetime) -> Optional[dict]:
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


ACCOUNT_EN = {"trabajo": "work", "personal": "personal"}


def _tag(item: dict, items: list[dict], en: bool) -> str:
    """« (trabajo)» si hay resultados de más de una cuenta; nada si todo es de la misma."""
    if len({i.get("account") for i in items}) <= 1 or not item.get("account"):
        return ""
    name = item["account"]
    return f" ({ACCOUNT_EN.get(name, name) if en else name})"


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
        label = e["title"] + _tag(e, events, en)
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
    items = [(f"from {m['from']}, «{m['subject']}»" if en else f"de {m['from']}, «{m['subject']}»") + _tag(m, mails, en) for m in mails[:4]]
    n = len(mails)
    if en:
        return f"You have {'one important unread email' if n == 1 else f'{n} important unread emails'}: " + _join(items, True) + "."
    return f"Tienes {'un correo importante sin leer' if n == 1 else f'{n} correos importantes sin leer'}: " + _join(items, False) + "."


def drive_text(files: list[dict], query: str, lang: str = "en") -> str:
    en = lang != "es"
    if not files:
        return f"I couldn't find anything called “{query}” in your Drive." if en else f"No encontré nada llamado «{query}» en tu Drive."
    names = [f"«{f['name']}»" + _tag(f, files, en) for f in files[:4]]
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
    """Solo lectura, en una o varias cuentas. Usa los tokens de OpenJarvis y los renueva si caducan.

    La cuenta principal («personal») usa los archivos normales de OpenJarvis; las demás, los suyos
    (~/.openjarvis/connectors/kyro-<nombre>.json, creados con `kyro-google.sh add <nombre>`).
    """

    def __init__(self, main_label: str = "personal"):
        self.main_label = main_label  # nombre de la cuenta principal (la conectada con `kyro-google.sh`)

    def _dir(self):
        from openjarvis.connectors.oauth import _CONNECTORS_DIR

        return _CONNECTORS_DIR

    def accounts(self) -> list[tuple[str, Optional[str]]]:
        """(nombre, archivo propio o None para la principal) de cada cuenta conectada."""
        found: list[tuple[str, Optional[str]]] = []
        try:
            from openjarvis.connectors.gcalendar import GCalendarConnector

            if GCalendarConnector().is_connected():
                found.append((self.main_label, None))
        except Exception:
            pass
        directory = self._dir()
        for path in sorted(directory.glob("kyro-*.json")) if directory.exists() else []:
            found.append((path.stem.removeprefix("kyro-"), str(path)))
        return found

    def connected(self) -> bool:
        return bool(self.accounts())

    def _pick(self, account: Optional[str]) -> list[tuple[str, Optional[str]]]:
        every = self.accounts()
        chosen = [a for a in every if a[0] == account] if account else every
        return chosen or every

    def _creds(self, connector: str, own: Optional[str] = None) -> str:
        from openjarvis.connectors.oauth import resolve_google_credentials

        return own or resolve_google_credentials(str(self._dir() / f"{connector}.json"))

    def events(self, start: date, days: int = 1, account: Optional[str] = None) -> list[dict]:
        from openjarvis.connectors.gcalendar import _gcal_api_calendars_list, _gcal_api_events_list
        from openjarvis.connectors.google_auth import call_with_refresh

        begin = datetime.combine(start, time.min).astimezone()
        end = begin + timedelta(days=days)
        time_min = begin.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        found: list[dict] = []
        for name, own in self._pick(account):
            creds = self._creds("gcalendar", own)
            for cal in call_with_refresh(_gcal_api_calendars_list, creds).get("items", []):
                if not cal.get("id") or cal.get("selected") is False:
                    continue
                # El ID va dentro de la dirección y OpenJarvis no lo codifica: el de festivos
                # («es-419.cl#holiday@…») daba 404. Un calendario que falle no tumba los demás.
                try:
                    items = call_with_refresh(_gcal_api_events_list, creds, quote(cal["id"], safe=""), time_min=time_min).get("items", [])
                except httpx.HTTPError:
                    continue
                for item in items:
                    if item.get("status") == "cancelled":
                        continue
                    when, all_day = _parse_start(item.get("start", {}))
                    moment = datetime.combine(when, time.min).astimezone() if all_day else when
                    if begin <= moment < end:
                        found.append({"id": item.get("id", ""), "title": item.get("summary") or "(sin título)", "start": when, "all_day": all_day,
                                      "sort": moment, "account": name})
        found.sort(key=lambda e: e["sort"])
        return found

    def next_event(self, now: Optional[datetime] = None, account: Optional[str] = None) -> Optional[dict]:
        now = (now or datetime.now()).astimezone()
        upcoming = [e for e in self.events(now.date(), 1, account) if not e["all_day"] and e["start"] >= now]
        return upcoming[0] if upcoming else None

    def important_mail(self, limit: int = 3, account: Optional[str] = None) -> list[dict]:
        from openjarvis.connectors.gmail import _gmail_api_get_message, _gmail_api_list_messages
        from openjarvis.connectors.google_auth import call_with_refresh

        found = []
        for name, own in self._pick(account):
            creds = self._creds("gmail", own)
            listing = call_with_refresh(_gmail_api_list_messages, creds, query="is:unread is:important newer_than:7d")
            for ref in (listing.get("messages") or [])[:limit]:
                msg = call_with_refresh(_gmail_api_get_message, creds, ref["id"])
                headers = {h.get("name", "").lower(): h.get("value", "") for h in msg.get("payload", {}).get("headers", [])}
                sender, address = parseaddr(headers.get("from", ""))
                found.append({"from": (sender or address or "?")[:60], "subject": (headers.get("subject") or "(sin asunto)")[:120],
                              "account": name})
        return found

    def drive_search(self, query: str, limit: int = 3, account: Optional[str] = None) -> list[dict]:
        from openjarvis.connectors.google_auth import call_with_refresh

        found = []
        for name, own in self._pick(account):
            files = call_with_refresh(_drive_search, self._creds("gdrive", own), query, limit).get("files", [])
            found += [{"name": f.get("name", "?"), "modified": f.get("modifiedTime", ""), "account": name} for f in files]
        return found
