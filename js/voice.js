// Asistente de voz: escucha, interpreta en el dispositivo, actúa y responde hablando.
import { state, commit, saveItem, newItem, removeFrom, setDone } from './store.js';
import { interpret, HELP, itemLabel, describeWhen } from './lib/assistant.js';
import { h, button, openDialog, toast } from './dom.js';
import { toKey } from './lib/dates.js';
import { pauseAudio, resumeAudio } from './alarms.js';
import { startFocus } from './views/focus.js';
import { unstuck } from './views/today.js';
import { editItem } from './views/editor.js';
import { active, tokenValid, linked, fetchMail, syncAll, calendarEvents, reconnect } from './google.js';
import { jarvisOn, rewriteWithJarvis, chatWithJarvis } from './jarvis.js';
import { macRemoteOn, askMac } from './macremote.js';
import { salute, cleanName } from './lib/greeting.js';
import { controlCommand, guessLanguage } from './lib/wake.js';
import { plain } from './lib/parser.js';
import { translateToEnglish } from './translate.js';

const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
const ctx = { lastId: null };
const messages = [];

// Idioma en que responde el asistente: inglés salvo que pidas español.
// Mientras atiende una orden del motor de voz del Mac, se responde en el idioma que use el motor.
let langOverride = null;
export const replyLang = () => langOverride || (state.settings.replyLang === 'es' ? 'es' : 'en');
const t = (es, en) => (replyLang() === 'en' ? en : es);

// Avisos para el modo manos libres y la interfaz: 'speaking', 'message', 'thinking', 'blocked', 'sleep'.
export const voiceEvents = new EventTarget();
const emit = (type, detail) => voiceEvents.dispatchEvent(new CustomEvent(type, { detail }));
export const lastMessages = (n = 3) => messages.slice(-n);
let panel = null;
let recognition = null;
let listenTimer = null;

// Lo que ha pasado con la voz en esta sesión, para el diagnóstico.
export const diag = { lastError: null, lastErrorAt: null, heard: null, micPermission: null, spokeAt: 0, starts: 0 };

export const canListen = () => !!Recognition;
const isInstalled = () => window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone === true;

// ---------- Explicaciones de errores (iPhone) ----------

export const ERRORS = {
  'not-allowed': {
    title: 'El iPhone no ha dado permiso a KYRO para usar el micrófono o el reconocimiento de voz.',
    steps: [
      'Abre Ajustes → Apps → Safari → Micrófono y elige «Preguntar» o «Permitir».',
      'Abre Ajustes → Privacidad y seguridad → Reconocimiento de voz y, si aparece Safari, actívalo.',
      'Cierra KYRO del todo (desliza hacia arriba) y vuelve a abrirla.',
      'Pulsa «Permitir micrófono» aquí abajo y acepta los avisos del iPhone.',
    ],
  },
  'service-not-allowed': {
    title: 'El reconocimiento de voz del iPhone está desactivado.',
    steps: [
      'Abre Ajustes → General → Teclado y activa «Activar dictado».',
      'En la misma pantalla, en «Idiomas de dictado», deja marcado Español.',
      'Si tienes restricciones: Ajustes → Tiempo de uso → Restricciones de contenido y privacidad → Apps permitidas → activa «Siri y Dictado».',
      'Cierra KYRO del todo y vuelve a abrirla.',
    ],
  },
  'audio-capture': {
    title: 'El iPhone no pudo abrir el micrófono.',
    steps: [
      'Comprueba que ninguna otra app lo esté usando (una llamada, una nota de voz, un vídeo).',
      'Si pasa justo después de que KYRO te responda hablando, desactiva «El asistente responde en voz alta» en Más → Avisos y datos.',
      'Cierra KYRO del todo y vuelve a abrirla.',
    ],
  },
  network: {
    title: 'El dictado del iPhone necesita conexión a internet en este momento.',
    steps: ['Conéctate a wifi o datos móviles y vuelve a intentarlo.'],
  },
  'language-not-supported': {
    title: 'El iPhone no tiene el español para dictado.',
    steps: ['Abre Ajustes → General → Teclado → Idiomas de dictado y marca Español.'],
  },
  'no-speech': {
    title: 'No te oí.',
    steps: ['Habla justo después de tocar el botón, cerca del teléfono.'],
  },
  unsupported: {
    title: 'Esta versión del iPhone no deja a las apps instaladas reconocer la voz directamente.',
    steps: [
      'Actualiza el iPhone en Ajustes → General → Actualización de software.',
      'Mientras tanto, abre el asistente, toca el campo de texto y pulsa el micrófono 🎙 del teclado para dictar.',
    ],
  },
};

// ---------- Voz de respuesta ----------

// Idioma del dictado: siempre español (es lo que hablas).
export const speechLang = () => {
  const lang = navigator.language || 'es-ES';
  return /^es\b/i.test(lang) ? lang : 'es-ES';
};

window.speechSynthesis?.getVoices?.();
window.speechSynthesis?.addEventListener?.('voiceschanged', () => {});

// Voces de broma de macOS («Bubbles», «Zarvox»…): no sirven para conversar.
const NOVELTY = /^(albert|bad news|bahh|bells|boing|bubbles|cellos|good news|jester|organ|superstar|trinoids|whisper|wobble|zarvox)\b/i;
// Voces antiguas o caricaturescas: solo si no hay otra.
const ROBOTIC = /^(fred|junior|kathy|ralph|eddy|flo|grandma|grandpa|reed|rocko|sandy|shelley)\b/i;

export const englishVoices = () => (window.speechSynthesis?.getVoices?.() || [])
  .filter((v) => /^en([-_]|$)/i.test(v.lang) && !NOVELTY.test(v.name));

// Voz inglesa más natural disponible: la elegida en ajustes, o las «Premium/Mejorada/Natural» primero.
function bestEnglish() {
  const english = englishVoices();
  const chosen = state.settings.enVoice && english.find((v) => v.name === state.settings.enVoice);
  if (chosen) return chosen;
  const score = (v) => (/premium|enhanced|mejorada|natural|neural|siri/i.test(v.name) ? 6 : 0)
    + (/^google us english/i.test(v.name) ? 4 : 0)
    + (/^en[-_]us/i.test(v.lang) ? 2 : /^en[-_]gb/i.test(v.lang) ? 1 : 0)
    + (/^(samantha|ava|zoe|evan|nathan|allison|susan|tom|daniel|serena|jamie|karen|moira)\b/i.test(v.name) ? 2 : 0)
    - (ROBOTIC.test(v.name) ? 5 : 0);
  return [...english].sort((a, b) => score(b) - score(a))[0] || null;
}

export function pickVoice(lang = 'es') {
  if (lang === 'en') return bestEnglish();
  const all = window.speechSynthesis?.getVoices?.() || [];
  const spanish = all.filter((v) => /^es/i.test(v.lang));
  const want = speechLang().toLowerCase().replace('_', '-');
  return spanish.find((v) => v.lang.toLowerCase().replace('_', '-') === want)
    || spanish.find((v) => /^es[-_]es/i.test(v.lang)) || spanish[0] || null;
}

let speaking = false;
let speakGen = 0;
let blocked = null; // lo que no se pudo decir porque el navegador pide antes un toque

export const speakingNow = () => speaking;
export const voiceBlocked = () => !!blocked;

const setSpeaking = (on) => { if (speaking !== on) { speaking = on; emit('speaking', on); } };

// Respuestas de JARVIS del Mac en audio (voz de macOS): en iPhone suenan aunque Safari no deje hablar
// a la web, y también con el iPhone en silencio. Un solo elemento: tras sonar una vez con un toque,
// Safari le deja sonar solo.
let replyAudio = null;
const audioEl = () => (replyAudio ||= Object.assign(new Audio(), { preload: 'auto' }));
// 0,1 s de silencio (WAV): para desbloquear el elemento con un toque sin que se oiga nada.
const SILENCE = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=';

/** Corta lo que esté diciendo. */
export function stopSpeaking() {
  speakGen += 1;
  try { speechSynthesis.cancel(); } catch { /* nada */ }
  try { replyAudio?.pause(); } catch { /* nada */ }
  setSpeaking(false);
}

/** Reproduce la respuesta del Mac. Si Safari no deja, queda pendiente para el siguiente toque. */
export function playReply(src, text, force = false) {
  if (!state.settings.voiceReplies && !force) return false;
  try { speechSynthesis.cancel(); } catch { /* nada */ }
  const el = audioEl();
  const gen = ++speakGen;
  const mine = () => gen === speakGen;
  el.onplaying = () => { if (!mine()) return; if (blocked) { blocked = null; emit('blocked', false); } setSpeaking(true); };
  el.onended = () => { if (mine()) setSpeaking(false); };
  el.onerror = () => { if (mine()) { setSpeaking(false); speak(text); } }; // sin audio: la voz del navegador
  el.src = src;
  diag.spokeAt = Date.now();
  // Ocupado desde ya: si no, el manos libres del iPhone vuelve a abrir el micrófono antes de que empiece
  // a sonar, y iOS corta el audio.
  setSpeaking(true);
  el.play().catch((error) => {
    if (!mine()) return;
    setSpeaking(false);
    diag.lastError = `audio: ${error?.name || error}`;
    if (error?.name === 'NotAllowedError') { blocked = { text, audio: src }; emit('blocked', true); return; }
    add('bot', `(No pude reproducir el audio: ${error?.name || error})`);
    speak(text);
  });
  return true;
}

export function speak(text, force = false, lang = replyLang()) {
  if ((!state.settings.voiceReplies && !force) || !window.speechSynthesis || !text) return false;
  try {
    speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text.replace(/[«»“”]/g, ''));
    const voice = pickVoice(lang);
    utterance.lang = voice?.lang || (lang === 'en' ? 'en-US' : speechLang());
    if (voice) utterance.voice = voice;
    utterance.rate = lang === 'en' ? 1 : 1.05;
    // Cada frase lleva su número: los avisos de una frase cortada no deben afectar a la siguiente.
    const gen = ++speakGen;
    const mine = () => gen === speakGen;
    let started = false;
    utterance.onstart = () => { if (!mine()) return; started = true; if (blocked) { blocked = null; emit('blocked', false); } setSpeaking(true); };
    utterance.onend = () => { if (mine()) setSpeaking(false); };
    utterance.onerror = (event) => {
      if (!mine()) return;
      setSpeaking(false);
      if (event.error === 'not-allowed') { blocked = { text, lang }; emit('blocked', true); }
    };
    speechSynthesis.speak(utterance);
    diag.spokeAt = Date.now();
    // Safari no avisa cuando no deja hablar: si no empieza en unos segundos, se guarda para el siguiente toque.
    setTimeout(() => {
      if (mine() && !started && !speechSynthesis.speaking) { try { speechSynthesis.cancel(); } catch { /* nada */ } blocked = { text, lang }; emit('blocked', true); }
    }, 4000);
    return true;
  } catch { return false; }
}

/** Dice lo que quedó bloqueado. Llamar desde un toque que no sea el micrófono. */
export function replayBlocked() {
  if (!blocked) return false;
  const { text, lang, audio } = blocked;
  blocked = null;
  emit('blocked', false);
  if (audio) playReply(audio, text); else speak(text, true, lang);
  return true;
}

// En iPhone la primera frase hablada tiene que salir de un toque.
// Nunca se hace en el toque del micrófono: reproducir audio justo antes impide escuchar.
export function unlockSpeech() {
  try {
    const el = audioEl();
    if (!el.src) { el.src = SILENCE; el.play().catch(() => {}); }
  } catch { /* nada */ }
  try {
    const silent = new SpeechSynthesisUtterance(' ');
    silent.volume = 0;
    speechSynthesis.speak(silent);
  } catch { /* nada */ }
}

const quietAudio = () => {
  try { if (speechSynthesis.speaking || speechSynthesis.pending) speechSynthesis.cancel(); } catch { /* nada */ }
  try { replyAudio?.pause(); } catch { /* nada */ }
  pauseAudio();
};

// ---------- Reconocimiento ----------

// Escucha una frase. Llamar SIEMPRE directamente desde un toque.
export function listenOnce({ onPartial, onFinal, onError, onState } = {}) {
  if (!Recognition) { onError?.('unsupported'); return null; }
  quietAudio();
  let r;
  try {
    r = new Recognition(); // uno nuevo cada vez: reutilizarlo falla en iPhone
  } catch {
    onError?.('unsupported');
    return null;
  }
  r.lang = speechLang();
  r.interimResults = true;
  r.continuous = false;
  r.maxAlternatives = 1;
  let heard = '';
  let done = false;
  let failed = false;
  const finish = () => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    resumeAudio();
    if (heard) { diag.heard = heard; onFinal?.(heard); }
    onState?.('idle');
  };
  r.onaudiostart = () => onState?.('listening');
  r.onresult = (event) => {
    heard = Array.from(event.results).map((res) => res[0].transcript).join(' ').trim();
    onPartial?.(heard);
    if (event.results[event.results.length - 1].isFinal) { try { r.stop(); } catch { /* nada */ } }
  };
  r.onerror = (event) => {
    if (event.error === 'aborted') return;
    failed = true;
    diag.lastError = event.error;
    diag.lastErrorAt = Date.now();
    onError?.(event.error);
  };
  r.onend = () => { if (!failed || heard) finish(); else { done = true; clearTimeout(timer); resumeAudio(); onState?.('idle'); } };
  const timer = setTimeout(() => { try { r.stop(); } catch { /* nada */ } }, 15000);
  try {
    r.start();
    diag.starts += 1;
    onState?.('starting');
  } catch (error) {
    clearTimeout(timer);
    resumeAudio();
    diag.lastError = error?.name === 'NotAllowedError' ? 'not-allowed' : 'audio-capture';
    diag.lastErrorAt = Date.now();
    onError?.(diag.lastError);
    return null;
  }
  return r;
}

// Pide el permiso del micrófono del iPhone de forma explícita.
export async function requestMicrophone() {
  if (!navigator.mediaDevices?.getUserMedia) return { ok: false, error: 'unsupported' };
  quietAudio();
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    stream.getTracks().forEach((t) => t.stop());
    diag.micPermission = 'granted';
    return { ok: true };
  } catch (error) {
    diag.micPermission = error?.name || 'error';
    return { ok: false, error: error?.name === 'NotAllowedError' ? 'not-allowed' : 'audio-capture' };
  } finally {
    resumeAudio();
  }
}

export async function microphoneState() {
  try {
    const status = await navigator.permissions?.query({ name: 'microphone' });
    return status?.state || null;
  } catch {
    return null;
  }
}

// ---------- Conversación ----------

function setStatus(text) {
  if (panel) panel.status.textContent = text;
}

function renderLog() {
  if (!panel) return;
  panel.log.replaceChildren(...messages.slice(-8).map((m) => h('div', { class: `bubble ${m.who}` },
    h('p', { lang: m.who === 'bot' ? replyLang() : 'es' }, m.text),
    m.en && h('p', { class: 'bubble-en', lang: 'en' }, `EN · ${m.en}`, m.engine === 'jarvis' ? ' (aprox.)' : ''),
    m.actions?.length > 0 && h('div', { class: 'row' }, m.actions.map((a, i) => button(a.label, () => runAction(m, i), a.cls || 'chip'))))));
  panel.log.scrollTop = panel.log.scrollHeight;
}

function runAction(m, i) {
  const a = m.actions?.[i];
  if (!a) return;
  if (!a.keep) m.actions = null; // cada botón sirve una sola vez
  renderLog();
  emit('message');
  a.fn();
}

function add(who, text, actions, extra = {}) {
  const { audio, ...rest } = extra; // el audio no se guarda en la conversación (pesa)
  const message = { who, text, actions, at: Date.now(), ...rest };
  messages.push(message);
  if (messages.length > 30) messages.splice(0, messages.length - 30);
  renderLog();
  emit('message');
  return message;
}

function reply(text, actions, extra) {
  add('bot', text, actions, extra);
  // Orden que llegó del motor de voz del Mac: la respuesta la dice él, no el navegador.
  if (capture) { capture({ text, ask: extra?.ask || null }); return; }
  if (extra?.audio) playReply(extra.audio, text); else speak(text);
}

// ---------- Órdenes del motor de voz del Mac (voice/kyro_voice) ----------
// El motor oye «Hey KYRO, recuérdame…» y pasa la frase a esta página, que tiene tus tareas y tu Google.
// Se ejecuta con las mismas reglas que el asistente (confirmación para borrar, deshacer) y se devuelve
// el texto de la respuesta, más si se está preguntando algo («¿Lo borro?», «¿Cuál?»).
let capture = null;

export function runFromEngine(text, lang) {
  return new Promise((resolve) => {
    let finished = false;
    let thinking = false;
    const finish = (result) => {
      if (finished) return;
      finished = true;
      capture = null;
      langOverride = null;
      voiceEvents.removeEventListener('thinking', onThinking);
      resolve(result);
    };
    const onThinking = (e) => { thinking = e.detail; };
    voiceEvents.addEventListener('thinking', onThinking);
    langOverride = lang === 'es' ? 'es' : 'en';
    capture = finish;
    try {
      handle(text, undefined, { source: 'handsfree' });
    } catch (error) {
      console.error(error);
      finish({ text: t('Algo falló en la app.', 'Something went wrong in the app.'), ask: null });
      return;
    }
    // Acciones sin respuesta hablada (empezar un enfoque, «estoy bloqueado») o que tardan (correo, OpenJarvis).
    const started = Date.now();
    const check = () => {
      if (finished) return;
      if (thinking && Date.now() - started < 20000) { setTimeout(check, 300); return; }
      if (Date.now() - started > 1500) finish({ text: t('Hecho. Míralo en la app.', 'Done. Have a look at the app.'), ask: null });
      else setTimeout(check, 300);
    };
    setTimeout(check, 300);
  });
}

// Traduce al inglés lo que has dicho, sin esperar: la respuesta no depende de la traducción.
function translateMine(message) {
  if (state.settings.translate === false || guessLanguage(message.text) === 'en') return;
  translateToEnglish(message.text).then((result) => {
    if (result?.text && result.engine !== 'none') Object.assign(message, { en: result.text, engine: result.engine });
    else if (!result) message.noTranslator = true;
    renderLog();
    emit('message');
  }).catch(() => { message.noTranslator = true; emit('message'); });
}

// Responder a una pregunta pendiente con la voz: «sí», «no», «el segundo»…
const YES = /^(?:si|vale|hazlo|claro|correcto|eso es|adelante|confirmo|confirmado|dale|venga|ok|okay|okey|yes|yeah|sure|perfecto|borralo|apuntalo)\b/;
const NO = /^(?:no|nop|cancela|cancelar|dejalo|mejor no|nada|olvidalo|no lo hagas)\b/;
const ORDINALS = [/^(?:el |la )?(?:primer[oa]?|uno|una|1)\b/, /^(?:el |la )?(?:segund[oa]|dos|2)\b/, /^(?:el |la )?(?:tercer[oa]?|tres|3)\b/, /^(?:el |la )?(?:cuart[oa]|cuatro|4)\b/];

function answerPending(text) {
  const asked = [...messages].reverse().find((m) => m.who === 'bot');
  if (!asked?.ask || !asked.actions?.length || Date.now() - asked.at > 120000) return false;
  const n = plain(text).replace(/[¿?¡!.,]/g, ' ').replace(/\s+/g, ' ').trim();
  if (asked.ask === 'confirm') {
    if (YES.test(n)) { runAction(asked, 0); return true; }
    if (NO.test(n)) { runAction(asked, asked.actions.length - 1); return true; }
  }
  if (asked.ask === 'choose') {
    const index = /^(?:el |la )?ultim[oa]\b/.test(n) ? asked.actions.length - 1 : ORDINALS.findIndex((re) => re.test(n));
    if (index >= 0 && asked.actions[index]) { runAction(asked, index); return true; }
    if (NO.test(n)) { asked.actions = null; reply(t('Vale, lo dejo.', "Okay, I'll leave it.")); return true; }
  }
  return false;
}

function undoable(label, undo) {
  const entry = { label, undo };
  ctx.history = [...(ctx.history || []), entry].slice(-20);
  return { label: 'Deshacer', fn: () => runUndo(entry) };
}

function runUndo(entry) {
  const list = ctx.history || [];
  const target = entry || list.at(-1);
  if (!target || !list.includes(target)) return reply(t('No hay nada que deshacer.', "There's nothing to undo."));
  ctx.history = list.filter((e) => e !== target);
  target.undo();
  reply(t(`Deshecho: ${target.label}.`, 'Done, I undid that.'));
}

const findItem = (id) => state.items.find((i) => i.id === id);
const editAction = (id) => ({ label: 'Editar', fn: () => { const item = findItem(id); closeAssistant(); if (item) editItem(item); } });

function perform(action, text, opts = {}) {
  const today = toKey(new Date());
  const en = replyLang() === 'en';
  switch (action.type) {
    case 'create': {
      // En manos libres, lo que no se pidió apuntar puede ser una conversación de fondo: se pregunta antes.
      if (opts.source === 'handsfree' && !action.explicit && !opts.confirmed) {
        return reply(t(`¿Lo apunto: «${action.item.title}», ${describeWhen(action.item, today)}?`, `Should I note down “${action.item.title}”, ${describeWhen(action.item, today, true)}?`), [
          { label: 'Sí, apúntalo', cls: 'chip primary', fn: () => perform(action, text, { ...opts, confirmed: true }) },
          { label: 'No', fn: () => reply(t('Vale, no lo apunto.', "Okay, I won't note it.")) },
        ], { ask: 'confirm' });
      }
      const item = newItem({ ...action.item });
      saveItem(item);
      ctx.lastId = item.id;
      return reply(action.reply, [undoable(`apuntar «${item.title}»`, () => removeFrom('items', item.id)), editAction(item.id)]);
    }
    case 'update': {
      const old = findItem(action.id);
      if (!old) return reply(t('Eso ya no existe.', "That doesn't exist anymore."));
      const before = structuredClone(old);
      saveItem({ ...old, ...action.changes });
      ctx.lastId = action.id;
      return reply(action.reply, [undoable(`el cambio en «${old.title}»`, () => saveItem(before)), editAction(action.id)]);
    }
    case 'done': {
      setDone(action.id, action.date, true);
      ctx.lastId = action.id;
      const title = findItem(action.id)?.title || '';
      return reply(action.reply, [undoable(`marcar «${title}»`, () => setDone(action.id, action.date, false))]);
    }
    case 'delete': {
      ctx.lastId = action.id;
      const title = findItem(action.id)?.title || '';
      return reply(action.reply, [
        { label: 'Sí, bórralo', cls: 'chip danger', fn: () => {
          const restore = removeFrom('items', action.id);
          ctx.lastId = null;
          reply(t(`Borrado: ${title}.`, `Deleted: ${title}.`), [undoable(`borrar «${title}»`, restore)]);
        } },
        { label: 'No', fn: () => reply(t('Vale, no lo borro.', "Okay, I won't delete it.")) },
      ], { ask: 'confirm' });
    }
    case 'choose':
      return reply(action.reply, action.candidates.map(findItem).filter(Boolean)
        .map((item) => ({ label: itemLabel(item, today, en), fn: () => handle(text, item.id, opts) })), { ask: 'choose' });
    case 'focus':
      speak(action.reply);
      closeAssistant();
      startFocus(action.title, action.minutes, action.itemId);
      location.hash = '#/enfoque';
      return undefined;
    case 'stuck':
      closeAssistant();
      unstuck();
      return undefined;
    case 'undo':
      return runUndo();
    case 'mail':
      if (!active('gmail')) return reply(t('Gmail no está conectado. Puedes conectarlo en Más → Google.', "Gmail isn't connected. You can connect it in Más → Google."), [{ label: 'Abrir Google', fn: () => { closeAssistant(); location.hash = '#/google'; } }]);
      if (!tokenValid()) return reply(t('Tengo que renovar el acceso a Google. Toca reconectar y vuelve a preguntarme.', 'I need to renew access to Google. Tap reconnect and ask me again.'), [{ label: 'Reconectar', fn: reconnect }]);
      add('bot', t('Mirando tu correo…', 'Checking your email…'));
      emit('thinking', true); // la respuesta llega cuando conteste Gmail
      fetchMail().finally(() => emit('thinking', false)).then((list) => {
        if (!list.length) return reply(t('No tienes correos importantes sin leer. 🙌', 'No unread important emails. 🙌'));
        const top = list.slice(0, 3).map((m) => `${m.from}: ${m.subject}`).join('; ');
        return reply(t(`Tienes ${list.length === 1 ? 'un correo importante' : `${list.length} correos importantes`} sin leer. ${top}.`,
          `You have ${list.length === 1 ? 'one important email' : `${list.length} important emails`} unread. ${top}.`), [{ label: 'Ver correos', fn: () => { closeAssistant(); location.hash = '#/correo'; } }]);
      }).catch(() => reply(t('No pude leer el correo ahora. Comprueba la conexión.', "I couldn't read your email right now. Check your connection.")));
      return undefined;
    case 'sync':
      if (!linked()) return reply(t('Google no está conectado. Puedes conectarlo en Más → Google.', "Google isn't connected. You can connect it in Más → Google."));
      if (!tokenValid()) return reply(t('Tengo que renovar el acceso a Google.', 'I need to renew access to Google.'), [{ label: 'Reconectar', fn: reconnect }]);
      emit('thinking', true);
      syncAll().finally(() => emit('thinking', false)).then(() => reply(t('Listo, todo sincronizado con Google.', 'Done, everything is synced with Google.')));
      return undefined;
    case 'help':
      if (panel) panel.examples.open = true;
      return reply(action.reply);
    default:
      if (action.focusId) ctx.lastId = action.focusId;
      return reply(action.reply);
  }
}

const understand = (text, forceId) => interpret(text, state, new Date(), { lastId: ctx.lastId, forceId, events: calendarEvents(), lang: replyLang() });

// Órdenes sobre la propia conversación: idioma, traducción, callar, dejar de escuchar.
function runControl(control) {
  if (control.type === 'stop') { stopSpeaking(); return; }
  if (control.type === 'sleep') { emit('sleep'); reply(t('Vale, dejo de escuchar. Toca la burbuja cuando me necesites.', "Okay, I'll stop listening. Tap the bubble when you need me.")); return; }
  if (control.type === 'lang') {
    commit((s) => { s.settings.replyLang = control.lang; });
    reply(control.lang === 'en' ? "Sure, I'll answer in English from now on." : 'Claro, a partir de ahora te respondo en español.');
    return;
  }
  if (control.type === 'translate') {
    commit((s) => { s.settings.translate = control.on; });
    reply(control.on ? t('Vale, vuelvo a traducir al inglés lo que dices.', "Okay, I'll translate what you say into English again.")
      : t('Vale, dejo de traducir lo que dices.', "Okay, I'll stop translating what you say."));
  }
}

/**
 * Atiende una frase: la apunta en la conversación, la traduce y la ejecuta.
 * `opts.source === 'handsfree'`: llegó sin tocar nada (manos libres).
 */
export function handle(text, forceId, opts = {}) {
  const clean = String(text || '').trim();
  if (!clean) return;
  if (!forceId) {
    translateMine(add('me', clean));
    if (answerPending(clean)) return;
    const control = controlCommand(clean);
    if (control) { runControl(control); return; }
    // JARVIS del Mac (desde el iPhone): primero decide el Mac; si es de la agenda, sigue aquí.
    if (!capture && !opts.local && macRemoteOn()) { viaMac(clean, opts); return; }
  }
  runLocal(clean, forceId, opts);
}

function runLocal(clean, forceId, opts = {}) {
  try {
    const result = understand(clean, forceId);
    if (result.type === 'unknown' && !forceId && jarvisOn()) { askJarvis(clean, result, opts); return; }
    perform(result, clean, opts);
  } catch (error) {
    console.error(error);
    reply(t('Algo falló al entender eso. Prueba a decirlo de otra forma.', 'Something went wrong understanding that. Try saying it another way.'));
  }
}

// Pregunta al Mac. Lo de la agenda (o si el Mac no está) lo hace esta app con sus reglas.
function viaMac(clean, opts) {
  setStatus('Preguntando a JARVIS en tu Mac…');
  emit('thinking', true);
  const done = () => { setStatus(''); emit('thinking', false); };
  askMac(clean, replyLang(), true).then((answer) => {
    if (answer?.local || !answer?.text) { done(); runLocal(clean, undefined, opts); return; }
    const sites = (Array.isArray(answer.sources) ? answer.sources : []).map((s) => String(s?.site || '')).filter(Boolean);
    let text = String(answer.text);
    if (answer.briefing) {
      // El resumen del Mac trae Google; tus tareas de hoy están en esta app.
      const today = understand(replyLang() === 'en' ? 'what do I have today' : 'qué tengo hoy');
      if (today?.reply && today.type !== 'unknown') text = `${text} ${today.reply}`;
    }
    // Con lo que añade la app (tareas de hoy), el audio del Mac ya no coincide: entonces habla el navegador.
    const audio = typeof answer.audio === 'string' && answer.audio.startsWith('data:audio/') && text === String(answer.text) ? answer.audio : '';
    // «Oír otra vez»: un toque siempre deja sonar el audio (sirve también para saber si el problema es el volumen).
    const again = audio ? [{ label: t('🔊 Oír otra vez', '🔊 Play again'), keep: true, fn: () => playReply(audio, text, true) }] : null;
    reply(text, again, { from: 'jarvis', ...(sites.length ? { sources: sites } : {}), ...(audio ? { audio } : {}) });
    done(); // después de empezar a hablar: así no se vuelve a escuchar encima de la respuesta
  }).catch((error) => {
    done();
    console.warn('KYRO: el Mac no contestó', error);
    add('bot', t(`(Sin JARVIS del Mac: ${error.message})`, `(Mac JARVIS unavailable: ${error.message})`));
    runLocal(clean, undefined, opts);
  });
}

const CHANGES = ['create', 'update', 'done'];

// Qué haría exactamente, para poder ver el error antes de aceptarlo.
function preview(result) {
  const today = toKey(new Date());
  if (replyLang() === 'en') {
    if (result.type === 'create') return `I'd note “${result.item.title}”, ${describeWhen(result.item, today, true)}.`;
    if (result.type === 'done') return `I'd check off “${findItem(result.id)?.title || 'that task'}”.`;
    return `It would end up like this: ${result.reply.replace(/^(Done\.|Got it:)\s*/, '')}`;
  }
  if (result.type === 'create') return `Apuntaría «${result.item.title}», ${describeWhen(result.item, today)}.`;
  if (result.type === 'done') return `Marcaría como hecha «${findItem(result.id)?.title || 'esa tarea'}».`;
  return `Quedaría así: ${result.reply.replace(/^(Listo\.|Anotado:)\s*/, '')}`;
}

// Lo último hablado, para que OpenJarvis siga el hilo de la conversación.
const chatHistory = () => messages.slice(-7, -1).filter((m) => m.text)
  .map((m) => ({ role: m.who === 'me' ? 'user' : 'assistant', content: m.text }));

// Si las reglas no entienden, OpenJarvis reescribe la frase y se enseña antes de hacer nada:
// el modelo pequeño se equivoca a veces y un aviso mal puesto es peor que ninguno.
// Si no es una orden, OpenJarvis contesta como conversación.
function askJarvis(clean, fallback, opts = {}) {
  setStatus('Pensando con OpenJarvis…');
  emit('thinking', true);
  const done = () => { setStatus(''); emit('thinking', false); };
  rewriteWithJarvis(clean).then(async (rewritten) => {
    const result = rewritten ? understand(rewritten) : null;
    if (!result || result.type === 'unknown') {
      const answer = await chatWithJarvis(clean, replyLang(), chatHistory());
      done();
      return reply(answer || fallback.reply, null, { from: 'jarvis' });
    }
    done();
    // Preguntas, ayuda y lo que ya pide su propia confirmación no cambian nada todavía.
    if (!CHANGES.includes(result.type)) {
      add('bot', t(`OpenJarvis lo entendió como: «${rewritten}».`, `OpenJarvis understood it as: “${rewritten}”.`));
      return perform(result, rewritten, { ...opts, confirmed: true });
    }
    return reply(t(`Con ayuda de OpenJarvis entendí: «${rewritten}». ${preview(result)} ¿Lo hago así?`, `With OpenJarvis's help I understood: “${rewritten}”. ${preview(result)} Should I go ahead?`), [
      { label: 'Sí, hazlo', cls: 'chip primary', fn: () => {
        try { perform(understand(rewritten), rewritten, { ...opts, confirmed: true }); } catch (error) { console.error(error); reply(t('Algo falló. Prueba a decirlo de otra forma.', 'Something went wrong. Try saying it another way.')); }
      } },
      { label: 'No', fn: () => reply(t('Vale, no hago nada. Prueba a decirlo de otra forma o apúntalo a mano.', "Okay, I won't do anything. Try saying it another way, or add it by hand.")) },
    ], { ask: 'confirm' });
  }).catch((error) => {
    done();
    reply(`${fallback.reply} (${error.message})`);
  });
}

// ---------- Micrófono dentro del asistente ----------

function updateMic() {
  if (!panel) return;
  panel.mic.hidden = !canListen();
  panel.mic.classList.toggle('listening', !!recognition);
  panel.mic.textContent = recognition ? '⏹ Parar' : '🎙️ Hablar';
}

function showError(code) {
  const info = ERRORS[code] || { title: `No pude escucharte (${code}).`, steps: [] };
  if (code === 'no-speech') { setStatus('No te oí. Toca «Hablar» y habla enseguida.'); return; }
  setStatus('');
  add('bot', info.title, [
    { label: 'Cómo arreglarlo', cls: 'chip primary', keep: true, fn: () => { closeAssistant(); location.hash = '#/voz'; } },
    { label: 'Escribir', keep: true, fn: () => panel?.input.focus() },
  ]);
}

function startListening() {
  if (recognition) return;
  recognition = listenOnce({
    onState: (s) => {
      if (s === 'starting') setStatus('Abriendo el micrófono…');
      if (s === 'listening') setStatus('Escuchando… habla ahora');
      if (s === 'idle') { recognition = null; if (/^(Abriendo|Escuchando)/.test(panel?.status.textContent || '')) setStatus(''); updateMic(); }
    },
    onPartial: (text) => setStatus(`«${text}»`),
    onFinal: (text) => { setStatus(''); handle(text); },
    onError: (code) => { recognition = null; updateMic(); showError(code); },
  });
  updateMic();
}

function stopListening() {
  try { recognition?.stop(); } catch { /* ya parado */ }
}

// ---------- Panel ----------

export function closeAssistant() {
  panel?.dialog.close();
}

export function openAssistant({ listen = true } = {}) {
  if (!panel) {
    openDialog('Asistente', () => {
      const status = h('p', { class: 'assistant-status', 'aria-live': 'polite' });
      const log = h('div', { class: 'assistant-log', role: 'log', 'aria-live': 'polite' });
      const input = h('input', { id: 'assistant-input', maxlength: 300, placeholder: 'Escribe o dicta una orden', enterkeyhint: 'send', autocomplete: 'off' });
      const mic = button('🎙️ Hablar', () => (recognition ? stopListening() : startListening()), 'primary mic-big', { 'data-voice': '' });
      const examples = h('details', { class: 'card' }, h('summary', null, 'Qué puedo decir'),
        h('div', { class: 'examples' }, HELP.map((text) => button(text, () => { input.value = text; input.focus(); }, 'chip'))),
        h('p', { class: 'hint' }, 'El reconocimiento de voz lo hace el sistema de tu teléfono (en iPhone, Apple). KYRO interpreta las órdenes en el propio dispositivo.'));
      const form = h('form', {
        class: 'park',
        onsubmit: (e) => {
          e.preventDefault();
          unlockSpeech();
          const value = input.value;
          input.value = '';
          handle(value);
        },
      }, input, h('button', { type: 'submit' }, 'Enviar'));
      panel = { status, log, input, mic, examples, dialog: null };
      return [log, status, h('div', { class: 'row center' }, mic), form,
        h('p', { class: 'hint center' }, canListen() ? '¿No te oye? ' : 'Este iPhone no deja escuchar directamente. ', h('a', { href: '#/voz', onclick: () => closeAssistant() }, 'Configurar voz')),
        examples];
    });
    panel.dialog = panel.log.closest('dialog');
    panel.dialog.classList.add('assistant');
    panel.dialog.addEventListener('close', () => {
      try { recognition?.abort(); } catch { /* nada */ }
      recognition = null;
      resumeAudio();
      panel = null;
    });
    if (!messages.length) {
      const name = cleanName(state.settings.name);
      add('bot', `${salute(new Date(), replyLang() === 'en')}${name ? `, ${name}` : ''}. ${t('Toca «Hablar» y dime qué quieres apuntar o cambiar.', 'Tap «Hablar» and tell me what to note down or change.')}`);
    }
    else renderLog();
  }
  updateMic();
  if (listen && canListen()) startListening();
  else if (!canListen()) showError('unsupported');
}

// ---------- Pantalla «Configurar voz» ----------

const line = (label, value, ok) => h('li', { class: 'item diag' }, h('span', null, label), h('strong', { class: ok === true ? 'ok' : ok === false ? 'bad' : '' }, value));

export function renderVoiceSetup() {
  const statusBox = h('ul', { class: 'items diag-list' });
  const drawStatus = async () => {
    const voice = pickVoice();
    const mic = await microphoneState();
    const micText = { granted: 'permitido', denied: 'denegado', prompt: 'lo pedirá al usarlo' }[mic] || (diag.micPermission === 'granted' ? 'permitido' : 'sin comprobar');
    statusBox.replaceChildren(...[
      line('App instalada en inicio', isInstalled() ? 'sí' : 'no', null),
      line('Reconocimiento de voz', canListen() ? 'disponible' : 'no disponible', canListen()),
      line('Micrófono', micText, mic === 'granted' || diag.micPermission === 'granted' ? true : mic === 'denied' ? false : null),
      line('Voz en español para responder', voice ? voice.name : 'no encontrada', !!voice),
      diag.heard && line('Última frase oída', `«${diag.heard}»`, true),
      diag.lastError && line('Último error', diag.lastError, false),
    ].filter(Boolean));
  };
  drawStatus();
  window.speechSynthesis?.addEventListener?.('voiceschanged', drawStatus, { once: true });

  const result = h('div', { 'aria-live': 'polite' });
  const showResult = (ok, title, steps = []) => {
    result.replaceChildren(h('div', { class: ok ? 'result ok-box' : 'warn' },
      h('p', null, h('strong', null, title)),
      steps.length > 0 && h('ol', null, steps.map((s) => h('li', null, s)))));
    drawStatus();
  };
  const explain = (code) => { const info = ERRORS[code] || { title: `Error: ${code}`, steps: [] }; showResult(false, info.title, info.steps); };

  const micButton = button('🎙️ 1. Permitir micrófono', async () => {
    showResult(true, 'Pidiendo permiso… acepta el aviso del iPhone.');
    const res = await requestMicrophone();
    if (res.ok) showResult(true, '✅ Micrófono permitido. Ahora pulsa «Probar reconocimiento».');
    else explain(res.error);
  }, 'primary wide', { 'data-voice': '' });

  let testing = null;
  const live = h('p', { class: 'assistant-status' });
  const testButton = button('🗣️ 2. Probar reconocimiento', () => {
    if (testing) { try { testing.stop(); } catch { /* nada */ } return; }
    result.replaceChildren();
    live.textContent = '';
    testing = listenOnce({
      onState: (s) => {
        if (s === 'starting') { live.textContent = 'Abriendo el micrófono…'; testButton.textContent = '⏹ Parar'; }
        if (s === 'listening') live.textContent = 'Escuchando… di «hola, ¿me oyes?»';
        if (s === 'idle') { testing = null; testButton.textContent = '🗣️ 2. Probar reconocimiento'; if (/^(Abriendo|Escuchando)/.test(live.textContent)) live.textContent = ''; drawStatus(); }
      },
      onPartial: (text) => { live.textContent = `«${text}»`; },
      onFinal: (text) => showResult(true, `✅ Te he entendido: «${text}». El asistente ya puede escucharte.`),
      onError: (code) => { testing = null; testButton.textContent = '🗣️ 2. Probar reconocimiento'; live.textContent = ''; explain(code); },
    });
    if (!testing && !canListen()) explain('unsupported');
  }, 'primary wide', { 'data-voice': '' });

  const speakButton = button('🔊 3. Probar voz de respuesta', () => {
    const voice = pickVoice();
    unlockSpeech();
    setTimeout(() => speak('Hola. Te oigo bien y te responderé así.', true), 50);
    showResult(!!voice, voice ? `Debería sonar la voz «${voice.name}». Si no suena, sube el volumen y quita el modo silencio.` : 'No encontré una voz en español.',
      voice ? [] : ['Abre Ajustes → Accesibilidad → Contenido leído → Voces → Español y descarga una voz.']);
  }, 'wide');

  const copyButton = button('📋 Copiar diagnóstico', async () => {
    const voice = pickVoice();
    const mic = await microphoneState();
    const text = [
      `KYRO · diagnóstico de voz · ${new Date().toISOString()}`,
      `Navegador: ${navigator.userAgent}`,
      `Instalada: ${isInstalled()}`,
      `SpeechRecognition: ${window.SpeechRecognition ? 'estándar' : window.webkitSpeechRecognition ? 'webkit' : 'no'}`,
      `getUserMedia: ${!!navigator.mediaDevices?.getUserMedia}`,
      `Permiso micrófono: ${mic ?? 'desconocido'} / prueba: ${diag.micPermission ?? '-'}`,
      `Voz española: ${voice ? `${voice.name} (${voice.lang})` : 'no'}`,
      `Intentos: ${diag.starts} · último error: ${diag.lastError ?? '-'} · oído: ${diag.heard ?? '-'}`,
    ].join('\n');
    try { await navigator.clipboard.writeText(text); toast('Diagnóstico copiado. Pégalo en el chat.'); } catch { showResult(true, 'No pude copiar. Haz una captura de pantalla de esta página.'); }
  }, 'ghost wide');

  return [
    h('p', null, h('a', { href: '#/mas' }, '← Más')),
    h('h1', null, 'Configurar voz'),
    h('p', { class: 'hint' }, 'Sigue los pasos en orden. KYRO no puede cambiar los ajustes del iPhone por ti, pero aquí te dice exactamente qué tocar.'),
    h('section', { class: 'block' }, h('h2', null, 'Estado'), statusBox),
    h('section', { class: 'block card' },
      h('h2', null, 'Antes de empezar, en el iPhone'),
      h('ol', null,
        h('li', null, 'Ajustes → General → Teclado → activa «Activar dictado» (y deja Español en «Idiomas de dictado»).'),
        h('li', null, 'Ajustes → Apps → Safari → Micrófono → «Preguntar» o «Permitir».'),
        h('li', null, 'Si acabas de cambiar algo, cierra KYRO del todo y vuelve a abrirla.'))),
    micButton,
    testButton,
    live,
    result,
    speakButton,
    copyButton,
  ];
}
