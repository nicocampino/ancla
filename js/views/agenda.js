import { state, today, newItem } from '../store.js';
import { h, button, empty } from '../dom.js';
import { itemsOn, unscheduled, isRepeating } from '../lib/schedule.js';
import { addDays, formatDay, toKey } from '../lib/dates.js';
import { itemRow, section } from './common.js';
import { editItem, exportItems } from './editor.js';
import { exportable } from '../lib/ics.js';
import { eventsOn } from '../lib/gsync.js';
import { calendarEvents } from '../google.js';
import { eventRow } from './google.js';

let tab = 'upcoming';
let query = '';

export function renderAgenda(rerender) {
  const key = today();
  const tabs = [['upcoming', 'Próximos 30 días'], ['inbox', 'Sin fecha'], ['all', 'Buscar']];
  const head = h('div', { class: 'tabs', role: 'tablist' }, tabs.map(([id, label]) =>
    button(label, () => { tab = id; rerender(); }, tab === id ? 'chip on' : 'chip', { role: 'tab', 'aria-selected': String(tab === id) })));
  let body;
  if (tab === 'upcoming') {
    const days = Array.from({ length: 30 }, (_, n) => addDays(key, n))
      // Lo que se repite a diario solo se muestra hoy y mañana para no tapar lo demás.
      .map((d, n) => [d, itemsOn(state.items, d).filter((i) => n < 2 || !['daily', 'weekdays'].includes(i.repeat)), eventsOn(calendarEvents(), d)])
      .filter(([, list, events]) => list.length || events.length);
    body = days.length ? days.map(([d, list, events]) => section(formatDay(d, key),
      list.length > 0 && h('ul', { class: 'items' }, list.map((i) => itemRow(i, d))),
      events.length > 0 && h('ul', { class: 'items' }, events.map(eventRow))))
      : empty('No hay nada programado.');
  } else if (tab === 'inbox') {
    const list = unscheduled(state.items);
    body = list.length ? h('ul', { class: 'items' }, list.map((i) => itemRow(i, key, { star: true }))) : empty('Bandeja vacía. 🙌');
  } else {
    const results = h('ul', { class: 'items' });
    const norm = (s) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
    const search = () => {
      const q = norm(query);
      const found = state.items.filter((i) => norm(`${i.title} ${i.notes || ''}`).includes(q))
        .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)).slice(0, 50);
      results.replaceChildren(...found.map((i) => itemRow(i, isRepeating(i) || !i.date ? key : i.date)));
    };
    search();
    body = [h('input', { type: 'search', id: 'search', placeholder: 'Buscar en todo, también lo hecho', value: query, oninput: (e) => { query = e.target.value; search(); } }), results];
  }
  const list = exportable(state.items, toKey(new Date()));
  return [
    h('h1', null, 'Agenda'),
    head,
    h('div', { class: 'row' },
      button('+ Nuevo con detalles', () => editItem(newItem()), 'primary'),
      (list.length > 0 || state.routines.some((r) => r.time)) && button('📲 Exportar todo al calendario', () => exportItems(list, state.routines))),
    body,
  ];
}
