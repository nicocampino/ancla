import { state, commit, removeFrom, replaceAll, saveItem, newItem, uid, today } from '../store.js';
import { h, button, field, empty, toast, download } from '../dom.js';
import { carriedOver, unscheduled, itemsOn } from '../lib/schedule.js';
import { addDays, formatDay, toTime, toKey } from '../lib/dates.js';
import { exportable } from '../lib/ics.js';
import { exportItems } from './editor.js';
import { section } from './common.js';
import { enableAlerts } from './today.js';
import { notificationsState } from '../alarms.js';
import { openAssistant, canListen } from '../voice.js';
import { HELP } from '../lib/assistant.js';
import { cleanName } from '../lib/greeting.js';
import { handsfreeSettings } from '../handsfree.js';

const MENU = [
  ['#/asistente', '🎙️ Asistente de voz', 'Apunta, mueve y ajusta avisos hablando'],
  ['#/voz', '🔧 Configurar voz', 'Da permiso al micrófono y prueba que te oye'],
  ['#/google', '🔗 Google', 'Calendar, copia en Drive y correos importantes'],
  ['#/jarvis', '🧠 IA local (OpenJarvis)', 'Ayuda al asistente cuando no entiende algo'],
  ['#/listas', '🎒 Listas antes de salir', 'Repasa lo que no puedes dejarte'],
  ['#/donde', '🔍 ¿Dónde lo dejé?', 'Apunta dónde guardas las cosas'],
  ['#/planes', '🧭 Planes «si… entonces»', 'Decide ahora lo que harás después'],
  ['#/revision', '🗓️ Revisión semanal', 'Ordena y prepara la semana'],
  ['#/guia', '📚 Guía sobre el TDAH', 'Entiende qué te pasa y qué ayuda'],
  ['#/ajustes', '⚙️ Avisos y datos', 'Notificaciones, sonido y copias de seguridad'],
];

const back = () => h('p', null, h('a', { href: '#/mas' }, '← Más'));

export const renderMore = () => [h('h1', null, 'Más'),
  h('ul', { class: 'items' }, MENU.map(([href, title, text]) => h('li', { class: 'item' }, h('a', { class: 'card-link', href }, h('strong', null, title), h('small', null, text)))))];

function adder(id, placeholder, onAdd) {
  const input = h('input', { id, placeholder, maxlength: 150 });
  return h('form', { class: 'park', onsubmit: (e) => { e.preventDefault(); const v = input.value.trim(); if (v) { input.value = ''; onAdd(v); } } }, input, h('button', { type: 'submit' }, 'Añadir'));
}

export function renderAssistantHelp(rerender) {
  return [back(), h('h1', null, 'Asistente de voz'),
    h('p', null, 'Háblale en español: te responde en voz alta (en inglés, salvo que le pidas español) y cada cambio se puede deshacer.'),
    handsfreeSettings(rerender),
    button('🎙️ Hablar ahora', () => openAssistant(), 'primary large wide', { 'data-voice': '' }),
    h('p', null, '¿No te oye? ', h('a', { href: '#/voz' }, 'Configurar voz: permisos y prueba del micrófono'), '.'),
    !canListen() && h('p', { class: 'warn' }, 'Este navegador no deja escuchar directamente. El asistente abrirá un campo de texto: toca el micrófono del teclado para dictar.'),
    section('Ejemplos', h('ul', null, HELP.map((text) => h('li', null, `«${text}»`)))),
    section('Bueno saber',
      h('ul', null,
        h('li', null, 'Si no dices la fecha, lo apunta sin fecha. Si dices solo la hora, lo pone hoy o mañana.'),
        h('li', null, '«Lo», «la» o «eso» se refieren a lo último de lo que hablaste: «muévelo a las 8».'),
        h('li', null, 'Para borrar siempre te pide confirmación.'),
        h('li', null, 'El reconocimiento de voz lo hace el sistema de tu teléfono (en iPhone, Apple). KYRO interpreta las órdenes en el propio dispositivo, sin enviarlas a ningún servidor.')))];
}

export function renderLists() {
  return [back(), h('h1', null, 'Listas'),
    h('p', { class: 'hint' }, 'Truco: deja una copia en papel junto a la puerta.'),
    state.checklists.map((list) => {
      const all = list.items.length > 0 && list.items.every((i) => i.checked);
      const find = (s) => s.checklists.find((c) => c.id === list.id);
      return section(list.name,
        all && h('p', { class: 'ok' }, '✅ Todo listo.'),
        h('ul', { class: 'items' }, list.items.map((entry) => h('li', { class: 'item' },
          h('label', { class: 'next-step grow' },
            h('input', { type: 'checkbox', class: 'check', checked: entry.checked, onchange: (e) => commit((s) => { find(s).items.find((i) => i.id === entry.id).checked = e.target.checked; }) }),
            entry.text),
          button('✕', () => commit((s) => { find(s).items = find(s).items.filter((i) => i.id !== entry.id); }), 'icon', { 'aria-label': `Quitar ${entry.text}` })))),
        adder(`add-${list.id}`, 'Añadir a la lista', (text) => commit((s) => { find(s).items.push({ id: uid(), text, checked: false }); })),
        h('div', { class: 'row' },
          button('↺ Desmarcar todo', () => commit((s) => { find(s).items.forEach((i) => { i.checked = false; }); }), 'primary'),
          button('Borrar lista', () => { const undo = removeFrom('checklists', list.id); toast('Lista eliminada', 'Deshacer', undo); }, 'ghost')));
    }),
    section('Nueva lista', adder('new-list', 'Ej.: Gimnasio, Trabajo, Viaje', (name) => commit((s) => { s.checklists.push({ id: uid(), name, items: [] }); })))];
}

let placeQuery = '';
export function renderPlaces() {
  const thing = h('input', { id: 'thing', placeholder: 'Pasaporte', maxlength: 100, required: true });
  const place = h('input', { id: 'place', placeholder: 'Cajón azul del escritorio', maxlength: 200, required: true });
  const results = h('ul', { class: 'items' });
  const norm = (s) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const draw = () => {
    const found = state.places.filter((p) => norm(`${p.thing} ${p.place}`).includes(norm(placeQuery)));
    results.replaceChildren(...(found.length ? found.map((p) => h('li', { class: 'item' },
      h('div', { class: 'item-body' }, h('strong', null, p.thing), h('span', null, p.place), h('small', null, `Anotado ${formatDay(toKey(new Date(p.at)), today()).toLowerCase()} a las ${toTime(new Date(p.at))}`)),
      button('✕', () => { const undo = removeFrom('places', p.id); toast('Eliminado', 'Deshacer', undo); }, 'icon', { 'aria-label': `Eliminar ${p.thing}` }))) : [empty('Nada anotado todavía.')]));
  };
  draw();
  return [back(), h('h1', null, '¿Dónde lo dejé?'),
    h('p', { class: 'warn' }, 'No anotes contraseñas, códigos ni dónde guardas objetos de mucho valor: los datos no van cifrados.'),
    h('form', {
      onsubmit: (e) => {
        e.preventDefault();
        const name = thing.value.trim();
        const where = place.value.trim();
        if (!name || !where) return;
        thing.value = ''; place.value = '';
        commit((s) => { s.places = [{ id: uid(), thing: name, place: where, at: Date.now() }, ...s.places.filter((p) => norm(p.thing) !== norm(name))]; });
        toast('Anotado');
      },
    }, field('Cosa', thing), field('Dónde está', place), h('button', { type: 'submit', class: 'primary' }, 'Guardar')),
    h('input', { type: 'search', id: 'place-search', placeholder: 'Buscar', value: placeQuery, oninput: (e) => { placeQuery = e.target.value; draw(); } }),
    results];
}

export function renderPlans() {
  const when = h('input', { id: 'when', placeholder: 'llegue a casa', maxlength: 150, required: true });
  const then = h('input', { id: 'then', placeholder: 'dejo las llaves en el cuenco', maxlength: 150, required: true });
  return [back(), h('h1', null, 'Planes «si… entonces»'),
    h('p', { class: 'hint' }, 'Une una acción a una situación concreta que seguro va a ocurrir. Léelo en voz alta e imagínate haciéndolo.'),
    h('form', {
      onsubmit: (e) => {
        e.preventDefault();
        const w = when.value.trim();
        const t = then.value.trim();
        if (!w || !t) return;
        when.value = ''; then.value = '';
        commit((s) => { s.plans.push({ id: uid(), when: w, then: t }); });
      },
    }, field('Cuando…', when), field('entonces…', then), h('button', { type: 'submit', class: 'primary' }, 'Guardar plan')),
    state.plans.length ? h('ul', { class: 'items' }, state.plans.map((p) => h('li', { class: 'item' },
      h('div', { class: 'item-body' }, h('span', null, h('strong', null, 'Cuando '), p.when, h('strong', null, ', entonces '), p.then, '.')),
      button('✕', () => { const undo = removeFrom('plans', p.id); toast('Plan eliminado', 'Deshacer', undo); }, 'icon', { 'aria-label': 'Eliminar plan' }))))
      : empty('Empieza con uno solo, para lo que más se te olvide.')];
}

export function renderReview() {
  const key = today();
  const inbox = unscheduled(state.items).length;
  const carried = carriedOver(state.items, key).length;
  const week = Array.from({ length: 7 }, (_, n) => itemsOn(state.items, addDays(key, n + 1)).filter((i) => !['daily', 'weekdays'].includes(i.repeat)).length).reduce((a, b) => a + b, 0);
  const step = (title, text, href, label) => h('li', null, h('strong', null, title), h('p', null, text), href && h('a', { href }, label));
  const hasWeekly = state.items.some((i) => i.title === 'Revisión semanal' && i.repeat === 'weekly');
  return [back(), h('h1', null, 'Revisión semanal'),
    h('p', { class: 'hint' }, state.lastReview ? `Última: ${formatDay(toKey(new Date(state.lastReview)), key).toLowerCase()}.` : 'Tu primera revisión.'),
    h('ol', { class: 'steps-help' },
      step('Vacía la cabeza', 'Apunta con la barra de abajo todo lo que te ronde. Mira también papeles, mensajes y fotos.'),
      step('Ordena lo que no tiene fecha', `Hay ${inbox}. Pon fecha, déjalo para algún día o bórralo.`, '#/agenda', 'Abrir agenda'),
      step('Resuelve lo atrasado', `Hay ${carried}.`, '#/hoy', 'Abrir Hoy'),
      step('Mira los próximos 7 días', `${week} cosas, sin contar las diarias. ¿Falta alguna cita? ¿Necesita trayecto o preparación?`, '#/agenda', 'Ver semana'),
      step('Ajusta, sin castigarte', '¿Qué aviso ignoraste? Cámbiale la hora o hazlo más pequeño.', '#/rutinas', 'Revisar rutinas'),
      step('Pon las alarmas en el teléfono', 'Exporta lo importante para que suene con la app cerrada.')),
    h('div', { class: 'row' },
      button('✓ Revisión completada', () => { commit((s) => { s.lastReview = Date.now(); }); toast('Buen trabajo.'); location.hash = '#/hoy'; }, 'primary'),
      button('📲 Exportar al calendario', () => exportItems(exportable(state.items, key), state.routines)),
      !hasWeekly && button('Recordármela cada domingo', () => {
        let day = key;
        while (new Date(`${day}T12:00`).getDay() !== 0) day = addDays(day, 1);
        saveItem(newItem({ title: 'Revisión semanal', date: day, time: '18:00', repeat: 'weekly', alerts: [] }));
        toast('Creada para los domingos a las 18:00.');
      }))];
}

export function renderSettings() {
  const status = { granted: 'activadas ✅', denied: 'bloqueadas en el navegador', default: 'sin activar', unsupported: 'no disponibles aquí' }[notificationsState()];
  const file = h('input', {
    type: 'file', accept: 'application/json,.json',
    onchange: async (e) => {
      const chosen = e.target.files[0];
      if (!chosen) return;
      try {
        const data = JSON.parse(await chosen.text());
        if (confirm('Esto REEMPLAZA todos los datos actuales por los de la copia. ¿Continuar?')) { replaceAll(data); toast('Copia restaurada.'); }
      } catch (error) {
        toast(error instanceof SyntaxError ? 'El archivo no es una copia válida.' : error.message);
      }
      e.target.value = '';
    },
  });
  const defaultsBox = [[1440, '1 día antes'], [60, '1 hora antes'], [30, '30 min antes'], [10, '10 min antes']].map(([m, label]) => h('label', { class: 'chip-check' },
    h('input', { type: 'checkbox', checked: state.settings.defaultAlerts.includes(m), onchange: (e) => commit((s) => { const set = new Set(s.settings.defaultAlerts); if (e.target.checked) set.add(m); else set.delete(m); s.settings.defaultAlerts = [...set].sort((a, b) => b - a); }) }), label));
  return [back(), h('h1', null, 'Avisos y datos'),
    section('Avisos',
      h('p', { class: 'warn' }, 'KYRO solo puede avisar mientras está abierta. Con la app cerrada o el teléfono suspendido, no garantiza ningún aviso. Para lo importante usa el calendario del teléfono y haz una prueba antes de confiar en él.'),
      h('p', null, `Notificaciones: ${status}.`),
      h('div', { class: 'row' }, button('Activar y probar sonido', enableAlerts, 'primary')),
      h('label', { class: 'next-step' }, h('input', { type: 'checkbox', checked: state.settings.sound, onchange: (e) => commit((s) => { s.settings.sound = e.target.checked; }) }), 'Sonido'),
      h('label', { class: 'next-step' }, h('input', { type: 'checkbox', checked: state.settings.voiceReplies, onchange: (e) => commit((s) => { s.settings.voiceReplies = e.target.checked; }) }), 'El asistente responde en voz alta'),
      h('fieldset', null, h('legend', null, 'Avisos por defecto al apuntar con hora'), h('div', { class: 'row' }, defaultsBox)),
      h('p', { class: 'hint' }, 'Si exportas dos veces lo mismo, revisa que tu calendario no lo duplique. Lo que cambies o borres en KYRO no se actualiza solo en el calendario.')),
    section('Saludo del asistente',
      h('label', { class: 'next-step' }, h('input', { type: 'checkbox', checked: state.settings.greet !== false, onchange: (e) => commit((s) => { s.settings.greet = e.target.checked; }) }), 'Saludarme al abrir la app'),
      h('label', { class: 'next-step' }, h('input', { type: 'checkbox', checked: state.settings.greetAloud !== false, disabled: state.settings.greet === false, onchange: (e) => commit((s) => { s.settings.greetAloud = e.target.checked; }) }), 'Decirlo en voz alta'),
      h('p', { class: 'hint' }, 'El navegador no deja hablar a una web hasta que la tocas, así que lo dice con tu primer toque. Si ese toque es el micrófono, no lo dice para no taparte.'),
      field('Cómo quieres que te llame', h('input', {
        id: 'greet-name', maxlength: 30, autocomplete: 'given-name', value: state.settings.name || '', placeholder: 'Opcional',
        onchange: (e) => commit((s) => { s.settings.name = cleanName(e.target.value); }),
      }), 'Se guarda solo en este dispositivo y en tus copias.')),
    section('Tus datos',
      h('p', null, 'Se guardan solo en este navegador, sin cuenta ni servidor. Si borras los datos del navegador, se pierden: guarda copias.'),
      h('p', { class: 'hint' }, state.lastBackup ? `Última copia: ${formatDay(toKey(new Date(state.lastBackup)), today()).toLowerCase()}.` : 'Aún no has guardado ninguna copia.'),
      h('div', { class: 'row' }, button('⬇ Guardar copia', () => {
        commit((s) => { s.lastBackup = Date.now(); });
        download(`ancla-copia-${today()}.json`, JSON.stringify(state, null, 2), 'application/json');
      }, 'primary')),
      field('Restaurar una copia', file))];
}
