// Utilidades de interfaz. El texto del usuario siempre se inserta como texto, nunca como HTML.
export function h(tag, props, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'value' || k === 'checked') continue;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false));
  if (props && 'value' in props) el.value = props.value ?? '';
  if (props && 'checked' in props) el.checked = !!props.checked;
  return el;
}

const ICONS = {
  hoy: '<circle cx="12" cy="12" r="4"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M5 19l2-2M17 7l2-2"/>',
  agenda: '<rect x="4" y="5" width="16" height="15" rx="1"/><path d="M4 10h16M9 3v4M15 3v4"/>',
  rutinas: '<path d="M5 12V6h13M15 3l3 3-3 3M19 12v6H6M9 21l-3-3 3-3"/>',
  enfoque: '<circle cx="12" cy="13" r="8"/><path d="M12 13V8M9 2h6"/>',
  mas: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  play: '<path d="M8 5l11 7-11 7z"/>',
  pause: '<path d="M8 5v14M16 5v14"/>',
  prev: '<path d="M15 5l-7 7 7 7"/>',
  next: '<path d="M9 5l7 7-7 7"/>',
};

// Icono SVG por nombre (decorativo: el texto o aria-label va en el botón).
export function icon(name) {
  const span = document.createElement('span');
  span.className = 'ico';
  span.setAttribute('aria-hidden', 'true');
  span.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ICONS[name] || ''}</svg>`;
  return span;
}

export const button = (label, onclick, cls = '', extra = {}) => h('button', { type: 'button', class: cls, onclick, ...extra }, label);
export const field = (label, control, hint) => h('label', { class: 'field' }, h('span', null, label), control, hint && h('small', null, hint));
export const select = (options, value, props = {}) => h('select', { ...props, value }, options.map(([v, t]) => h('option', { value: v }, t)));
export const empty = (text) => h('p', { class: 'empty' }, text);

let toastTimer;
export function toast(message, actionLabel, action) {
  const box = document.getElementById('toast');
  clearTimeout(toastTimer);
  box.replaceChildren(h('span', null, message));
  if (action) box.append(button(actionLabel, () => { box.hidden = true; action(); }, 'link'));
  box.hidden = false;
  toastTimer = setTimeout(() => { box.hidden = true; }, action ? 8000 : 4000);
}

export function openDialog(title, build) {
  const dialog = h('dialog', { class: 'sheet', 'aria-label': title });
  const close = () => dialog.close();
  dialog.addEventListener('close', () => dialog.remove());
  dialog.append(
    h('div', { class: 'sheet-head' }, h('h2', null, title), button('✕', close, 'icon', { 'aria-label': 'Cerrar' })),
    ...[build(close)].flat(),
  );
  document.body.append(dialog);
  dialog.showModal();
  return close;
}

export function download(name, content, type) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = h('a', { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
