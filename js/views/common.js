// Fila de tarea compartida entre pantallas.
import { state, setDone, commit, togglePriority, priorityIds } from '../store.js';
import { h, button, toast, icon } from '../dom.js';
import { isDone, doneStamp, isRepeating } from '../lib/schedule.js';
import { toTime, formatDuration } from '../lib/dates.js';
import { editItem } from './editor.js';

const ICON = { event: '📍', med: '💊', task: '' };

export function toggleItem(item, key, checked, input) {
  // Protege el registro de medicación: borrarlo por error puede llevar a repetir una toma.
  if (item.kind === 'med' && !checked) {
    const at = toTime(new Date(doneStamp(item, key)));
    if (!confirm(`Registraste esta toma a las ${at}. ¿Quitar el registro? Hazlo solo si NO la tomaste.`)) {
      if (input) input.checked = true;
      return;
    }
  }
  setDone(item.id, key, checked);
  if (checked) toast(item.kind === 'med' ? `Toma registrada a las ${toTime(new Date())}` : '¡Hecho! 🎉', item.kind === 'med' ? null : 'Deshacer', item.kind === 'med' ? null : () => setDone(item.id, key, false));
}

export function itemRow(item, key, { star = false, extra = null } = {}) {
  const done = isDone(item, key);
  const stamp = doneStamp(item, key);
  const meta = [
    item.time,
    isRepeating(item) && '↻',
    item.travel > 0 && `trayecto ${formatDuration(item.travel)}`,
    item.estimate > 0 && `≈ ${formatDuration(item.estimate)}`,
    item.steps.length > 0 && `${item.steps.filter((s) => s.done).length}/${item.steps.length} pasos`,
    done && stamp && `✓ ${item.kind === 'med' ? 'tomada' : 'hecho'} a las ${toTime(new Date(stamp))}`,
  ].filter(Boolean).join(' · ');
  const isPriority = priorityIds(key).includes(item.id);
  const checkbox = h('input', {
    type: 'checkbox', class: 'check', checked: done, 'aria-label': `Marcar ${item.title}`,
    onchange: (e) => toggleItem(item, key, e.target.checked, e.target),
  });
  return h('li', { class: `item ${done ? 'done' : ''}` },
    checkbox,
    h('div', { class: 'item-body' },
      h('button', { type: 'button', class: 'item-title', onclick: () => editItem(item) }, `${ICON[item.kind] || ''} ${item.title}`.trim()),
      meta && h('small', null, meta),
      !done && item.steps.length > 0 && stepList(item),
      extra),
    !done && h('div', { class: 'item-tools' },
      star && button(isPriority ? '★' : '☆', () => {
        if (!togglePriority(item.id, key)) toast('Ya tienes 3 prioridades. Quita una antes de añadir otra.');
      }, `icon star ${isPriority ? 'on' : ''}`, { 'aria-label': isPriority ? 'Quitar prioridad' : 'Hacer prioridad', 'aria-pressed': String(isPriority) }),
      button(icon('play'), () => { location.hash = `#/enfoque/${item.id}`; }, 'icon', { 'aria-label': `Empezar ${item.title}` })));
}

// Muestra solo el siguiente paso pendiente para no abrumar.
function stepList(item) {
  const next = item.steps.find((s) => !s.done);
  if (!next) return null;
  return h('label', { class: 'next-step' },
    h('input', {
      type: 'checkbox',
      onchange: () => commit(() => { const i = state.items.find((x) => x.id === item.id); i.steps.find((s) => s.id === next.id).done = true; }),
    }),
    `Siguiente: ${next.text}`);
}

export const section = (title, ...children) => h('section', { class: 'block' }, title && h('h2', null, title), ...children);
