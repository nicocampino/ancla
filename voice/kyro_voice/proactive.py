"""Ayuda proactiva (fase 5): resumen de la mañana y avisos de citas.

- **Resumen de la mañana**, en voz alta a la hora elegida (por defecto 8:30). Si el Mac estaba
  dormido, lo da al volver, hasta las 12:00. Una vez al día. Lleva el saludo, las citas de hoy de tus
  cuentas de Google, los correos importantes y, si la app de KYRO está abierta, tus tareas de hoy.
- **Avisos de citas**: notificación del Mac, sin sonido, unos minutos antes de cada cita con hora.
- **Horas de silencio** (por defecto 22:00–8:00): en ellas no habla por su cuenta.

La lógica de cuándo toca cada cosa es pura (se prueba con un reloj falso); leer Google, notificar y
hablar se inyectan.
"""

from __future__ import annotations

import json
import logging
import subprocess
from datetime import date, datetime, time, timedelta
from pathlib import Path
from typing import Callable, Optional

from .google import events_text

log = logging.getLogger("kyro.proactive")


def parse_hhmm(value: str, default: time) -> time:
    try:
        h, m = str(value).split(":")
        return time(int(h), int(m))
    except (ValueError, TypeError):
        return default


def in_quiet(now: datetime, start: time, end: time) -> bool:
    """¿Es hora de silencio? Admite franjas que cruzan la medianoche (22:00–8:00)."""
    t = now.time()
    return (start <= t or t < end) if start > end else (start <= t < end)


def briefing_due(now: datetime, at: time, last_day: Optional[str], until: time = time(12, 0)) -> bool:
    """Toca el resumen si ya es la hora, no ha pasado el mediodía y hoy no se ha dado."""
    return last_day != now.date().isoformat() and at <= now.time() < until


def due_reminders(events: list[dict], now: datetime, minutes: int, sent: set[str]) -> list[dict]:
    """Citas con hora que empiezan dentro de `minutes` y aún no se han avisado."""
    soon = []
    for e in events:
        start = e.get("start")
        if e.get("all_day") or not isinstance(start, datetime):
            continue
        key = f"{e.get('account', '')}:{e.get('id') or e.get('title')}:{start.isoformat()}"
        delta = (start - now.astimezone(start.tzinfo)).total_seconds() / 60
        if 0 <= delta <= minutes and key not in sent:
            soon.append({**e, "key": key, "minutes": max(0, round(delta))})
    return soon


def mail_summary(mails: list[dict], lang: str = "en") -> str:
    """Cuántos correos importantes hay y de qué cuenta, sin leer asuntos en voz alta al saludar."""
    if not mails:
        return "No important unread emails." if lang != "es" else "No tienes correos importantes sin leer."
    by: dict[str, int] = {}
    for m in mails:
        by[m.get("account") or ""] = by.get(m.get("account") or "", 0) + 1
    n = len(mails)
    names = {"trabajo": "work", "personal": "personal"}
    if lang == "es":
        detail = ", ".join(f"{c} de {a}" for a, c in by.items() if a) if len(by) > 1 else ""
        return f"Tienes {n} {'correo importante' if n == 1 else 'correos importantes'} sin leer" + (f" ({detail})." if detail else ".")
    detail = ", ".join(f"{c} {names.get(a, a)}" for a, c in by.items() if a) if len(by) > 1 else ""
    return f"You have {n} important unread {'email' if n == 1 else 'emails'}" + (f" ({detail})." if detail else ".")


def notify(title: str, message: str) -> bool:
    """Notificación del Mac, sin sonido (osascript)."""
    safe = lambda s: s.replace("\\", "\\\\").replace('"', '\\"')[:200]  # noqa: E731
    script = f'display notification "{safe(message)}" with title "{safe(title)}"'
    try:
        return subprocess.run(["osascript", "-e", script], capture_output=True, timeout=10).returncode == 0
    except (OSError, subprocess.TimeoutExpired):
        return False


class Proactive:
    def __init__(self, google, *, briefing_at: time = time(8, 30), reminder_minutes: int = 10,
                 quiet_start: time = time(22, 0), quiet_end: time = time(8, 0), state_file: Optional[Path] = None,
                 notifier: Callable[[str, str], bool] = notify, clock: Callable[[], datetime] = datetime.now):
        self.google = google
        self.briefing_at, self.reminder_minutes = briefing_at, reminder_minutes
        self.quiet_start, self.quiet_end = quiet_start, quiet_end
        self.state_file, self.notifier, self.clock = state_file, notifier, clock
        self.sent: set[str] = set()
        self._events: list[dict] = []
        self._events_at: Optional[datetime] = None
        self._events_day: Optional[date] = None
        self.last_briefing = self._load().get("last_briefing")

    def _load(self) -> dict:
        try:
            return json.loads(self.state_file.read_text()) if self.state_file else {}
        except (OSError, ValueError):
            return {}

    def mark_briefed(self, day: date) -> None:
        self.last_briefing = day.isoformat()
        if self.state_file:
            data = self._load()
            data["last_briefing"] = self.last_briefing
            try:
                self.state_file.parent.mkdir(parents=True, exist_ok=True)
                self.state_file.write_text(json.dumps(data))
            except OSError as exc:
                log.warning("No pude guardar la fecha del resumen: %s", exc)

    def quiet(self, now: Optional[datetime] = None) -> bool:
        return in_quiet(now or self.clock(), self.quiet_start, self.quiet_end)

    def briefing_due(self, now: Optional[datetime] = None) -> bool:
        now = now or self.clock()
        return briefing_due(now, self.briefing_at, self.last_briefing) and not self.quiet(now)

    def _today_events(self, now: datetime) -> list[dict]:
        # Se lee Google como mucho cada 5 minutos (y de nuevo al cambiar de día).
        if self._events_at is None or self._events_day != now.date() or now - self._events_at > timedelta(minutes=5):
            self._events = self.google.events(now.date(), 1)
            self._events_at, self._events_day = now, now.date()
        return self._events

    def check_reminders(self) -> list[dict]:
        """Avisa (notificación silenciosa) de las citas que empiezan pronto. Devuelve las avisadas."""
        if self.google is None or not self.google.connected() or self.reminder_minutes <= 0:
            return []
        now = self.clock().astimezone()
        try:
            soon = due_reminders(self._today_events(now), now, self.reminder_minutes, self.sent)
        except Exception as exc:  # sin conexión: se reintenta en la próxima vuelta
            log.info("Avisos: no pude leer Google (%s)", exc)
            return []
        for e in soon:
            when = e["start"].strftime("%H:%M")
            where = f" · {e['account']}" if e.get("account") else ""
            text = f"{e['title']} a las {when}" + (f" (en {e['minutes']} min)" if e["minutes"] else " (ahora)") + where
            if self.notifier("KYRO", text):
                log.info("Aviso enviado: cita a las %s%s", when, where)
            self.sent.add(e["key"])
        return soon

    def briefing_text(self, lang: str, greeting: str, app_tasks: Optional[str] = None) -> str:
        """Resumen hablado: saludo, citas de hoy, correos y (si la app está abierta) tareas."""
        today = self.clock().date()
        parts = [greeting]
        if self.google is not None and self.google.connected():
            try:
                parts.append(events_text(self.google.events(today, 1), today, 1, today, lang))
                parts.append(mail_summary(self.google.important_mail(5), lang))
            except Exception as exc:
                log.info("Resumen: no pude leer Google (%s)", exc)
                parts.append("I couldn't read your Google account right now." if lang != "es" else "Ahora no he podido leer tu Google.")
        if app_tasks:
            parts.append(app_tasks)
        return " ".join(p for p in parts if p)
