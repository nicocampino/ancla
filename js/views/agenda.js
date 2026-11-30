import { state, today, newItem } from '../store.js';
import { h, button, empty, icon } from '../dom.js';
import { itemsOn, unscheduled, isRepeating, isDone } from '../lib/schedule.js';
import { addDays, formatDay, toKey } from '../lib/dates.js';
import { weekOf, monthGrid, addMonths, monthTitle, dayTitle, weekTitle, summarize, daySlots } from '../lib/calendar.js';
import { itemRow, section } from './common.js';
import { editItem, exportItems } from './editor.js';
import { exportable } from '../lib/ics.js';
import { eventsOn } from '../lib/gsync.js';
import { calendarEvents, eventsRange } from '../google.js';
import { eventRow } from './google.js';

// La vista elegida y si se ve lo diario se recuerdan en este dispositivo.
const PREFS = 'ancla.agenda';
const prefs = (() => { try { return JSON.parse(localStorage.getItem(PREFS) || '{}'); } catch { return {}; } })();
const remember = () => { try { localStorage.setItem(PREFS, JSON.stringify({ view, daily: showDaily })); } catch { /* sin espacio */ } };

const VIEWS = [['mes', 'Mes'], ['semana', 'Semana'], ['dia', 'Día'], ['lista', 'Lista']];
const LETTERS = ['L', 'M', 'X', 'J', 'V', 'S', 'D'];
const STEP = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
// Lo que se repite a diario llenaría todos los días: se oculta salvo que lo pidas.
const DAILY = ['daily', 'weekdays'];

let tab = 'calendar';
let view = VIEWS.some(([id]) => id === prefs.view) ? prefs.view : 'mes';
let showDaily = !!prefs.daily;
let selected = null; // día elegido; si no hay ninguno, hoy
let query = '';

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

function entriesOn(date) {
  const all = itemsOn(state.items, date);
  const items = showDaily ? all : all.filter((i) => !DAILY.includes(i.repeat));
  return { items, events: eventsOn(calendarEvents(), date), hidden: all.length - items.length };
}

function rowFor(date) {
  const e = entriesOn(date);
  return { date, e, items: e.items.length, events: e.events.length, done: e.items.filter((i) => isDone(i, date)).length };
}

const describe = (row) => (row.items + row.events
  ? `${plural(row.items + row.events, 'cosa', 'cosas')}${row.done ? `, ${row.done} ${row.done === 1 ? 'hecha' : 'hechas'}` : ''}`
  : 'nada programado');

// Se redibuja al momento, así que el foco se puede devolver enseguida y no se pierde ninguna tecla.
const focusDay = (date) => document.querySelector(`[data-date="${date}"]`)?.focus();

function add(date) { editItem(newItem({ date })); }

// ---------- Piezas comunes ----------

function viewSwitch(rerender) {
  return h('div', { class: 'cal-views', role: 'group', 'aria-label': 'Vista del calendario' },
    VIEWS.map(([id, label]) => button(label, () => { view = id; remember(); rerender(); },
      view === id ? 'chip on' : 'chip', { 'aria-pressed': String(view === id) })));
}

const dailyToggle = (rerender) => h('label', { class: 'chip-check' },
  h('input', { type: 'checkbox', checked: showDaily, onchange: (e) => { showDaily = e.target.checked; remember(); rerender(); } }),
  'Incluir lo que se repite a diario');

function navBar(rerender, title, unit, move, covers) {
  const key = today();
  return h('div', { class: 'cal-nav' },
    button(icon('prev'), () => { selected = move(-1); rerender(); }, 'square', { 'aria-label': `${unit} anterior` }),
    h('h2', { 'aria-live': 'polite' }, title),
    button(icon('next'), () => { selected = move(1); rerender(); }, 'square', { 'aria-label': `${unit} siguiente` }),
    !covers(key) && button('Hoy', () => { selected = key; rerender(); }, 'ghost'));
}

function stats(s, label) {
  const tiles = [
    [String(s.total), s.total === 1 ? 'cosa en total' : 'cosas en total'],
    [`${s.done}/${s.items}`, 'tareas hechas'],
    [String(s.empty), s.empty === 1 ? 'día sin nada' : 'días sin nada'],
  ];
  const notes = [
    s.events > 0 && `Incluye ${plural(s.events, 'cita', 'citas')} de Google Calendar.`,
    s.busiest && `Día con más cosas: ${dayTitle(s.busiest.date)} (${s.busiest.total}).`,
  ].filter(Boolean);
  return h('section', { class: 'cal-summary', 'aria-label': label },
    h('ul', { class: 'cal-stats' }, tiles.map(([value, text]) => h('li', null, h('strong', null, value), text))),
    notes.map((text) => h('p', { class: 'hint' }, text)));
}

// Aviso si el periodo se sale de las fechas de las que se han traído citas de Google.
function rangeNote(first, last) {
  const range = eventsRange();
  if (!range || (first >= range[0] && last < range[1])) return null;
  return h('p', { class: 'hint' }, 'Las citas de Google Calendar solo se cargan para este mes y el siguiente.');
}

const hiddenNote = (n, when = '') => h('p', { class: 'hint' },
  `${plural(n, 'cosa diaria oculta', 'cosas diarias ocultas')}${when}. Para ${n === 1 ? 'verla' : 'verlas'}, marca abajo «Incluir lo que se repite a diario».`);

function entryLists(e, date, note = true) {
  return [
    e.items.length > 0 && h('ul', { class: 'items' }, e.items.map((i) => itemRow(i, date))),
    e.events.length > 0 && h('ul', { class: 'items' }, e.events.map(eventRow)),
    !e.items.length && !e.events.length && h('p', { class: 'cal-none' }, 'Nada programado.'),
    note && e.hidden > 0 && hiddenNote(e.hidden),
  ];
}

// ---------- Mes ----------

function monthView(rerender) {
  const key = today();
  const sel = selected || key;
  const month = sel.slice(0, 7);
  const grid = monthGrid(sel);
  const inMonth = [];
  const weeks = grid.map((week) => h('div', { class: 'cal-week' }, week.map((date) => {
    const row = rowFor(date);
    if (date.slice(0, 7) === month) inMonth.push(row);
    const total = row.items + row.events;
    const allDone = row.items > 0 && row.done === row.items && row.events === 0;
    const classes = ['cal-day', date.slice(0, 7) !== month && 'out', date === key && 'today', date === sel && 'sel'].filter(Boolean).join(' ');
    return h('button', {
      type: 'button', class: classes, 'data-date': date, tabindex: date === sel ? '0' : '-1',
      'aria-pressed': String(date === sel), 'aria-current': date === key ? 'date' : null,
      'aria-label': `${dayTitle(date)}: ${describe(row)}`,
      onclick: () => { selected = date; rerender(); focusDay(date); },
    },
    h('span', { class: 'cal-num', 'aria-hidden': 'true' }, String(Number(date.slice(8)))),
    total > 0 && h('span', { class: `cal-count ${allDone ? 'all-done' : ''}`, 'aria-hidden': 'true' }, allDone ? `✓${total}` : String(total)));
  })));
  // Con las flechas se cambia de día y el foco le sigue.
  const onkeydown = (event) => {
    const step = STEP[event.key];
    if (!step) return;
    event.preventDefault();
    selected = addDays(sel, step);
    rerender();
    focusDay(selected);
  };
  const flat = grid.flat();
  return [
    navBar(rerender, monthTitle(sel), 'Mes', (d) => addMonths(sel, d), (k) => k.slice(0, 7) === month),
    h('div', { class: 'cal-month', onkeydown },
      h('div', { class: 'cal-week cal-weekdays', 'aria-hidden': 'true' }, LETTERS.map((l) => h('span', null, l))),
      weeks),
    rangeNote(flat[0], flat[flat.length - 1]),
    stats(summarize(inMonth), 'Resumen del mes'),
    h('section', { class: 'cal-selected', 'aria-label': dayTitle(sel) },
      h('div', { class: 'cal-day-head' },
        h('h3', null, `${dayTitle(sel)}${sel === key ? ' · Hoy' : ''}`),
        h('div', { class: 'row' },
          button('Ver el día', () => { view = 'dia'; remember(); rerender(); }, 'ghost'),
          button(icon('plus'), () => add(sel), 'square', { 'aria-label': `Añadir el ${dayTitle(sel)}` }))),
      entryLists(rowFor(sel).e, sel)),
  ];
}

// ---------- Semana ----------

function weekView(rerender) {
  const key = today();
  const sel = selected || key;
  const week = weekOf(sel);
  const rows = week.map(rowFor);
  const most = Math.max(1, ...rows.map((r) => r.items + r.events));
  // Barras de carga: cada una lleva a su día.
  const load = h('div', { class: 'cal-load', role: 'group', 'aria-label': 'Carga de la semana' }, rows.map((row, n) => {
    const total = row.items + row.events;
    const bar = h('span', { class: 'cal-bar' });
    bar.style.height = `${Math.max(3, Math.round((total / most) * 56))}px`;
    return h('button', {
      type: 'button', class: `cal-col ${row.date === key ? 'today' : ''}`,
      'aria-label': `${dayTitle(row.date)}: ${describe(row)}. Ver el día`,
      onclick: () => { selected = row.date; view = 'dia'; remember(); rerender(); },
    }, h('span', { class: 'cal-col-n', 'aria-hidden': 'true' }, String(total)), bar, h('span', { class: 'cal-col-d', 'aria-hidden': 'true' }, LETTERS[n]));
  }));
  const hidden = rows.reduce((sum, row) => sum + row.e.hidden, 0);
  return [
    navBar(rerender, weekTitle(week), 'Semana', (d) => addDays(sel, d * 7), (k) => week.includes(k)),
    load,
    rangeNote(week[0], week[6]),
    stats(summarize(rows), 'Resumen de la semana'),
    hidden > 0 && hiddenNote(hidden, ' esta semana'),
    rows.map((row) => h('section', { class: `cal-row ${row.date === key ? 'today' : ''}`, 'aria-label': dayTitle(row.date) },
      h('div', { class: 'cal-day-head' },
        h('h3', null, `${dayTitle(row.date)}${row.date === key ? ' · Hoy' : ''}`),
        button(icon('plus'), () => add(row.date), 'square', { 'aria-label': `Añadir el ${dayTitle(row.date)}` })),
      entryLists(row.e, row.date, false))),
  ];
}

// ---------- Día ----------

const hh = (hour) => `${String(hour).padStart(2, '0')}:00`;

function dayView(rerender) {
  const key = today();
  const date = selected || key;
  const row = rowFor(date);
  const entries = [
    ...row.e.items.map((i) => ({ time: i.time, node: itemRow(i, date) })),
    ...row.e.events.map((e) => ({ time: e.time, node: eventRow(e) })),
  ];
  const nowHour = date === key ? new Date().getHours() : null;
  const { untimed, slots } = daySlots(entries, { mark: nowHour });
  return [
    navBar(rerender, `${dayTitle(date)}${date === key ? ' · Hoy' : ''}`, 'Día', (d) => addDays(date, d), (k) => k === date),
    rangeNote(date, date),
    h('div', { class: 'row' },
      h('p', { class: 'hint grow' }, row.items + row.events ? describe(row) : 'Día despejado.'),
      button([icon('plus'), 'Añadir'], () => add(date))),
    untimed.length > 0 && h('section', { class: 'cal-untimed', 'aria-label': 'Sin hora' },
      h('p', { class: 'eyebrow' }, 'Sin hora'),
      h('ul', { class: 'items' }, untimed.map((e) => e.node))),
    h('div', { class: 'cal-timeline' }, slots.map((slot) => ('from' in slot
      ? h('div', { class: 'cal-slot gap' }, h('span', { class: 'cal-hour' }, hh(slot.from)), h('p', null, `Nada hasta las ${hh(slot.to)}`))
      : h('div', { class: `cal-slot ${slot.hour === nowHour ? 'now' : ''}` },
        h('span', { class: 'cal-hour' }, hh(slot.hour)),
        slot.entries.length
          ? h('ul', { class: 'items' }, slot.entries.map((e) => e.node))
          : h('p', null, 'Ahora · nada programado'))))),
    row.e.hidden > 0 && hiddenNote(row.e.hidden),
  ];
}

// ---------- Lista (los próximos 30 días) ----------

function listView() {
  const key = today();
  const days = Array.from({ length: 30 }, (_, n) => addDays(key, n))
    // Lo que se repite a diario solo se muestra hoy y mañana para no tapar lo demás.
    .map((d, n) => [d, itemsOn(state.items, d).filter((i) => n < 2 || !DAILY.includes(i.repeat)), eventsOn(calendarEvents(), d)])
    .filter(([, list, events]) => list.length || events.length);
  return days.length ? days.map(([d, list, events]) => section(formatDay(d, key),
    list.length > 0 && h('ul', { class: 'items' }, list.map((i) => itemRow(i, d))),
    events.length > 0 && h('ul', { class: 'items' }, events.map(eventRow))))
    : empty('No hay nada programado en los próximos 30 días.');
}

// ---------- Pantalla ----------

export function renderAgenda(rerender) {
  const key = today();
  const tabs = [['calendar', 'Calendario'], ['inbox', 'Sin fecha'], ['all', 'Buscar']];
  const head = h('div', { class: 'tabs', role: 'tablist' }, tabs.map(([id, label]) =>
    button(label, () => { tab = id; rerender(); }, tab === id ? 'chip on' : 'chip', { role: 'tab', 'aria-selected': String(tab === id) })));
  let body;
  if (tab === 'calendar') {
    const views = { mes: monthView, semana: weekView, dia: dayView, lista: listView };
    body = [viewSwitch(rerender), views[view](rerender)];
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
  const onCalendar = tab === 'calendar' && view !== 'lista';
  return [
    h('h1', null, 'Agenda'),
    head,
    body,
    // Las acciones van al final para que el calendario se vea nada más entrar.
    h('div', { class: 'agenda-foot' },
      onCalendar && dailyToggle(rerender),
      h('div', { class: 'row' },
        button('+ Nuevo con detalles', () => editItem(newItem(onCalendar && selected ? { date: selected } : {})), 'primary'),
        (list.length > 0 || state.routines.some((r) => r.time)) && button('📲 Exportar todo al calendario', () => exportItems(list, state.routines)))),
  ];
}
