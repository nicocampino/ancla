// Calendario de la Agenda: semanas de lunes a domingo, rejilla del mes, títulos,
// resumen de un periodo y franjas horarias del día. Funciones puras y probadas.
import { addDays, fromKey, toKey, weekday } from './dates.js';

const capital = (text) => text.charAt(0).toUpperCase() + text.slice(1);
const shortMonth = (key) => fromKey(key).toLocaleDateString('es', { month: 'short' }).replace(/\./g, '');

/** Los siete días (de lunes a domingo) de la semana de la fecha. */
export function weekOf(key) {
  const monday = addDays(key, -((weekday(key) + 6) % 7));
  return Array.from({ length: 7 }, (_, n) => addDays(monday, n));
}

/** Semanas completas que cubren el mes de la fecha. */
export function monthGrid(key) {
  const month = key.slice(0, 7);
  const weeks = [];
  let monday = weekOf(`${month}-01`)[0];
  do {
    weeks.push(weekOf(monday));
    monday = addDays(monday, 7);
  } while (monday.slice(0, 7) === month);
  return weeks;
}

/** Mismo día en otro mes; si no existe (31 de febrero), el último de ese mes. */
export function addMonths(key, months) {
  const from = fromKey(key);
  const target = new Date(from.getFullYear(), from.getMonth() + months, 1);
  const last = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
  target.setDate(Math.min(from.getDate(), last));
  return toKey(target);
}

export const monthTitle = (key) => capital(fromKey(key).toLocaleDateString('es', { month: 'long', year: 'numeric' }));
export const dayTitle = (key) => capital(fromKey(key).toLocaleDateString('es', { weekday: 'long', day: 'numeric', month: 'long' }));

/** «2 – 8 de noviembre» o, si cambia de mes, «30 nov – 6 dic». */
export function weekTitle(week) {
  const [first, last] = [week[0], week[6]];
  const day = (key) => Number(key.slice(8));
  if (first.slice(0, 7) === last.slice(0, 7)) {
    return `${day(first)} – ${day(last)} de ${fromKey(first).toLocaleDateString('es', { month: 'long' })}`;
  }
  return `${day(first)} ${shortMonth(first)} – ${day(last)} ${shortMonth(last)}`;
}

/**
 * Resumen de un periodo. Cada fila: { date, items, done, events }.
 * Devuelve el total, lo hecho, las citas de Google, los días sin nada y el día con más cosas.
 */
export function summarize(rows) {
  const result = { total: 0, items: 0, done: 0, events: 0, empty: 0, busiest: null };
  for (const row of rows) {
    const total = row.items + row.events;
    result.total += total;
    result.items += row.items;
    result.done += row.done;
    result.events += row.events;
    if (!total) result.empty += 1;
    if (total && (!result.busiest || total > result.busiest.total)) result.busiest = { date: row.date, total };
  }
  return result;
}

/**
 * Reparte lo de un día por horas. Lo que no tiene hora va aparte.
 * Las horas vacías seguidas se juntan en un tramo; la hora `mark` (la actual) nunca se junta.
 * Devuelve { untimed, slots }, con slots { hour, entries } o { from, to } (horas vacías de from a to).
 */
export function daySlots(entries, { from = 8, to = 21, mark = null } = {}) {
  const timed = entries.filter((e) => e.time).sort((a, b) => a.time.localeCompare(b.time));
  const hours = timed.map((e) => Number(e.time.slice(0, 2)));
  const first = Math.min(from, ...hours, mark ?? from);
  const last = Math.max(to, ...hours, mark ?? to);
  const slots = [];
  for (let hour = first; hour <= last; hour += 1) {
    const here = timed.filter((e) => Number(e.time.slice(0, 2)) === hour);
    const previous = slots[slots.length - 1];
    if (here.length || hour === mark) slots.push({ hour, entries: here });
    else if (previous && 'from' in previous) previous.to = hour + 1;
    else slots.push({ from: hour, to: hour + 1 });
  }
  return { untimed: entries.filter((e) => !e.time), slots };
}
