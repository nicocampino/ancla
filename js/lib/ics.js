// Exporta a formato de calendario (.ics) con alarmas, para que el teléfono
// pueda avisar aunque la app esté cerrada.
import { fromKey, addDays, pad } from './dates.js';
import { occursOn, isRepeating, routineOn } from './schedule.js';

const DAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
const escapeText = (s) => String(s || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');

// Líneas de 75 bytes como máximo, sin partir caracteres.
function fold(line) {
  const encoder = new TextEncoder();
  let out = '';
  let size = 0;
  for (const char of line) {
    const bytes = encoder.encode(char).length;
    if (size + bytes > 75) { out += '\r\n '; size = 1; }
    out += char;
    size += bytes;
  }
  return out;
}

const local = (d) => `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}T${pad(d.getHours())}${pad(d.getMinutes())}00`;
const utc = (d) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

export function rrule(item) {
  if (item.repeat === 'daily') return 'FREQ=DAILY';
  if (item.repeat === 'weekdays') return 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR';
  if (item.repeat === 'weekly') return `FREQ=WEEKLY;BYDAY=${DAYS[fromKey(item.date).getDay()]}`;
  if (item.repeat === 'monthly') {
    const day = fromKey(item.date).getDate();
    if (day <= 28) return `FREQ=MONTHLY;BYMONTHDAY=${day}`;
    const options = Array.from({ length: day - 27 }, (_, i) => 28 + i).join(',');
    return `FREQ=MONTHLY;BYMONTHDAY=${options};BYSETPOS=-1`;
  }
  return null;
}

const alarm = (trigger, text) => ['BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${escapeText(text)}`, `TRIGGER:${trigger}`, 'END:VALARM'];

function event({ uid, title, notes, date, time, minutes, rule, alarms, stamp }) {
  const lines = ['BEGIN:VEVENT', `UID:${uid}@ancla`, `DTSTAMP:${utc(stamp)}`, `SUMMARY:${escapeText(title)}`];
  if (time) {
    const start = fromKey(date, time);
    lines.push(`DTSTART:${local(start)}`, `DTEND:${local(new Date(start.getTime() + minutes * 60000))}`);
  } else {
    lines.push(`DTSTART;VALUE=DATE:${date.replace(/-/g, '')}`, `DTEND;VALUE=DATE:${addDays(date, 1).replace(/-/g, '')}`);
  }
  if (rule) lines.push(`RRULE:${rule}`);
  if (notes) lines.push(`DESCRIPTION:${escapeText(notes)}`);
  return [...lines, ...alarms, 'END:VEVENT'];
}

function itemEvent(item, stamp) {
  // La primera fecha debe cumplir la regla de repetición.
  let date = item.date;
  while (!occursOn(item, date)) date = addDays(date, 1);
  let alarms;
  if (item.time) {
    const travel = item.travel || 0;
    const prep = item.prep || 0;
    const found = new Map((item.alerts || []).filter((m) => m > 0).map((m) => [m, item.title]));
    if (prep) found.set(travel + prep, `Prepárate: ${item.title}`);
    if (travel) found.set(travel, `Sal ahora: ${item.title}`);
    found.set(0, item.title);
    alarms = [...found].flatMap(([m, text]) => alarm(m ? `-PT${m}M` : 'PT0S', text));
  } else {
    alarms = alarm('PT9H', item.title); // a las 9:00 del mismo día
  }
  return event({
    uid: item.id, title: item.title, notes: item.notes, date, time: item.time,
    minutes: item.estimate || 30, rule: rrule(item), alarms, stamp,
  });
}

function routineEvent(routine, today, stamp) {
  let date = today;
  while (!routineOn(routine, date)) date = addDays(date, 1);
  const minutes = routine.steps.reduce((sum, s) => sum + (s.minutes || 0), 0) || 15;
  return event({
    uid: routine.id, title: routine.name, notes: routine.steps.map((s) => `• ${s.text}`).join('\n'),
    date, time: routine.time, minutes, rule: `FREQ=WEEKLY;BYDAY=${routine.days.map((d) => DAYS[d]).join(',')}`,
    alarms: alarm('PT0S', routine.name), stamp,
  });
}

// Solo lo que aún tiene sentido: pendiente y futuro, o repetido.
export const exportable = (items, today) => items.filter((i) => i.date && (isRepeating(i) || (!i.doneAt && i.date >= today)));

export function buildIcs({ items = [], routines = [], today, stamp = new Date() }) {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Ancla//ES', 'CALSCALE:GREGORIAN'];
  for (const item of items) lines.push(...itemEvent(item, stamp));
  for (const r of routines) if (r.time && r.days.length) lines.push(...routineEvent(r, today, stamp));
  lines.push('END:VCALENDAR');
  return `${lines.map(fold).join('\r\n')}\r\n`;
}
