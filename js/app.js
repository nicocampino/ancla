import { state, subscribe, saveItem, newItem, loadError, saveFailed } from './store.js';
import * as store from './store.js';
import { h, button, toast, icon } from './dom.js';
import { parseCapture } from './lib/parser.js';
import { formatDay, toKey, toTime } from './lib/dates.js';
import { checkAlarms, unlockAudio } from './alarms.js';
import { editItem } from './views/editor.js';
import { renderToday, greetingToSpeak, skipGreetingVoice, greetingAway, greetingBack } from './views/today.js';
import { renderAgenda } from './views/agenda.js';
import { renderRoutines } from './views/routines.js';
import { renderFocus, tickFocus } from './views/focus.js';
import { renderMore, renderAssistantHelp, renderLists, renderPlaces, renderPlans, renderReview, renderSettings } from './views/more.js';
import { renderGuide } from './views/guide.js';
import { openAssistant, unlockSpeech, renderVoiceSetup, speak, voiceBlocked, replayBlocked } from './voice.js';
import { startHandsfree, micButton } from './handsfree.js';
import { consumeRedirect, startGoogle, onGoogleChange } from './google.js';
import { renderGoogle, renderMail } from './views/google.js';
import { renderJarvis } from './views/jarvis.js';
import { takePairingFromHash, checkMac, saveMacLink, macLink } from './macremote.js';

// Si volvemos de iniciar sesión en Google, se recoge el acceso antes de pintar nada.
const googleReturn = consumeRedirect();
const macPairing = takePairingFromHash(); // QR de kyro-iphone.sh: enlaza con JARVIS del Mac

const ROUTES = {
  hoy: renderToday, agenda: renderAgenda, rutinas: renderRoutines, enfoque: renderFocus, mas: renderMore,
  asistente: renderAssistantHelp, voz: renderVoiceSetup, google: renderGoogle, correo: renderMail, listas: renderLists, donde: renderPlaces, planes: renderPlans, revision: renderReview, guia: renderGuide, ajustes: renderSettings, jarvis: renderJarvis,
};
const NAV = [['hoy', 'Hoy'], ['agenda', 'Agenda'], ['rutinas', 'Rutinas'], ['enfoque', 'Enfoque'], ['mas', 'Más']];

const main = document.getElementById('view');
const nav = document.getElementById('nav');
let lastRoute = '';

function route() {
  const [name = 'hoy', ...args] = location.hash.replace(/^#\/?/, '').split('/');
  return { name: ROUTES[name] ? name : 'hoy', args };
}

function render() {
  const { name, args } = route();
  const changed = lastRoute !== location.hash;
  lastRoute = location.hash;
  // Al redibujar la misma pantalla se conserva lo que se estaba escribiendo.
  const active = document.activeElement;
  const keep = !changed && active && main.contains(active) && active.id ? { id: active.id, value: active.value } : null;
  const open = changed ? [] : [...main.querySelectorAll('details')].map((d) => d.open);
  const parked = !changed ? document.getElementById('park')?.value : '';
  main.replaceChildren(...[ROUTES[name](render, ...args)].flat(Infinity).filter(Boolean));
  main.querySelectorAll('details').forEach((d, i) => { if (open[i]) d.open = true; });
  if (parked && document.getElementById('park')) document.getElementById('park').value = parked;
  if (keep) {
    const el = document.getElementById(keep.id);
    if (el) { if (el.type !== 'file') el.value = keep.value; el.focus(); }
  }
  const current = NAV.some(([id]) => id === name) ? name : 'mas';
  nav.replaceChildren(...NAV.map(([id, label]) => h('a', { href: `#/${id}`, 'aria-current': id === current ? 'page' : null },
    icon(id), id === 'enfoque' && state.focus ? 'En curso' : label)));
  if (changed) window.scrollTo(0, 0);
  tickFocus();
}

// Barra de captura: siempre visible y con vista previa de lo entendido.
function setupCapture() {
  const form = document.getElementById('capture');
  const input = document.getElementById('capture-input');
  const preview = document.getElementById('capture-preview');
  let literal = false;

  const read = () => (literal ? { title: input.value.trim(), date: null, time: null, repeat: 'none' } : parseCapture(input.value.trim()));
  const build = () => newItem({ ...read() });
  const repeatLabel = { daily: 'cada día', weekdays: 'de lunes a viernes', weekly: 'cada semana', monthly: 'cada mes' };

  const update = () => {
    if (!input.value.trim()) { literal = false; preview.hidden = true; return; }
    const parsed = read();
    const parts = [
      parsed.date ? `📅 ${formatDay(parsed.date, toKey(new Date()))}` : '📥 Sin fecha',
      parsed.time && `⏰ ${parsed.time}`,
      parsed.repeat !== 'none' && `↻ ${repeatLabel[parsed.repeat]}`,
    ].filter(Boolean);
    const past = parsed.date && parsed.time && parsed.repeat === 'none' && `${parsed.date} ${parsed.time}` < `${toKey(new Date())} ${toTime(new Date())}`;
    preview.replaceChildren(...[
      h('span', null, parts.join('  ·  ')),
      past && h('strong', { class: 'past' }, '⚠️ Esa hora ya pasó'),
      (parsed.date || literal) && button(literal ? 'Detectar fecha' : 'Sin fecha', () => { literal = !literal; update(); input.focus(); }, 'link'),
      button('Más detalles', () => { const item = build(); input.value = ''; update(); editItem(item); }, 'link'),
    ].filter(Boolean));
    preview.hidden = false;
  };

  input.addEventListener('input', update);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!input.value.trim()) return input.focus();
    const item = build();
    saveItem(item);
    input.value = '';
    update();
    const where = item.date ? `${formatDay(item.date, toKey(new Date()))}${item.time ? ` a las ${item.time}` : ''}` : 'Sin fecha';
    toast(`Apuntado: ${where}`, 'Editar', () => editItem(store.state.items.find((i) => i.id === item.id)));
  });
}

// No redibujar mientras se escribe o hay una ventana abierta.
const busy = () => document.querySelector('dialog[open]') || main.contains(document.activeElement) && /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName);

setupCapture();
// Con manos libres, el micrófono de la barra empieza o pausa la escucha; si no, abre el asistente.
document.getElementById('voice-button').addEventListener('click', () => { if (!micButton()) openAssistant(); });
subscribe(() => { render(); if (store.saveFailed) toast('⚠️ No se pudo guardar. Libera espacio y guarda una copia.'); });
window.addEventListener('hashchange', () => { render(); main.focus({ preventScroll: true }); });
// El saludo se dice en voz alta con el primer toque (antes, el navegador no deja hablar).
// Nunca si ese toque es el micrófono (en iPhone impediría escuchar) ni sobre una ventana abierta (un aviso).
const sayGreeting = (e) => {
  // Una respuesta que el navegador no dejó decir (faltaba un toque) se dice ahora.
  if (voiceBlocked() && !e.target?.closest?.('[data-voice]')) { replayBlocked(); skipGreetingVoice(); return; }
  if (e.target?.closest?.('[data-voice], [data-quiet]') || document.querySelector('dialog[open]')) { skipGreetingVoice(); return; }
  const text = greetingToSpeak();
  if (text) speak(text, true);
};
document.addEventListener('pointerdown', sayGreeting, true);
document.addEventListener('keydown', sayGreeting, true);

// Desbloquea sonido y voz con el primer toque, salvo si es el micrófono:
// en iPhone, reproducir audio justo antes de escuchar impide reconocer la voz.
const unlockOnce = (e) => {
  if (e.target?.closest?.('[data-voice]')) return;
  unlockAudio();
  unlockSpeech();
  document.removeEventListener('pointerdown', unlockOnce, true);
  document.removeEventListener('keydown', unlockOnce, true);
};
document.addEventListener('pointerdown', unlockOnce, true);
document.addEventListener('keydown', unlockOnce, true);

render();
checkAlarms();
startHandsfree();
// Solo con tu confirmación: un enlace preparado por otro mandaría tus frases a su servidor.
const pairHost = macPairing?.url.replace(/^https:\/\//, '');
const current = macLink().url.replace(/^https:\/\//, '');
if (macPairing && !window.confirm(`¿Enlazar KYRO con JARVIS en «${pairHost}»?\n\nTodo lo que le digas a KYRO que no sea de la agenda irá a ese ordenador. Acepta solo si es TU Mac (el enlace salió de kyro-iphone.sh).${current && current !== pairHost ? `\n\nSustituirá el enlace actual con «${current}».` : ''}`)) {
  toast('No se ha enlazado nada.');
} else if (macPairing) {
  toast('Enlazando con JARVIS del Mac…');
  checkMac(macPairing)
    .then((ok) => { saveMacLink(macPairing); toast(`✅ ${ok}`); render(); })
    .catch((error) => toast(`No se pudo enlazar con el Mac: ${error.message}`));
}
if (googleReturn && !googleReturn.silent) {
  toast(googleReturn.ok ? '✅ Google conectado. Sincronizando…'
    : googleReturn.error === 'access_denied' ? 'No se dio permiso. Puedes intentarlo otra vez cuando quieras.'
      : 'No se pudo conectar con Google. Inténtalo otra vez.');
}
// Al cambiar algo de Google se redibuja la pantalla, salvo si estás escribiendo.
let googleRedraw = null;
onGoogleChange(() => {
  clearTimeout(googleRedraw);
  googleRedraw = setTimeout(() => { if (['hoy', 'agenda', 'google', 'correo'].includes(route().name) && !busy()) render(); }, 300);
});
startGoogle();
if (store.loadError) toast(store.loadError);

let seconds = 0;
setInterval(() => {
  seconds += 1;
  tickFocus();
  const clock = document.getElementById('clock');
  if (clock) clock.textContent = toTime(new Date());
  if (seconds % 5 === 0) checkAlarms();
  if (seconds % 30 === 0 && ['hoy', 'agenda'].includes(route().name) && !busy()) render();
}, 1000);
// En «Configurar voz» no se redibuja: los avisos de permiso del iPhone no deben borrar el resultado de la prueba.
// Volver a la app tras una hora fuera cuenta como abrirla: saluda otra vez.
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { greetingAway(); return; }
  greetingBack();
  checkAlarms();
  if (!busy() && route().name !== 'voz') render();
});

navigator.storage?.persist?.().catch(() => {});
if ('serviceWorker' in navigator) {
  // Cuando llega una versión nueva, se recarga una vez para no mezclar archivos.
  const hadController = !!navigator.serviceWorker.controller;
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (hadController && !reloading) { reloading = true; location.reload(); }
  });
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(() => {});
}
