import { state, saveRoutine, removeFrom, toggleRoutineStep, commit, uid, today } from '../store.js';
import { h, button, field, empty, openDialog, toast } from '../dom.js';
import { section } from './common.js';
import { exportItems } from './editor.js';

const DAY_LABELS = [[1, 'L'], [2, 'M'], [3, 'X'], [4, 'J'], [5, 'V'], [6, 'S'], [0, 'D']];
const TEMPLATES = [
  ['🌅 Mañana', '08:00', 'Beber agua (1)\nMedicación, si te la han recetado (1)\nDesayunar (15)\nMirar «Hoy» en Ancla y elegir mis 3 (3)\nRevisar lista «Antes de salir» (2)'],
  ['🌙 Antes de dormir', '22:00', 'Dejar llaves, cartera y bolsa en su sitio (3)\nPreparar la ropa de mañana (5)\nMirar la agenda de mañana (3)\nVaciar la cabeza: apuntar lo pendiente (5)\nPoner el teléfono a cargar lejos de la cama (1)'],
  ['🧹 Reinicio de 10 minutos', '19:00', 'Tirar basura visible (2)\nLlevar platos a la cocina (3)\nDevolver 5 cosas a su sitio (5)'],
];

const parseSteps = (text, old = []) => {
  const pool = [...old];
  return text.split('\n').map((l) => l.trim()).filter(Boolean).map((line) => {
    const m = line.match(/^(.*?)\s*\((\d{1,3})\)$/);
    const name = m ? m[1] : line;
    const i = pool.findIndex((s) => s.text === name);
    return { id: i >= 0 ? pool.splice(i, 1)[0].id : uid(), text: name, minutes: m ? Number(m[2]) : 0 };
  });
};
const stepsText = (steps) => steps.map((s) => (s.minutes ? `${s.text} (${s.minutes})` : s.text)).join('\n');

function editRoutine(routine) {
  const isNew = !state.routines.some((r) => r.id === routine.id);
  openDialog(isNew ? 'Nueva rutina' : 'Editar rutina', (close) => {
    const name = h('input', { value: routine.name, maxlength: 100 });
    const time = h('input', { type: 'time', value: routine.time || '' });
    const days = DAY_LABELS.map(([d, label]) => {
      const input = h('input', { type: 'checkbox', checked: routine.days.includes(d) });
      return { d, input, node: h('label', { class: 'chip-check' }, input, label) };
    });
    const steps = h('textarea', { rows: 8, value: stepsText(routine.steps) });
    return h('form', {
      onsubmit: (e) => {
        e.preventDefault();
        const next = { ...routine, name: name.value.trim(), time: time.value || null, days: days.filter((x) => x.input.checked).map((x) => x.d), steps: parseSteps(steps.value, routine.steps) };
        if (!next.name || !next.steps.length || !next.days.length) return toast('Necesita nombre, al menos un día y un paso.');
        saveRoutine(next);
        close();
      },
    },
    field('Nombre', name),
    field('Hora de aviso (opcional)', time),
    h('fieldset', null, h('legend', null, 'Días'), h('div', { class: 'row' }, days.map((x) => x.node))),
    field('Pasos (uno por línea)', steps, 'Minutos entre paréntesis al final: «Desayunar (15)».'),
    h('div', { class: 'row actions' },
      h('button', { type: 'submit', class: 'primary' }, 'Guardar'),
      !isNew && button('Eliminar', () => { const undo = removeFrom('routines', routine.id); close(); location.hash = '#/rutinas'; toast('Rutina eliminada', 'Deshacer', undo); }, 'danger')));
  });
}

const blank = (extra = {}) => ({ id: uid(), name: '', time: null, days: [0, 1, 2, 3, 4, 5, 6], steps: [], log: {}, ...extra });
const skipped = new Set();

// Modo paso a paso: una sola cosa en pantalla.
function player(routine) {
  const key = today();
  const done = new Set(routine.log[key] || []);
  const left = routine.steps.filter((s) => !done.has(s.id));
  const current = left.find((s) => !skipped.has(`${key}|${s.id}`)) || left[0];
  const count = routine.steps.length - left.length;
  return [
    h('p', null, h('a', { href: '#/rutinas' }, '← Rutinas')),
    h('h1', null, routine.name),
    h('progress', { max: routine.steps.length, value: count, 'aria-label': 'Progreso' }),
    current
      ? h('section', { class: 'now step-focus' },
        h('p', { class: 'eyebrow' }, `Paso ${routine.steps.indexOf(current) + 1} de ${routine.steps.length}${current.minutes ? ` · ≈ ${current.minutes} min` : ''}`),
        h('p', { class: 'now-title big' }, current.text),
        h('div', { class: 'row center' },
          button('✓ Hecho', () => toggleRoutineStep(routine.id, current.id, key, true), 'primary large'),
          left.length > 1 && button('Después', () => { skipped.add(`${key}|${current.id}`); if (left.every((s) => skipped.has(`${key}|${s.id}`))) left.forEach((s) => skipped.delete(`${key}|${s.id}`)); commit(() => {}); }, 'ghost')))
      : h('section', { class: 'now' }, h('p', { class: 'now-title big' }, '🎉 Rutina completa')),
    h('details', null, h('summary', null, 'Ver todos los pasos'),
      h('ul', { class: 'items' }, routine.steps.map((s) => h('li', { class: 'item' }, h('label', { class: 'next-step' },
        h('input', { type: 'checkbox', class: 'check', checked: done.has(s.id), onchange: (e) => toggleRoutineStep(routine.id, s.id, key, e.target.checked) }), s.text))))),
    h('div', { class: 'row' }, button('Editar rutina', () => editRoutine(routine))),
  ];
}

export function renderRoutines(rerender, id) {
  const open = state.routines.find((r) => r.id === id);
  if (open) return player(open);
  return [
    h('h1', null, 'Rutinas'),
    h('p', { class: 'hint' }, 'Lo que haces siempre igual deja de depender de acordarte. Empieza con una rutina corta.'),
    state.routines.length ? h('ul', { class: 'items' }, state.routines.map((r) => h('li', { class: 'item' },
      h('a', { class: 'card-link', href: `#/rutinas/${r.id}` }, h('strong', null, r.name),
        h('small', null, `${r.time || 'sin hora'} · ${r.steps.length} pasos · ${DAY_LABELS.filter(([d]) => r.days.includes(d)).map(([, l]) => l).join(' ')}`)),
      button('✎', () => editRoutine(r), 'icon', { 'aria-label': `Editar ${r.name}` })))) : empty('Todavía no tienes rutinas.'),
    section('Crear',
      h('div', { class: 'row' },
        TEMPLATES.map(([name, time, text]) => button(name, () => editRoutine(blank({ name, time, steps: parseSteps(text) })))),
        button('+ En blanco', () => editRoutine(blank()), 'primary'))),
    state.routines.some((r) => r.time) && button('📲 Poner rutinas en el calendario del teléfono', () => exportItems([], state.routines, 'ancla-rutinas.ics')),
  ];
}
