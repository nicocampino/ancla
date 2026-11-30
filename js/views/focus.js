import { state, commit, saveItem, newItem, uid, today } from '../store.js';
import { h, button, field, toast, icon } from '../dom.js';
import { timeFactor, isDone, isRepeating } from '../lib/schedule.js';
import { formatDuration } from '../lib/dates.js';
import { chime, notify, unlockAudio } from '../alarms.js';
import { toggleItem, section } from './common.js';

const elapsed = (f) => (f.pausedAt || Date.now()) - f.startedAt - f.pausedTotal;

export function startFocus(title, minutes, itemId) {
  unlockAudio();
  commit((s) => { s.focus = { title: title || 'Enfoque', estimate: minutes, planned: minutes, itemId, startedAt: Date.now(), pausedAt: null, pausedTotal: 0, rang: false }; });
}

function finish(completed) {
  const f = state.focus;
  const actual = Math.max(1, Math.round(elapsed(f) / 60000));
  commit((s) => {
    // Solo las tareas terminadas sirven para comparar cálculo y realidad.
    if (completed) s.timeLog = [...s.timeLog, { id: uid(), title: f.title, estimate: f.estimate, actual, at: Date.now() }].slice(-50);
    s.focus = null;
  });
  const item = state.items.find((i) => i.id === f.itemId);
  if (completed && item) {
    const key = isRepeating(item) || !item.date ? today() : item.date;
    if (!isDone(item, key)) toggleItem(item, key, true);
  }
  toast(completed ? `Calculaste ${formatDuration(f.estimate)} y tardaste ${formatDuration(actual)}.` : `Avanzaste ${formatDuration(actual)}. Cuenta.`);
}

// Se llama cada segundo desde la app: actualiza el reloj sin redibujar la pantalla.
export function tickFocus() {
  const f = state.focus;
  if (!f) return;
  const total = f.planned * 60000;
  const remaining = total - elapsed(f);
  if (remaining <= 0 && !f.rang && !f.pausedAt) {
    commit((s) => { s.focus.rang = true; });
    chime();
    navigator.vibrate?.([300, 150, 300]);
    notify('Se acabó el tiempo', f.title, 'focus');
  }
  const disk = document.getElementById('disk');
  if (!disk) return;
  const fraction = Math.max(0, Math.min(1, remaining / total));
  disk.style.setProperty('--left', `${fraction * 360}deg`);
  disk.classList.toggle('over', remaining <= 0);
  const abs = Math.abs(Math.ceil(remaining / 1000));
  document.getElementById('disk-time').textContent = `${remaining <= 0 ? '+' : ''}${Math.floor(abs / 60)}:${String(abs % 60).padStart(2, '0')}`;
}

function running(f) {
  const park = h('input', { id: 'park', placeholder: '¿Se te cruzó otra cosa? Apúntala aquí', maxlength: 200 });
  return [
    h('h1', null, f.title),
    h('div', { id: 'disk', class: 'disk', role: 'timer', 'aria-label': 'Tiempo restante' }, h('span', { id: 'disk-time' }, '')),
    h('div', { class: 'row center' },
      button(f.pausedAt ? [icon('play'), 'Seguir'] : [icon('pause'), 'Pausa'], () => commit((s) => {
        if (s.focus.pausedAt) { s.focus.pausedTotal += Date.now() - s.focus.pausedAt; s.focus.pausedAt = null; }
        else s.focus.pausedAt = Date.now();
      })),
      button('+5 min', () => commit((s) => {
        // Si ya se pasó, los 5 minutos cuentan desde ahora.
        s.focus.planned = Math.max(s.focus.planned, elapsed(s.focus) / 60000) + 5;
        s.focus.rang = false;
      })),
      button('✓ Terminé', () => finish(true), 'primary'),
      button('Parar sin terminar', () => finish(false), 'ghost')),
    h('form', {
      class: 'park',
      onsubmit: (e) => {
        e.preventDefault();
        if (!park.value.trim()) return;
        const text = park.value.trim();
        const title = text.charAt(0).toUpperCase() + text.slice(1);
        park.value = '';
        saveItem(newItem({ title }));
        toast('Aparcado en «Sin fecha». Vuelve a lo tuyo.');
      },
    }, park, h('button', { type: 'submit' }, 'Aparcar')),
  ];
}

export function renderFocus(rerender, itemId, minutes) {
  if (state.focus) return running(state.focus);
  const item = state.items.find((i) => i.id === itemId);
  const factor = timeFactor(state.timeLog);
  const title = h('input', { value: item?.title || '', placeholder: '¿En qué te vas a centrar?', maxlength: 200 });
  const length = h('input', { type: 'number', min: 1, max: 240, inputmode: 'numeric', value: Number(minutes) || item?.estimate || 15 });
  const advice = h('p', { class: 'hint', 'aria-live': 'polite' });
  const update = () => {
    advice.textContent = factor && factor >= 1.2 && length.value
      ? `Según tus registros, sueles tardar ${factor.toFixed(1)} veces lo que calculas. Reserva unos ${formatDuration(length.value * factor)}.` : '';
  };
  length.addEventListener('input', update);
  update();
  return [
    h('h1', null, 'Enfoque'),
    h('p', { class: 'hint' }, 'Un disco que se vacía hace visible el tiempo que queda.'),
    field('Tarea', title),
    field('Minutos que crees que necesitas', length),
    h('div', { class: 'row' }, [5, 10, 15, 25, 45].map((m) => button(`${m}`, () => { length.value = m; update(); }, 'chip'))),
    advice,
    button([icon('play'), 'Empezar'], () => startFocus(title.value.trim(), Math.min(240, Math.max(1, Number(length.value) || 15)), item?.id), 'primary large wide'),
    state.timeLog.length > 0 && section('Cálculo frente a realidad',
      h('ul', { class: 'items' }, state.timeLog.slice(-6).reverse().map((e) => h('li', { class: 'item' },
        h('div', { class: 'item-body' }, h('strong', null, e.title), h('small', null, `calculado ${formatDuration(e.estimate)} · real ${formatDuration(e.actual)}`)))))),
  ];
}
