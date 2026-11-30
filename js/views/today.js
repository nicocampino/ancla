import { state, commit, saveItem, priorityIds, today, uid } from '../store.js';
import { h, button, empty, openDialog, toast } from '../dom.js';
import { itemsOn, carriedOver, unscheduled, routineOn, isDone, alertsFor } from '../lib/schedule.js';
import { addDays, formatDuration, toTime, fromKey } from '../lib/dates.js';
import { eventsOn } from '../lib/gsync.js';
import { calendarEvents } from '../google.js';
import { eventRow, remoteBanner, reconnectBanner, mailCard } from './google.js';
import { itemRow, section } from './common.js';
import { notificationsState, unlockAudio, chime } from '../alarms.js';

export async function enableAlerts() {
  unlockAudio();
  if (notificationsState() === 'default') await Notification.requestPermission();
  setTimeout(chime, 100);
  const result = notificationsState();
  toast(result === 'granted' ? 'Avisos activados. Deberías haber oído un sonido.'
    : 'El navegador no permite notificaciones. La app seguirá avisando en pantalla mientras esté abierta.');
  commit(() => {});
}

function nowCard(key) {
  const now = Date.now();
  const next = itemsOn(state.items, key)
    .filter((i) => i.time && !isDone(i, key))
    .map((i) => ({ item: i, alerts: alertsFor(i, key) }))
    .map((x) => ({ ...x, start: x.alerts.find((a) => a.before === 0).at }))
    // También las citas de tu Google Calendar
    .concat(eventsOn(calendarEvents(), key).filter((e) => e.time)
      .map((e) => ({ item: { title: e.title, time: e.time, travel: 0, prep: 0 }, start: fromKey(key, e.time).getTime() })))
    .sort((a, b) => a.start - b.start)
    .find((x) => x.start > now - 15 * 60000);
  const date = new Date();
  const day = date.toLocaleDateString('es', { weekday: 'short', day: 'numeric', month: 'short' }).replace(/\./g, '');
  const top = h('div', { class: 'tide-top' },
    h('span', null, day.charAt(0).toUpperCase() + day.slice(1)),
    h('span', null, 'Ahora ', h('span', { id: 'clock' }, toTime(date))));
  if (!next) {
    return h('section', { class: 'tide', 'aria-label': 'Lo siguiente' }, top,
      h('p', { class: 'tide-label' }, 'Lo siguiente'),
      h('p', { class: 'tide-count quiet' }, 'Nada más con hora hoy'),
      h('p', { class: 'tide-sub' }, 'Buen momento para tus 3 de hoy.'));
  }
  const minutes = Math.ceil((next.start - now) / 60000);
  const leave = next.item.travel > 0 ? Math.ceil((next.start - next.item.travel * 60000 - now) / 60000) : null;
  const getReady = next.item.prep > 0 ? Math.ceil((next.start - ((next.item.travel || 0) + next.item.prep) * 60000 - now) / 60000) : null;
  const countdown = (m, label) => (m > 0 ? [`${label} en `, h('strong', null, formatDuration(m))] : [h('strong', null, `${label}: ya`)]);
  // 12 bloques de 5 minutos: se apagan a medida que se acerca la hora.
  const lit = minutes <= 0 ? 0 : Math.min(12, Math.ceil(minutes / 5));
  const count = minutes <= 0 ? ['Ahora']
    : minutes < 60 ? [String(minutes), h('small', null, ' min')]
      : [String(Math.floor(minutes / 60)), h('small', null, ' h '), minutes % 60 ? [String(minutes % 60), h('small', null, ' min')] : null];
  return h('section', { class: `tide ${minutes <= 15 || (leave !== null && leave <= 10) ? 'soon' : ''}`, 'aria-label': 'Lo siguiente' },
    top,
    h('p', { class: 'tide-label' }, minutes > 0 ? 'Lo siguiente en' : `Era a las ${next.item.time}`),
    h('p', { class: 'tide-count' }, count),
    h('div', { class: 'tide-blocks', role: 'img', 'aria-label': minutes > 0 ? `Quedan ${formatDuration(minutes)}` : 'Es la hora' },
      Array.from({ length: 12 }, (_, i) => h('span', { class: i >= 12 - lit ? 'on' : null }))),
    h('p', { class: 'tide-title' }, `${next.item.time} · ${next.item.title}`),
    getReady !== null && getReady > -next.item.prep && h('p', { class: 'tide-sub' }, countdown(getReady, 'Prepárate')),
    leave !== null && h('p', { class: 'tide-sub' }, countdown(leave, 'Sal')));
}

export function unstuck() {
  const key = today();
  const open = [...itemsOn(state.items, key), ...carriedOver(state.items, key), ...unscheduled(state.items)].filter((i) => !isDone(i, key));
  const first = open.find((i) => priorityIds(key).includes(i.id)) || open[0];
  openDialog('Estoy bloqueado', (close) => [
    h('p', null, 'Es normal. No hace falta terminar nada: solo empezar muy pequeño.'),
    h('ol', { class: 'steps-help' },
      h('li', null, 'Elige una sola cosa. Si no sabes cuál, usa la que te propongo.'),
      h('li', null, 'Di en voz alta el primer gesto físico: «abro el documento», «cojo la bolsa».'),
      h('li', null, 'Pon 5 minutos. Al terminar puedes parar sin culpa.'),
      h('li', null, 'Si ayuda, pide a alguien que esté a tu lado o en videollamada mientras trabajas.')),
    first
      ? h('div', { class: 'suggestion' },
        h('p', { class: 'eyebrow' }, 'Propuesta'),
        h('p', { class: 'now-title' }, first.title),
        first.steps.find((s) => !s.done) && h('p', null, `Primer paso: ${first.steps.find((s) => !s.done).text}`),
        button('Empezar 5 minutos', () => { close(); location.hash = `#/enfoque/${first.id}/5`; }, 'primary'))
      : button('Abrir temporizador de 5 minutos', () => { close(); location.hash = '#/enfoque//5'; }, 'primary'),
  ]);
}

function welcome() {
  return h('section', { class: 'block welcome' },
    h('h2', null, 'Bienvenido a Ancla'),
    h('p', null, 'La idea es sencilla: no lo guardes en la cabeza. Escríbelo abajo en cuanto aparezca, aunque esté a medias.'),
    h('p', null, 'Prueba: «llamar al dentista mañana a las 10».'),
    h('p', { class: 'warn' }, 'Importante: los avisos de esta app solo suenan mientras está abierta. Para lo que no puedes olvidar, usa «📲 Al calendario del teléfono».'),
    h('div', { class: 'row' },
      button('Activar avisos', enableAlerts, 'primary'),
      button('Crear una rutina', () => { location.hash = '#/rutinas'; }),
      button('Entendido', () => commit((s) => { s.settings.welcomed = true; }), 'ghost')));
}

export function renderToday() {
  const key = today();
  const todays = itemsOn(state.items, key);
  const carried = carriedOver(state.items, key);
  const priorities = priorityIds(key).map((id) => state.items.find((i) => i.id === id)).filter(Boolean);
  const rest = todays.filter((i) => !priorityIds(key).includes(i.id));
  const pending = rest.filter((i) => !isDone(i, key));
  const finished = rest.filter((i) => isDone(i, key));
  const inbox = unscheduled(state.items).filter((i) => !priorityIds(key).includes(i.id));
  const routines = state.routines.filter((r) => routineOn(r, key)).sort((a, b) => (a.time || '99').localeCompare(b.time || '99'));
  const reviewDue = state.items.length > 3 && (!state.lastReview || Date.now() - state.lastReview > 7 * 86400000);
  const move = (item, date) => saveItem({ ...item, date, time: date ? item.time : null });
  const gToday = eventsOn(calendarEvents(), key);

  return [
    nowCard(key),
    !state.settings.welcomed && welcome(),
    remoteBanner(),
    reconnectBanner(),
    section('Tus 3 de hoy',
      priorities.length ? h('ul', { class: 'items' }, priorities.map((i) => itemRow(i, key, { star: true })))
        : empty('Toca ☆ en hasta 3 cosas. Si hoy solo haces esas, está bien.'),
      button('Estoy bloqueado', unstuck, 'stuck')),
    mailCard(),
    carried.length > 0 && section(`Quedó pendiente (${carried.length})`,
      h('p', { class: 'hint' }, 'No pasa nada. Decide qué hacer con cada una.'),
      h('ul', { class: 'items' }, carried.map((i) => itemRow(i, key, {
        star: true,
        extra: h('div', { class: 'row' },
          button('Hoy', () => move(i, key), 'chip'),
          button('Mañana', () => move(i, addDays(key, 1)), 'chip'),
          button('Algún día', () => move(i, null), 'chip')),
      })))),
    section('Resto del día',
      pending.length ? h('ul', { class: 'items' }, pending.map((i) => itemRow(i, key, { star: true }))) : empty('Nada más por ahora.'),
      finished.length > 0 && h('details', null, h('summary', null, `Hecho hoy (${finished.length})`),
        h('ul', { class: 'items' }, finished.map((i) => itemRow(i, key))))),
    gToday.length > 0 && section('En tu Google Calendar', h('ul', { class: 'items' }, gToday.map(eventRow))),
    routines.length > 0 && section('Rutinas de hoy', h('ul', { class: 'items' }, routines.map((r) => {
      const count = (r.log[key] || []).filter((id) => r.steps.some((s) => s.id === id)).length;
      return h('li', { class: 'item' }, h('a', { class: 'card-link', href: `#/rutinas/${r.id}` },
        h('strong', null, r.name), h('small', null, `${r.time || 'sin hora'} · ${count}/${r.steps.length}`),
        h('progress', { max: r.steps.length || 1, value: count })));
    }))),
    inbox.length > 0 && section(null, h('details', null, h('summary', null, `Sin fecha (${inbox.length})`),
      h('ul', { class: 'items' }, inbox.map((i) => itemRow(i, key, { star: true }))))),
    reviewDue && section(null, h('a', { class: 'card-link', href: '#/revision' }, h('strong', null, 'Toca la revisión semanal'), h('small', null, 'Unos 10 minutos para vaciar la cabeza y preparar la semana.'))),
  ];
}
