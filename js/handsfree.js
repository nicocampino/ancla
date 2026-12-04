// Manos libres («modo JARVIS»): mientras KYRO está abierta y a la vista, escucha sin tocar nada,
// se despierta con «Oye KYRO», responde en voz alta y se le puede cortar con «para».
//
// Límites reales de los navegadores (una web no puede saltárselos):
// - Nada escucha con la app cerrada, en segundo plano o con la pantalla bloqueada.
// - iPhone/iPad: el dictado solo empieza con un toque y el modo continuo falla; allí se escucha
//   una frase por toque y, si el sistema lo permite, se vuelve a escuchar solo.
// - Chrome: para hablar en voz alta, la página tiene que haber recibido antes un toque o una tecla.
// - Mientras escucha, el audio va al servicio de dictado del sistema (Apple en iPhone, Google en Chrome).
import { state, commit } from './store.js';
import { h, button } from './dom.js';
import {
  handle, speakingNow, stopSpeaking, voiceEvents, speechLang, lastMessages, replayBlocked, voiceBlocked,
  unlockSpeech, microphoneState, openAssistant, replyLang, speak, englishVoices, pickVoice, runFromEngine,
} from './voice.js';
import { findWake, interrupts, controlCommand, guessLanguage } from './lib/wake.js';
import { plain } from './lib/parser.js';
import { chromeTranslatorState, prepareChromeTranslator } from './translate.js';
import { jarvisOn } from './jarvis.js';
import { macLink, macLinkRaw, macRemoteOn, parsePairing, saveMacLink, forgetMacLink, checkMac } from './macremote.js';

const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
export const IOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const ATTENTIVE_MS = 30000; // tras hablar, 30 s escuchando todo; luego espera «Oye KYRO»

// phase: 'off' (en pausa), 'tap' (hace falta un toque), 'standby' (espera «Oye KYRO»),
// 'attentive' (escucha todo); 'thinking' y 'speaking' se superponen mientras ocurren.
const hf = { phase: 'off', want: false, rec: null, until: 0, errors: 0, live: '', note: '', thinking: false, micError: null, restart: null, quietSince: 0 };
const ECHO_MS = 1200; // lo que llega justo después de que KYRO calle suele ser el final de su propia voz
let dock = null;

export const handsfreeOn = () => state.settings.handsfree !== false && !!Recognition;
const voiceBusy = () => speakingNow() || !!window.speechSynthesis?.speaking || !!window.speechSynthesis?.pending;
const dialogOpen = () => !!document.querySelector('dialog[open]');
const t = (es, en) => (replyLang() === 'en' ? en : es);

// ---------- Estados ----------

function setPhase(phase, note = '') {
  hf.phase = phase;
  hf.note = note;
  draw();
}

function attentive() {
  hf.until = Date.now() + ATTENTIVE_MS;
  if (hf.want) setPhase('attentive');
}

function pause(phase = 'off', note = '') {
  hf.want = false;
  abortRec();
  setPhase(phase, note);
}

/** Después de pensar o hablar, vuelve a escuchar. */
function settle() {
  if (!hf.want) return draw();
  if (hf.thinking || voiceBusy()) return draw();
  attentive();
  ensureListening();
}

// Pasados 30 s sin hablar: en Chrome espera «Oye KYRO»; en iPhone (o sin palabra de activación), pausa.
setInterval(() => {
  if (!hf.want) return;
  if (dialogOpen()) { abortRec(); return; }
  if (hf.phase === 'attentive' && Date.now() > hf.until && !voiceBusy() && !hf.thinking) {
    if (state.settings.wake !== false && !IOS) setPhase('standby');
    else pause('tap', 'Toca la burbuja cuando quieras hablar.');
    return;
  }
  ensureListening();
}, 1000);

// ---------- Reconocimiento continuo ----------

function abortRec() {
  clearTimeout(hf.restart);
  const r = hf.rec;
  hf.rec = null;
  hf.live = '';
  try { r?.abort(); } catch { /* ya parado */ }
}

function micNote(code) {
  if (code === 'not-allowed' || code === 'service-not-allowed') return 'No hay permiso para el micrófono o el dictado. Toca la burbuja para pedirlo, o mira Más → Configurar voz.';
  return 'No pude abrir el micrófono. Toca la burbuja para reintentar.';
}

function ensureListening() {
  if (!hf.want || hf.rec || document.hidden || dialogOpen() || mac.on) return;
  if (IOS && voiceBusy()) return; // en iPhone no se escucha mientras habla: el audio se estropea
  startRec();
}

function startRec() {
  let r;
  try { r = new Recognition(); } catch { pause('tap', 'Este navegador no deja escuchar.'); return; }
  r.lang = speechLang();
  r.interimResults = true;
  r.continuous = !IOS;
  r.maxAlternatives = 1;
  let started = false;
  const begin = () => { if (!started) { started = true; hf.errors = 0; draw(); } };
  r.onstart = begin;
  r.onaudiostart = begin;
  r.onresult = (event) => {
    let interim = '';
    for (let i = event.resultIndex; i < event.results.length; i += 1) {
      const said = event.results[i][0].transcript.trim();
      if (event.results[i].isFinal) { hf.live = ''; onFinal(said); } else interim += `${said} `;
    }
    if (interim.trim()) onInterim(interim.trim());
  };
  r.onerror = (event) => {
    if (event.error === 'aborted' || event.error === 'no-speech') return;
    if (['not-allowed', 'service-not-allowed', 'audio-capture'].includes(event.error)) hf.micError = event.error;
    else hf.errors += 1;
  };
  r.onend = () => {
    if (hf.rec !== r) return; // se paró a propósito
    hf.rec = null;
    hf.live = '';
    if (!hf.want) { draw(); return; }
    if (hf.micError) { const code = hf.micError; hf.micError = null; pause('tap', micNote(code)); return; }
    if (hf.errors >= 3) { hf.errors = 0; pause('tap', 'El dictado no responde (¿sin conexión?). Toca la burbuja para reintentar.'); return; }
    clearTimeout(hf.restart);
    hf.restart = setTimeout(ensureListening, hf.errors ? 1000 * hf.errors : 150);
  };
  try {
    r.start();
    hf.rec = r;
  } catch {
    pause('tap', 'Toca la burbuja para hablar.');
    return;
  }
  // iPhone: si al volver a escuchar sin un toque no arranca, se pide el toque en vez de quedarse colgado.
  setTimeout(() => {
    if (hf.rec === r && !started) { abortRec(); pause('tap', 'Toca la burbuja para seguir hablando.'); }
  }, 3500);
  draw();
}

function onInterim(text) {
  // Mientras KYRO habla, corta en cuanto oye «para» o «Oye KYRO», sin esperar al final de la frase.
  if (speakingNow() && interrupts(text)) { stopSpeaking(); attentive(); }
  // En espera solo se enseña lo que va dirigido a KYRO.
  hf.live = hf.phase === 'standby' && !findWake(text).found ? '' : text;
  draw();
}

function onFinal(text) {
  if (!text) return;
  const wake = findWake(text);
  if (speakingNow()) {
    if (!interrupts(text)) return; // probablemente su propia voz: se ignora
    stopSpeaking();
    if (wake.found && wake.rest) act(wake.rest); else attentive();
    return;
  }
  if (Date.now() - hf.quietSince < ECHO_MS && looksLikeEcho(text)) return; // cola de su propia voz
  if (hf.thinking) return; // primero termina lo anterior
  if (hf.phase === 'standby') {
    if (!wake.found) return; // no era para KYRO
    if (!wake.rest) { attentive(); if (!IOS) speak(t('¿Sí?', 'Yes?')); return; }
    act(wake.rest);
    return;
  }
  act(wake.found ? wake.rest : text);
}

// Su propia voz, oída por el dictado: suena a inglés o repite palabras de lo que acaba de decir.
// Una respuesta corta («sí», «el segundo») o una orden con palabras nuevas («borra…») no es eco.
const ANSWER = /^(?:si|no|vale|claro|hazlo|venga|dale|ok|okay|okey|correcto|(?:el |la )?(?:primer|segund|tercer|cuart|ultim)|uno|dos|tres)\b/;
const words = (s) => plain(String(s || '')).replace(/[^a-z0-9ñ ]/g, ' ').split(/\s+/).filter(Boolean);
function looksLikeEcho(text) {
  if (interrupts(text) || ANSWER.test(plain(text).trim())) return false;
  if (guessLanguage(text) === 'en') return true;
  const said = new Set(words([...lastMessages(4)].reverse().find((m) => m.who === 'bot')?.text));
  const heard = words(text);
  return heard.length > 0 && heard.every((w) => said.has(w));
}

function act(text) {
  if (!text) { attentive(); return; }
  if (controlCommand(text)?.type === 'stop') { stopSpeaking(); attentive(); return; }
  if (IOS) abortRec();
  attentive(); // ya estáis hablando: la respuesta («sí», «el segundo») no necesita «Oye KYRO»
  handle(text, undefined, { source: 'handsfree' });
  setTimeout(settle, 60);
}

// ---------- Eventos de la voz ----------

voiceEvents.addEventListener('speaking', (e) => { if (!e.detail) { hf.quietSince = Date.now(); setTimeout(settle, 250); } draw(); });
voiceEvents.addEventListener('thinking', (e) => { hf.thinking = e.detail; if (!e.detail) setTimeout(settle, 60); draw(); });
voiceEvents.addEventListener('blocked', () => { draw(); setTimeout(settle, 60); });
voiceEvents.addEventListener('message', () => draw());
voiceEvents.addEventListener('sleep', () => { hf.want = false; abortRec(); setTimeout(() => setPhase('off', 'En pausa. Toca la burbuja para hablar.'), 0); });

document.addEventListener('visibilitychange', () => {
  if (!handsfreeOn()) return;
  if (document.hidden) { abortRec(); return; }
  if (!hf.want) return draw();
  if (IOS) pause('tap', 'Toca la burbuja para seguir hablando.');
  else { attentive(); ensureListening(); }
});

// ---------- Motor de voz del Mac (voice/kyro_voice, sobre OpenJarvis) ----------
// Si está en marcha en este ordenador y lo activas en ajustes, la burbuja enseña su estado
// y el navegador no escucha por su cuenta (serían dos micrófonos contestando a la vez).
const MAC_URL = 'http://127.0.0.1:47815';
const mac = { on: false, state: {}, source: null, retry: null, seen: new Set() };
const macWanted = () => state.settings.voiceEngine === true && !IOS && 'EventSource' in window;

function connectMac() {
  if (mac.source || !macWanted()) return;
  let source;
  try { source = new EventSource(`${MAC_URL}/events`); } catch { return; }
  mac.source = source;
  source.onmessage = (e) => {
    try { mac.state = JSON.parse(e.data); } catch { return; }
    if (!mac.on) { mac.on = true; hf.want = false; abortRec(); mountDock(); }
    const command = mac.state.command;
    if (command?.id && !mac.seen.has(command.id)) { mac.seen.add(command.id); runMacCommand(command); }
    draw();
  };
  source.onerror = () => {
    source.close();
    mac.source = null;
    const was = mac.on;
    mac.on = false;
    mac.state = {};
    if (was) startHandsfree(); // el motor se paró: vuelve el modo del navegador
    else draw();
    clearTimeout(mac.retry);
    if (macWanted()) mac.retry = setTimeout(connectMac, 20000);
  };
}

function disconnectMac() {
  clearTimeout(mac.retry);
  mac.source?.close();
  mac.source = null;
  mac.on = false;
  mac.state = {};
}

const macPost = (path, body) => fetch(`${MAC_URL}${path}`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});

// Una petición de agenda que oyó el motor del Mac: la primera pestaña que la reclama la ejecuta
// con las reglas de KYRO (tus tareas y tu Google viven aquí) y le devuelve la respuesta para que la diga.
async function runMacCommand(command) {
  try {
    const claim = await macPost('/claim', { id: command.id });
    if (!claim.ok) return; // otra pestaña de KYRO ya la tiene
    const result = await runFromEngine(command.text, command.lang);
    await macPost('/reply', { id: command.id, text: result.text, ask: result.ask });
  } catch (error) {
    console.warn('KYRO: no pude atender la orden del motor del Mac', error);
  }
}

async function macControl(action) {
  try {
    await fetch(`${MAC_URL}/control`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action }) });
  } catch { /* el motor no está */ }
}

const MAC_LABELS = {
  starting: 'Motor de voz del Mac: cargando…',
  standby: 'Di «Hey KYRO» · motor del Mac',
  attentive: 'Te escucho… · motor del Mac',
  thinking: 'Pensando con OpenJarvis…',
  speaking: 'Hablando · di «para» o toca para cortar',
  paused: 'Motor del Mac en pausa · toca para escuchar',
  error: 'El motor de voz del Mac tiene un problema',
};
const MAC_PHASE = { starting: 'tap', standby: 'standby', attentive: 'attentive', thinking: 'thinking', speaking: 'speaking', paused: 'off', error: 'tap' };

function drawMac() {
  const s = mac.state;
  dock.root.dataset.phase = MAC_PHASE[s.phase] || 'off';
  dock.root.dataset.mic = s.mic === 'on' ? 'on' : 'off';
  dock.root.dataset.engine = 'mac';
  // Actividad de voz: el centro de la burbuja crece con el volumen del micrófono.
  dock.root.style.setProperty('--level', String(Math.min(1, (s.level || 0) * 4).toFixed(2)));
  let status = MAC_LABELS[s.phase] || 'Motor de voz del Mac';
  if (s.mic === 'waiting' || (s.mic === 'off' && s.phase !== 'starting')) status = 'Motor del Mac: esperando el micrófono (acepta el permiso de macOS)';
  else if (s.mic === 'silent') status = 'macOS no da el micrófono al motor de voz (Ajustes → Privacidad → Micrófono)';
  else if (s.mic === 'error') status = 'El motor del Mac no pudo abrir el micrófono';
  else if (s.openjarvis === false) status = 'Motor del Mac activo, pero OpenJarvis no responde';
  dock.status.textContent = status;
  dock.mic.textContent = s.mic === 'on' ? 'Micrófono del Mac abierto' : 'Micrófono del Mac cerrado';
  dock.orb.setAttribute('aria-label', s.phase === 'speaking' ? 'Cortar a KYRO' : ['attentive', 'thinking'].includes(s.phase) ? 'Pausar la escucha' : 'Hablar con KYRO');
  dock.orb.setAttribute('aria-pressed', String(['attentive', 'thinking'].includes(s.phase)));
  dock.mute.textContent = s.muted ? '🔇' : '🔊';
  dock.mute.setAttribute('aria-label', s.muted ? 'Activar la voz de KYRO' : 'Silenciar la voz de KYRO');
  const lines = [];
  if (s.heard) lines.push(h('p', { class: 'dock-me', lang: 'es' }, s.heard));
  if (s.heard_en) lines.push(h('p', { class: 'dock-en', lang: 'en' }, `EN · ${s.heard_en} (aprox.)`));
  if (s.reply) lines.push(h('p', { class: 'dock-bot', lang: s.lang === 'es' ? 'es' : 'en' }, s.reply));
  // Búsqueda en internet: de dónde sale la respuesta (solo el nombre del sitio).
  const sites = (Array.isArray(s.sources) ? s.sources : []).map((x) => String(x?.site || '')).filter(Boolean);
  if (sites.length) lines.push(h('p', { class: 'dock-src' }, `Fuentes: ${sites.join(' · ')}`));
  dock.lines.replaceChildren(...lines);
}

function macOrbTap() {
  const p = mac.state.phase;
  macControl(p === 'speaking' ? 'stop_speaking' : ['attentive', 'thinking'].includes(p) ? 'pause' : 'listen');
}

// ---------- Burbuja (dock) ----------

const LABELS = {
  off: 'En pausa · toca la burbuja para hablar',
  tap: 'Toca la burbuja y habla',
  standby: 'Di «Oye KYRO»',
  attentive: 'Te escucho…',
  thinking: 'Pensando…',
  speaking: 'Hablando · di «para» o toca para cortar',
};

function draw() {
  if (!dock) return;
  if (mac.on) { drawMac(); return; }
  delete dock.root.dataset.engine;
  const phase = speakingNow() ? 'speaking' : hf.thinking ? 'thinking' : hf.phase;
  dock.root.dataset.phase = phase;
  dock.root.dataset.mic = hf.rec ? 'on' : 'off';
  const status = voiceBlocked() ? '🔊 Toca la burbuja para oír la respuesta' : (hf.note && !['speaking', 'thinking'].includes(phase) ? hf.note : LABELS[phase]);
  dock.status.textContent = status;
  dock.mic.textContent = hf.rec ? 'Micrófono abierto' : 'Micrófono cerrado';
  dock.orb.setAttribute('aria-label', phase === 'speaking' ? 'Cortar a KYRO' : hf.want ? 'Pausar la escucha' : 'Hablar con KYRO');
  dock.orb.setAttribute('aria-pressed', String(hf.want));
  dock.mute.textContent = state.settings.voiceReplies ? '🔊' : '🔇';
  dock.mute.setAttribute('aria-label', state.settings.voiceReplies ? 'Silenciar la voz de KYRO' : 'Activar la voz de KYRO');

  // Último intercambio: lo que dijiste, su traducción y la respuesta.
  const recent = lastMessages(6);
  const mineAt = recent.map((m) => m.who).lastIndexOf('me');
  const mine = mineAt >= 0 ? recent[mineAt] : null;
  const answer = recent.slice(mineAt + 1).reverse().find((m) => m.who === 'bot') || (mineAt < 0 ? recent.at(-1) : null);
  const lines = [];
  if (hf.live) lines.push(h('p', { class: 'dock-live' }, `«${hf.live}»`));
  else if (mine) {
    lines.push(h('p', { class: 'dock-me', lang: 'es' }, mine.text));
    if (mine.en) lines.push(h('p', { class: 'dock-en', lang: 'en' }, `EN · ${mine.en}${mine.engine === 'jarvis' ? ' (aprox.)' : ''}`));
    else if (mine.noTranslator && state.settings.translate !== false) lines.push(h('p', { class: 'dock-en' }, 'Sin traductor en este navegador (ver Más → Asistente de voz)'));
  }
  if (!hf.live && answer) lines.push(h('p', { class: 'dock-bot', lang: replyLang() }, answer.text));
  dock.lines.replaceChildren(...lines);
}

function orbTap() {
  if (mac.on) { macOrbTap(); return; }
  // Safari no dejó decir la respuesta (en iPhone hace falta un toque la primera vez): este toque la dice
  // y deja la voz desbloqueada; las siguientes respuestas ya suenan solas.
  if (voiceBlocked()) { replayBlocked(); return; }
  if (voiceBusy()) { stopSpeaking(); if (hf.want) { attentive(); ensureListening(); } else wake(true); return; }
  if (hf.want) { pause('off'); return; }
  wake(true);
}

/** Empieza a escuchar. `fromTap`: viene de un toque (permite pedir permisos y preparar el traductor). */
function wake(fromTap = false) {
  if (!Recognition) { openAssistant({ listen: false }); return; }
  hf.want = true;
  hf.errors = 0;
  // En iPhone, reproducir sonido justo antes de escuchar impide reconocer: allí no se desbloquea la voz aquí.
  if (fromTap && !IOS) unlockSpeech();
  if (fromTap) prepareTranslator();
  attentive();
  ensureListening();
}

async function prepareTranslator() {
  if (state.settings.translate === false) return;
  const status = await chromeTranslatorState();
  if (status !== 'downloadable' && status !== 'downloading') return;
  prepareChromeTranslator((p) => { hf.note = `Descargando el traductor de Chrome… ${Math.round(p * 100)} %`; draw(); })
    .then(() => { hf.note = ''; draw(); })
    .catch(() => { hf.note = ''; draw(); });
}

function mountDock() {
  if (dock) return;
  const orb = h('button', { type: 'button', class: 'orb', 'data-voice': '', onclick: orbTap },
    h('span', { class: 'orb-ring', 'aria-hidden': 'true' }), h('span', { class: 'orb-core', 'aria-hidden': 'true' }));
  const status = h('p', { class: 'dock-status' });
  const mic = h('span', { class: 'visually-hidden' });
  const lines = h('div', { class: 'dock-lines' });
  const text = h('button', {
    type: 'button', class: 'dock-text', 'aria-live': 'polite',
    onclick: () => { if (voiceBlocked()) replayBlocked(); else openAssistant({ listen: false }); },
  }, status, mic, lines);
  const mute = button('🔊', () => {
    if (mac.on) { macControl(mac.state.muted ? 'unmute' : 'mute'); return; }
    const on = !state.settings.voiceReplies;
    if (!on) stopSpeaking();
    commit((s) => { s.settings.voiceReplies = on; });
    draw();
  }, 'icon dock-mute', { 'data-quiet': '' });
  const root = h('div', { id: 'kyro-dock', class: 'dock', role: 'region', 'aria-label': 'KYRO manos libres' }, orb, text, mute);
  document.getElementById('bottom')?.prepend(root);
  dock = { root, orb, status, mic, lines, mute };
  draw();
}

function unmountDock() {
  dock?.root.remove();
  dock = null;
}

/** Al abrir la app: monta la burbuja y, si el navegador lo permite sin toque, empieza a escuchar. */
export async function startHandsfree() {
  if (macWanted()) connectMac(); else disconnectMac();
  if (mac.on) { mountDock(); draw(); return; }
  if (!handsfreeOn()) { pause('off'); unmountDock(); return; }
  mountDock();
  if (hf.want) return;
  if (IOS) { setPhase('tap', 'Toca la burbuja y habla'); return; }
  const mic = await microphoneState();
  if (mic === 'granted') wake(false);
  else setPhase('tap', mic === 'denied' ? 'El micrófono está bloqueado para KYRO en este navegador.' : 'Toca la burbuja para empezar (pedirá el micrófono una vez).');
}

/** El botón del micrófono de la barra: con manos libres, controla la escucha. */
export function micButton() {
  if (handsfreeOn()) { mountDock(); orbTap(); return true; }
  return false;
}

// ---------- Ajustes (Más → Asistente de voz) ----------

export function handsfreeSettings(rerender) {
  const set = (key) => (e) => { commit((s) => { s.settings[key] = e.target.type === 'checkbox' ? e.target.checked : e.target.value; }); if (key === 'handsfree' || key === 'voiceEngine') startHandsfree(); };
  const check = (key, label, def = true) => h('label', { class: 'next-step' },
    h('input', { type: 'checkbox', checked: def ? state.settings[key] !== false : !!state.settings[key], onchange: set(key) }), label);

  const translator = h('p', { class: 'hint' }, 'Comprobando el traductor…');
  const prepare = button('Preparar el traductor de Chrome', async () => {
    prepare.disabled = true;
    translator.textContent = 'Descargando el traductor (solo la primera vez)…';
    try {
      await prepareChromeTranslator((p) => { translator.textContent = `Descargando el traductor… ${Math.round(p * 100)} %`; });
      translator.textContent = '✅ Traductor de Chrome listo: traduce en este ordenador, sin enviar nada.';
      prepare.hidden = true;
    } catch (error) {
      translator.textContent = `No se pudo preparar: ${error.message}`;
      prepare.disabled = false;
    }
  }, 'primary');
  prepare.hidden = true;
  (async () => {
    const chrome = await chromeTranslatorState();
    if (chrome === 'available') translator.textContent = '✅ Traductor de Chrome listo: traduce en este ordenador, sin enviar nada.';
    else if (chrome === 'downloadable' || chrome === 'downloading') { translator.textContent = 'Chrome tiene traductor integrado, pero tiene que descargar el modelo español → inglés una vez.'; prepare.hidden = false; }
    else if (jarvisOn()) translator.textContent = 'Traducirá OpenJarvis en tu ordenador (más lento y aproximado). Para una traducción mejor, usa KYRO en Chrome de ordenador.';
    else translator.textContent = `${chrome === 'unsupported' ? 'Este navegador no trae traductor.' : 'El traductor de este navegador no está disponible.'} Funciona en Chrome de ordenador, o con OpenJarvis activado (Más → IA local). En iPhone, de momento no hay traducción.`;
  })();

  // Las voces llegan un poco después de abrir la página: la lista se rellena cuando están.
  const voiceSelect = h('select', { id: 'en-voice', onchange: set('enVoice') });
  const fillVoices = () => {
    const current = pickVoice('en');
    voiceSelect.replaceChildren(
      h('option', { value: '' }, `Automática${current ? ` (${current.name})` : ''}`),
      ...englishVoices().map((v) => h('option', { value: v.name, selected: state.settings.enVoice === v.name }, `${v.name} · ${v.lang}`)));
  };
  fillVoices();
  window.speechSynthesis?.addEventListener?.('voiceschanged', fillVoices, { once: true });

  const here = !Recognition ? 'Este navegador no deja escuchar: el asistente abrirá un campo de texto.'
    : IOS ? 'En iPhone/iPad: escucha una frase por toque. Apple no deja a las webs escuchar sin tocar ni en segundo plano.'
      : 'En este navegador: escucha sin tocar mientras KYRO está abierta y a la vista.';

  const macStatus = h('p', { class: 'hint' }, mac.on
    ? `✅ Conectado al motor de voz del Mac. OpenJarvis: ${mac.state.openjarvis ? 'conectado' : 'no responde'}. Modelos: ${Object.values(mac.state.models || {}).join(', ') || '—'}.`
    : 'Escucha con el micrófono del Mac aunque KYRO no esté abierta, se despierta con «Hey KYRO» y piensa con OpenJarvis. Arráncalo en el Mac con: bash ~/m1/scripts/kyro-voice.sh');

  return h('section', { class: 'block card' },
    h('h2', null, 'Manos libres (modo JARVIS)'),
    !IOS && h('div', { class: 'block' },
      check('voiceEngine', 'Usar el motor de voz del Mac (OpenJarvis)', false),
      macStatus),
    remoteSettings(),
    h('p', null, here),
    check('handsfree', 'Escuchar al abrir la app, sin tocar el micrófono'),
    check('wake', 'Tras 30 s en silencio, esperar a «Oye KYRO» (si no, deja de escuchar)'),
    h('label', { class: 'field' }, h('span', null, 'Idioma de las respuestas'),
      h('select', { id: 'reply-lang', onchange: (e) => { set('replyLang')(e); rerender?.(); } },
        h('option', { value: 'en', selected: replyLang() === 'en' }, 'Inglés'),
        h('option', { value: 'es', selected: replyLang() === 'es' }, 'Español'))),
    check('translate', 'Traducir al inglés lo que digo'),
    translator,
    prepare,
    h('label', { class: 'field' }, h('span', null, 'Voz en inglés'), voiceSelect,
      h('small', null, 'Las más naturales en Mac e iPhone son las «Mejorada» o «Premium»: se descargan en Ajustes → Accesibilidad → Contenido leído → Voces → Inglés.')),
    h('div', { class: 'row' }, button('🔊 Probar voz en inglés', () => {
      unlockSpeech();
      setTimeout(() => speak("Hi, I'm KYRO. Talk to me in Spanish and I'll answer in English.", true, 'en'), 50);
    })),
    h('details', null, h('summary', null, 'Qué hace y qué no'),
      h('ul', null,
        h('li', null, 'Al abrir KYRO escucha 30 segundos todo lo que dices. Después espera a «Oye KYRO» (o «Oye Kiro»).'),
        h('li', null, 'Para cortarle mientras habla: di «para» u «Oye KYRO», o toca la burbuja.'),
        h('li', null, 'Responde a «sí», «no» o «el segundo» cuando te pregunta algo. Lo que no empieza por «recuérdame», «apunta», «tengo»… te pregunta antes de apuntarlo.'),
        h('li', null, '«Respóndeme en español» o «háblame en inglés» cambian el idioma; «deja de traducir» quita la traducción; «duérmete» deja de escuchar.'),
        h('li', null, 'Solo escucha con KYRO abierta y a la vista: ninguna web puede escuchar en segundo plano ni con el teléfono bloqueado.'),
        h('li', null, 'Privacidad: mientras escucha, el audio lo procesa el dictado del sistema (Apple en iPhone, Google en Chrome), también mientras espera «Oye KYRO». La traducción la hace Chrome en tu ordenador u OpenJarvis en tu Mac; nada va a otros servicios.'),
        h('li', null, 'Conversación libre (preguntas que no son de la agenda): solo con OpenJarvis en marcha en tu Mac.'))));
}

// JARVIS del Mac desde este dispositivo (sobre todo el iPhone), a través de Tailscale.
function remoteSettings() {
  const status = h('p', { class: 'hint', 'aria-live': 'polite' });
  const linked = () => !!macLink().url;
  const describe = () => {
    status.textContent = linked()
      ? `Enlazado con ${macLink().url.replace(/^https:\/\//, '')}. ${macRemoteOn() ? 'La memoria, el resumen del día, tu correo, Drive, las búsquedas y la conversación los hace JARVIS en el Mac; la agenda, esta app.' : 'En pausa.'}`
      : 'Para usar JARVIS (OpenJarvis en tu Mac) desde aquí: en el Mac ejecuta bash ~/m1/scripts/kyro-iphone.sh, que copia el enlace; luego pégalo aquí.';
  };
  const input = h('input', { type: 'text', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', placeholder: 'Pega aquí el enlace del Mac' });
  const pair = button('Enlazar', async () => {
    const parsed = parsePairing(input.value);
    if (!parsed?.url) { status.textContent = 'Eso no parece el enlace del Mac. Cópialo otra vez con kyro-iphone.sh y pégalo entero.'; return; }
    pair.disabled = true;
    status.textContent = 'Probando la conexión con el Mac…';
    try {
      const ok = await checkMac(parsed);
      saveMacLink(parsed);
      input.value = '';
      status.textContent = `✅ ${ok}`;
      toggle.querySelector('input').checked = true;
      sync();
    } catch (error) {
      status.textContent = `No se pudo enlazar: ${error.message}`;
    } finally {
      pair.disabled = false;
    }
  }, 'primary');
  const test = button('Probar', async () => {
    status.textContent = 'Probando…';
    try { status.textContent = `✅ ${await checkMac()}`; } catch (error) { status.textContent = error.message; }
  });
  const toggle = h('label', { class: 'next-step' }, h('input', {
    type: 'checkbox', checked: macRemoteOn(),
    onchange: (e) => { saveMacLink({ ...macLinkRaw(), enabled: e.target.checked }); describe(); },
  }), 'Usar JARVIS del Mac');
  const forget = button('Olvidar el Mac', () => { forgetMacLink(); describe(); sync(); });
  const sync = () => { for (const el of [test, toggle, forget]) el.hidden = !linked(); };
  describe();
  sync();
  return h('div', { class: 'block' },
    h('h3', null, 'JARVIS del Mac en este dispositivo'),
    status,
    h('div', { class: 'row' }, input, pair),
    toggle,
    h('div', { class: 'row' }, test, forget));
}

// Para pruebas desde la consola: estado actual.
export const handsfreeState = () => ({ ...hf, rec: !!hf.rec, voiceBusy: voiceBusy() });
