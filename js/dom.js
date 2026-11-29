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
