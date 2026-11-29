// Cuándo toca cada cosa y qué avisos corresponden.
import { toKey, fromKey, addDays, weekday, daysInMonth, formatDuration } from './dates.js';

export function occursOn(item, key) {
  if (!item.date || key < item.date) return false;
  switch (item.repeat) {
    case 'daily': return true;
    case 'weekdays': { const d = weekday(key); return d >= 1 && d <= 5; }
    case 'weekly': return weekday(key) === weekday(item.date);
    case 'monthly': {
      const d = fromKey(key);
      const wanted = fromKey(item.date).getDate();
      return d.getDate() === Math.min(wanted, daysInMonth(d.getFullYear(), d.getMonth()));
    }
    default: return key === item.date;
  }
}

export const isRepeating = (item) => !!item.repeat && item.repeat !== 'none';
export const isDone = (item, key) => (isRepeating(item) ? !!item.doneDates?.[key] : !!item.doneAt);
export const doneStamp = (item, key) => (isRepeating(item) ? item.doneDates?.[key] : item.doneAt) || null;

const byTime = (a, b) => (a.time || '99:99').localeCompare(b.time || '99:99') || a.title.localeCompare(b.title);

export const itemsOn = (items, key) => items.filter((i) => occursOn(i, key)).sort(byTime);

// Tareas sin repetición cuya fecha ya pasó y siguen pendientes.
export const carriedOver = (items, today) => items
  .filter((i) => !isRepeating(i) && i.date && i.date < today && !i.doneAt)
  .sort((a, b) => a.date.localeCompare(b.date));

export const unscheduled = (items) => items.filter((i) => !i.date && !i.doneAt);

export const routineOn = (routine, key) => routine.days.includes(weekday(key));

// Momentos de aviso de un elemento en un día concreto.
export function alertsFor(item, key) {
  if (!item.time || !occursOn(item, key)) return [];
  const start = fromKey(key, item.time).getTime();
  const travel = item.travel || 0;
  const prep = item.prep || 0;
  const found = new Map(); // minutos antes -> mensaje (los más específicos ganan)
  for (const before of item.alerts || []) {
    if (before > 0) found.set(before, `Faltan ${formatDuration(before)}`);
  }
  if (prep > 0) found.set(travel + prep, travel ? 'Empieza a prepararte para salir' : 'Empieza a prepararte');
  if (travel > 0) found.set(travel, 'Sal ahora');
  found.set(0, 'Es la hora');
  return [...found].map(([before, message]) => ({
    id: `${item.id}|${key}|${before}`, itemId: item.id, date: key, before, message,
    title: item.title, kind: item.kind, at: start - before * 60000,
  }));
}

export const MISSED_WINDOW = 12 * 3600000;

// Avisos que deben mostrarse ahora: vencidos, sin confirmar y no pospuestos.
export function dueAlerts(state, now = Date.now()) {
  const today = toKey(new Date(now));
  const keys = [-1, 0, 1, 2, 3, 4, 5, 6, 7].map((n) => addDays(today, n));
  const all = [];
  for (const item of state.items) {
    for (const key of keys) {
      if (isDone(item, key)) continue;
      for (const a of alertsFor(item, key)) all.push({ ...a, since: item.scheduledAt || 0 });
    }
  }
  for (const r of state.routines) {
    for (const key of keys.slice(0, 2)) {
      if (!r.time || !routineOn(r, key)) continue;
      const done = r.log?.[key] || [];
      if (r.steps.length && r.steps.every((s) => done.includes(s.id))) continue;
      all.push({
        id: `${r.id}|${key}|0`, routineId: r.id, date: key, before: 0, kind: 'routine',
        title: r.name, message: 'Toca tu rutina', at: fromKey(key, r.time).getTime(), since: r.scheduledAt || 0,
      });
    }
  }
  const due = all.filter((a) => {
    if (state.acks[a.id]) return false;
    const snooze = state.snoozes[a.id];
    if (snooze) return snooze <= now;
    // No avisar de momentos anteriores a cuando se programó.
    return a.at <= now && a.at > now - MISSED_WINDOW && a.at >= a.since - 60000;
  });
  // Un solo aviso por elemento y día: el más reciente. El resto queda cubierto.
  const groups = new Map();
  for (const a of due.sort((x, y) => x.at - y.at)) {
    const group = `${a.itemId || a.routineId}|${a.date}`;
    const covers = groups.get(group)?.covers || [];
    groups.set(group, { ...a, covers: [...covers, a.id] });
  }
  return [...groups.values()].sort((a, b) => a.at - b.at);
}

// Cuánto sueles tardar respecto a lo que calculas (mediana de las últimas 20).
export function timeFactor(log) {
  const ratios = log.filter((e) => e.estimate > 0 && e.actual > 0).slice(-20)
    .map((e) => e.actual / e.estimate).sort((a, b) => a - b);
  if (ratios.length < 3) return null;
  const mid = Math.floor(ratios.length / 2);
  return ratios.length % 2 ? ratios[mid] : (ratios[mid - 1] + ratios[mid]) / 2;
}
