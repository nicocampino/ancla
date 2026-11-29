// Traducción entre Ancla y Google (Calendar, Gmail). Funciones puras y probadas.
import { fromKey, addDays, toKey, toTime } from './dates.js';
import { occursOn, isRepeating } from './schedule.js';
import { rrule } from './ics.js';

// Id de evento estable a partir del id de la tarea (Calendar solo admite 0-9 y a-v).
export const eventId = (id) => Array.from(String(id)).map((c) => c.charCodeAt(0).toString(16).padStart(2, '0')).join('').slice(0, 1000);

// Va al calendario si tiene fecha y no es una tarea única ya hecha.
export const wantsEvent = (item) => !!item.date && (isRepeating(item) || !item.doneAt);

export function firstDate(item) {
  let day = item.date;
  for (let i = 0; i < 400 && !occursOn(item, day); i += 1) day = addDays(day, 1);
  return day;
}

// Avisos de Calendar (máximo 5): a la hora, al salir, al prepararse y los previos.
export function reminderMinutes(item) {
  if (!item.time) return [];
  const set = new Set([0, ...(item.alerts || []).filter((m) => m > 0)]);
  if (item.prep) set.add((item.travel || 0) + item.prep);
  if (item.travel) set.add(item.travel);
  return [...set].filter((m) => m <= 40320).sort((a, b) => a - b).slice(0, 5);
}

function shift(date, time, minutes) {
  const d = fromKey(date, time);
  d.setMinutes(d.getMinutes() + minutes);
  return `${toKey(d)}T${toTime(d)}:00`;
}

export function eventResource(item, timeZone) {
  const date = firstDate(item);
  const notes = [item.notes, item.steps?.length ? item.steps.map((s) => `• ${s.text}`).join('\n') : '', 'Creado con Ancla'].filter(Boolean);
  const res = {
    id: eventId(item.id),
    summary: `${item.kind === 'med' ? '💊 ' : ''}${item.title}`,
    description: notes.join('\n\n'),
    status: 'confirmed',
    reminders: { useDefault: false, overrides: reminderMinutes(item).map((minutes) => ({ method: 'popup', minutes })) },
    extendedProperties: { private: { ancla: String(item.id) } },
  };
  if (item.time) {
    res.start = { dateTime: `${date}T${item.time}:00`, timeZone };
    res.end = { dateTime: shift(date, item.time, item.estimate || 30), timeZone };
  } else {
    res.start = { date };
    res.end = { date: addDays(date, 1) };
  }
  if (isRepeating(item)) res.recurrence = [`RRULE:${rrule(item)}`];
  return res;
}

// Huella corta para saber si algo cambió desde la última sincronización.
export function hashOf(text) {
  let h = 5381;
  for (let i = 0; i < text.length; i += 1) h = ((h * 33) ^ text.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

// Eventos de Google Calendar a un formato simple.
export function simplifyEvents(items) {
  return (items || []).filter((e) => e && e.status !== 'cancelled' && e.start).map((e) => {
    const allDay = !!e.start.date;
    const start = allDay ? null : new Date(e.start.dateTime);
    return {
      id: e.id,
      title: e.summary || '(Sin título)',
      date: allDay ? e.start.date : toKey(start),
      time: allDay ? null : toTime(start),
      location: e.location || '',
      link: typeof e.htmlLink === 'string' && e.htmlLink.startsWith('https://') ? e.htmlLink : null,
    };
  });
}

export const eventsOn = (events, day) => (events || []).filter((e) => e.date === day)
  .sort((a, b) => (a.time || '00:00').localeCompare(b.time || '00:00'));

// Correo de Gmail a un formato simple (solo cabeceras y extracto).
export function simplifyMail(message) {
  const headers = Object.fromEntries((message.payload?.headers || []).map((x) => [x.name.toLowerCase(), x.value]));
  const from = (headers.from || '').replace(/\s*<[^>]*>\s*$/, '').replace(/^"|"$/g, '').trim() || headers.from || 'Desconocido';
  return {
    id: message.id,
    threadId: message.threadId,
    from,
    subject: headers.subject || '(Sin asunto)',
    snippet: message.snippet || '',
    date: message.internalDate ? Number(message.internalDate) : null,
  };
}

export const mailLink = (mail) => `https://mail.google.com/mail/u/0/#all/${encodeURIComponent(mail.threadId || mail.id)}`;
