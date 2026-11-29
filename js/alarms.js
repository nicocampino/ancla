// Avisos mientras la app está abierta: pantalla, sonido, vibración y notificación.
import { state, commit, setDone } from './store.js';
import { dueAlerts } from './lib/schedule.js';
import { h, button } from './dom.js';
import { toTime, formatDay, toKey } from './lib/dates.js';

let audio = null;
export function unlockAudio() {
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return;
  audio ||= new Ctx();
  if (audio.state === 'suspended') audio.resume();
}

// El micrófono del iPhone no arranca bien si hay audio activo: se pausa mientras se escucha.
let pausedForMic = false;
export function pauseAudio() {
  if (audio && audio.state === 'running') { pausedForMic = true; audio.suspend().catch(() => {}); }
}
export function resumeAudio() {
  if (audio && pausedForMic) { pausedForMic = false; audio.resume().catch(() => {}); }
}

export function chime() {
  if (!state.settings.sound || !audio || audio.state !== 'running') return;
  [660, 880, 1100].forEach((freq, i) => {
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    const t = audio.currentTime + i * 0.22;
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(0.25, t + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.4);
    osc.connect(gain).connect(audio.destination);
    osc.start(t);
    osc.stop(t + 0.45);
  });
}

export const notificationsState = () => ('Notification' in window ? Notification.permission : 'unsupported');

export async function notify(title, body, tag) {
  if (notificationsState() !== 'granted') return;
  const options = { body, tag, icon: 'icons/icon-192.png', requireInteraction: true };
  try {
    const registration = await navigator.serviceWorker?.getRegistration();
    if (registration) await registration.showNotification(title, options);
    else new Notification(title, options);
  } catch { /* la pantalla de aviso sigue visible */ }
}

let dialog = null;
let shown = '';
let rings = 0;
let lastRing = 0;
const announced = new Set();

function resolve(alert, action, minutes) {
  if (action === 'done') setDone(alert.itemId, alert.date, true);
  commit((s) => {
    const now = Date.now();
    for (const id of alert.covers) { s.acks[id] = now; delete s.snoozes[id]; }
    if (action === 'snooze') { delete s.acks[alert.id]; s.snoozes[alert.id] = now + minutes * 60000; }
  });
  checkAlarms();
}

function card(a) {
  const when = new Date(a.at);
  const late = Date.now() - a.at > 5 * 60000;
  const stamp = `${formatDay(toKey(when), toKey(new Date()))} ${toTime(when)}`;
  return h('article', { class: `alarm-card ${a.kind}` },
    h('p', { class: 'alarm-msg' }, a.kind === 'med' && a.before === 0 ? 'Medicación: ¿ya la tomaste?' : a.message),
    h('h3', null, a.title),
    late && h('small', null, `Aviso de: ${stamp}`),
    h('div', { class: 'row' },
      a.itemId && a.before === 0 && button(a.kind === 'med' ? 'Ya la tomé' : 'Ya está hecho', () => resolve(a, 'done'), 'primary'),
      a.routineId && button('Abrir rutina', () => { resolve(a, 'ack'); location.hash = `#/rutinas/${a.routineId}`; }, 'primary'),
      button('Entendido', () => resolve(a, 'ack')),
      button('En 5 min', () => resolve(a, 'snooze', 5), 'ghost'),
      button('En 15 min', () => resolve(a, 'snooze', 15), 'ghost')));
}

export function checkAlarms() {
  const due = dueAlerts(state);
  if (!due.length) {
    if (dialog) { dialog.close(); dialog.remove(); dialog = null; shown = ''; }
    return;
  }
  const signature = due.map((a) => a.id).join(',');
  if (signature !== shown) {
    shown = signature;
    rings = 0;
    lastRing = 0;
    if (!dialog) {
      dialog = h('dialog', { class: 'alarm', tabindex: '-1', 'aria-label': 'Aviso' });
      dialog.addEventListener('cancel', (e) => e.preventDefault()); // Escape no descarta un aviso
      document.body.append(dialog);
    }
    dialog.replaceChildren(
      h('h2', null, due.length > 1 ? `🔔 ${due.length} avisos` : '🔔 Aviso'),
      ...due.map(card));
    if (!dialog.open) { dialog.showModal(); dialog.focus(); } // que un Enter suelto no confirme nada
    for (const a of due) {
      if (announced.has(`${a.id}@${state.snoozes[a.id] || 0}`)) continue;
      announced.add(`${a.id}@${state.snoozes[a.id] || 0}`);
      notify(a.title, a.message, a.id);
    }
  }
  // Insiste unas cuantas veces y luego se queda en silencio, visible.
  if (rings < 5 && Date.now() - lastRing > 25000) {
    rings += 1;
    lastRing = Date.now();
    chime();
    navigator.vibrate?.([200, 100, 200]);
  }
}
