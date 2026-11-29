import { state, saveItem, removeFrom, uid, today } from '../store.js';
import { h, button, field, select, openDialog, toast, download } from '../dom.js';
import { addDays } from '../lib/dates.js';
import { buildIcs } from '../lib/ics.js';

const ALERTS = [[2880, '2 días antes'], [1440, '1 día antes'], [180, '3 horas antes'], [60, '1 hora antes'], [30, '30 min antes'], [10, '10 min antes']];

export function exportItems(items, routines = [], name = 'ancla.ics') {
  download(name, buildIcs({ items, routines, today: today() }), 'text/calendar;charset=utf-8');
  toast('Archivo descargado. Ábrelo para añadirlo a tu calendario y comprueba que tenga las alarmas.');
}

export function editItem(item) {
  const isNew = !state.items.some((i) => i.id === item.id);
  openDialog(isNew ? 'Nuevo' : 'Editar', (close) => {
    const title = h('input', { value: item.title, required: true, maxlength: 200 });
    const kind = select([['task', 'Tarea'], ['event', 'Cita'], ['med', 'Medicación']], item.kind);
    const date = h('input', { type: 'date', value: item.date || '' });
    const time = h('input', { type: 'time', value: item.time || '' });
    const repeat = select([['none', 'No se repite'], ['daily', 'Cada día'], ['weekdays', 'De lunes a viernes'], ['weekly', 'Cada semana'], ['monthly', 'Cada mes']], item.repeat);
    const checks = ALERTS.map(([m, label]) => {
      const input = h('input', { type: 'checkbox', value: String(m), checked: item.alerts.includes(m) });
      return { m, input, node: h('label', { class: 'chip-check' }, input, label) };
    });
    const number = (v) => h('input', { type: 'number', min: 0, max: 600, step: 5, inputmode: 'numeric', value: v || '' });
    const travel = number(item.travel);
    const prep = number(item.prep);
    const estimate = number(item.estimate);
    const steps = h('textarea', { rows: 4, value: item.steps.map((s) => s.text).join('\n'), placeholder: 'Un paso por línea.\nEl primero, tan pequeño que cueste menos de 2 minutos.' });
    const notes = h('textarea', { rows: 2, value: item.notes || '' });

    const read = () => {
      const old = [...item.steps];
      const hasDate = date.value || null;
      const rep = repeat.value;
      return {
        ...item,
        title: title.value.trim(),
        kind: kind.value,
        date: hasDate || (time.value || rep !== 'none' ? today() : null),
        time: time.value || null,
        repeat: rep,
        alerts: checks.filter((c) => c.input.checked).map((c) => c.m),
        travel: Number(travel.value) || 0,
        prep: Number(prep.value) || 0,
        estimate: Number(estimate.value) || 0,
        notes: notes.value.trim(),
        steps: steps.value.split('\n').map((t) => t.trim()).filter(Boolean).map((text) => {
          const i = old.findIndex((s) => s.text === text);
          return i >= 0 ? old.splice(i, 1)[0] : { id: uid(), text, done: false };
        }),
      };
    };

    const form = h('form', {
      onsubmit: (e) => {
        e.preventDefault();
        if (!title.value.trim()) return title.focus();
        saveItem(read());
        close();
        toast('Guardado');
      },
    },
    field('¿Qué es?', title),
    field('Tipo', kind),
    h('div', { class: 'grid2' }, field('Día', date), field('Hora', time)),
    h('div', { class: 'row' },
      button('Hoy', () => { date.value = today(); }, 'chip'),
      button('Mañana', () => { date.value = addDays(today(), 1); }, 'chip'),
      button('En 1 semana', () => { date.value = addDays(today(), 7); }, 'chip'),
      button('Sin fecha', () => { date.value = ''; time.value = ''; repeat.value = 'none'; }, 'chip')),
    field('Repetir', repeat),
    h('fieldset', null, h('legend', null, 'Avisarme (además de a la hora exacta)'), h('div', { class: 'row' }, checks.map((c) => c.node)),
      h('small', null, 'Los avisos necesitan una hora.')),
    h('div', { class: 'grid2' },
      field('Trayecto (min)', travel, 'Te aviso de cuándo salir.'),
      field('Prepararte (min)', prep, 'Vestirte, recoger cosas…')),
    field('¿Cuánto crees que tardarás? (min)', estimate),
    field('Pasos', steps),
    field('Notas', notes),
    h('div', { class: 'row actions' },
      h('button', { type: 'submit', class: 'primary' }, 'Guardar'),
      button('📲 Al calendario del teléfono', () => {
        const next = read();
        if (!next.title || !next.date) return toast('Ponle nombre y día primero.');
        saveItem(next);
        exportItems([next], [], 'ancla-aviso.ics');
        close();
      }),
      !isNew && button('Eliminar', () => {
        const undo = removeFrom('items', item.id);
        close();
        toast('Eliminado', 'Deshacer', undo);
      }, 'danger')));
    return form;
  });
}
