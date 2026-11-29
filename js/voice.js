// Asistente de voz: escucha, interpreta en el dispositivo, actúa y responde hablando.
import { state, saveItem, newItem, removeFrom, setDone } from './store.js';
import { interpret, HELP, itemLabel } from './lib/assistant.js';
import { h, button, openDialog } from './dom.js';
import { toKey } from './lib/dates.js';
import { unlockAudio } from './alarms.js';
import { startFocus } from './views/focus.js';
import { unstuck } from './views/today.js';
import { editItem } from './views/editor.js';

const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
let micBroken = false;
const ctx = { lastId: null };
const messages = [];
let panel = null;
let recognition = null;
let listenTimer = null;

export const canListen = () => !!Recognition && !micBroken;

// ---------- Voz ----------

const speechLang = () => {
  const lang = navigator.language || 'es-ES';
  return /^es\b/i.test(lang) ? lang : 'es-ES';
};

window.speechSynthesis?.getVoices?.();
window.speechSynthesis?.addEventListener?.('voiceschanged', () => {});

function pickVoice() {
  const all = window.speechSynthesis?.getVoices?.() || [];
  const spanish = all.filter((v) => /^es/i.test(v.lang));
  const want = speechLang().toLowerCase().replace('_', '-');
  return spanish.find((v) => v.lang.toLowerCase().replace('_', '-') === want)
    || spanish.find((v) => /^es[-_]es/i.test(v.lang)) || spanish[0] || null;
}

function speak(text) {
  if (!state.settings.voiceReplies || !window.speechSynthesis || !text) return;
  try {
    speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text.replace(/[«»]/g, ''));
    const voice = pickVoice();
    utterance.lang = voice?.lang || speechLang();
    if (voice) utterance.voice = voice;
    utterance.rate = 1.05;
    speechSynthesis.speak(utterance);
  } catch { /* sin voz: la respuesta sigue escrita */ }
}

// En iPhone la primera frase hablada tiene que salir de un toque.
function unlockSpeech() {
  try {
    const silent = new SpeechSynthesisUtterance(' ');
    silent.volume = 0;
    speechSynthesis.speak(silent);
  } catch { /* nada */ }
}

// ---------- Conversación ----------

function setStatus(text) {
  if (panel) panel.status.textContent = text;
}

function renderLog() {
  if (!panel) return;
  panel.log.replaceChildren(...messages.slice(-8).map((m) => h('div', { class: `bubble ${m.who}` },
    h('p', null, m.text),
    m.actions?.length > 0 && h('div', { class: 'row' }, m.actions.map((a) => button(a.label, () => {
      m.actions = null; // cada botón sirve una sola vez
      renderLog();
      a.fn();
    }, a.cls || 'chip'))))));
  panel.log.scrollTop = panel.log.scrollHeight;
}

function add(who, text, actions) {
  messages.push({ who, text, actions });
  if (messages.length > 30) messages.splice(0, messages.length - 30);
  renderLog();
}

function reply(text, actions) {
  add('bot', text, actions);
  speak(text);
}

function undoable(label, undo) {
  const entry = { label, undo };
  ctx.history = [...(ctx.history || []), entry].slice(-20);
  return { label: 'Deshacer', fn: () => runUndo(entry) };
}

function runUndo(entry) {
  const list = ctx.history || [];
  const target = entry || list.at(-1);
  if (!target || !list.includes(target)) return reply('No hay nada que deshacer.');
  ctx.history = list.filter((e) => e !== target);
  target.undo();
  reply(`Deshecho: ${target.label}.`);
}

const findItem = (id) => state.items.find((i) => i.id === id);
const editAction = (id) => ({ label: 'Editar', fn: () => { const item = findItem(id); closeAssistant(); if (item) editItem(item); } });

function perform(action, text) {
  const today = toKey(new Date());
  switch (action.type) {
    case 'create': {
      const item = newItem({ ...action.item });
      saveItem(item);
      ctx.lastId = item.id;
      return reply(action.reply, [undoable(`apuntar «${item.title}»`, () => removeFrom('items', item.id)), editAction(item.id)]);
    }
    case 'update': {
      const old = findItem(action.id);
      if (!old) return reply('Eso ya no existe.');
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
          reply(`Borrado: ${title}.`, [undoable(`borrar «${title}»`, restore)]);
        } },
        { label: 'No', fn: () => reply('Vale, no lo borro.') },
      ]);
    }
    case 'choose':
      return reply(action.reply, action.candidates.map(findItem).filter(Boolean)
        .map((item) => ({ label: itemLabel(item, today), fn: () => handle(text, item.id) })));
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
    case 'help':
      if (panel) panel.examples.open = true;
      return reply(action.reply);
    default:
      if (action.focusId) ctx.lastId = action.focusId;
      return reply(action.reply);
  }
}

export function handle(text, forceId) {
  const clean = String(text || '').trim();
  if (!clean) return;
  if (!forceId) add('me', clean);
  try {
    perform(interpret(clean, state, new Date(), { lastId: ctx.lastId, forceId }), clean);
  } catch (error) {
    console.error(error);
    reply('Algo falló al entender eso. Prueba a decirlo de otra forma.');
  }
}

// ---------- Micrófono ----------

function updateMic() {
  if (!panel) return;
  panel.mic.hidden = !canListen();
  panel.mic.classList.toggle('listening', !!recognition);
  panel.mic.textContent = recognition ? '⏹ Parar' : '🎙️ Hablar';
  panel.hint.hidden = canListen();
}

function stopListening() {
  clearTimeout(listenTimer);
  try { recognition?.stop(); } catch { /* ya parado */ }
}

function startListening() {
  if (!canListen() || recognition) return;
  try { speechSynthesis.cancel(); } catch { /* nada */ }
  const r = new Recognition();
  r.lang = speechLang();
  r.interimResults = true;
  r.continuous = false;
  r.maxAlternatives = 1;
  let heard = '';
  let handled = false;
  const finish = () => {
    if (handled || !heard) return;
    handled = true;
    setStatus('');
    handle(heard);
  };
  r.onresult = (event) => {
    heard = Array.from(event.results).map((res) => res[0].transcript).join(' ').trim();
    setStatus(`«${heard}»`);
    if (event.results[event.results.length - 1].isFinal) { stopListening(); finish(); }
  };
  r.onerror = (event) => {
    if (['not-allowed', 'service-not-allowed', 'audio-capture'].includes(event.error)) {
      micBroken = true;
      setStatus('No puedo usar el micrófono directamente aquí.');
      focusInput();
    } else if (event.error === 'no-speech') {
      setStatus('No te oí. Toca «Hablar» para intentarlo otra vez.');
    } else if (event.error !== 'aborted') {
      setStatus('No pude escucharte bien. Inténtalo otra vez o escríbelo.');
    }
  };
  r.onend = () => {
    recognition = null;
    clearTimeout(listenTimer);
    finish();
    if (panel?.status.textContent === 'Escuchando…') setStatus('');
    updateMic();
  };
  try {
    r.start();
    recognition = r;
    setStatus('Escuchando…');
    listenTimer = setTimeout(stopListening, 15000);
  } catch {
    micBroken = true;
    setStatus('No puedo usar el micrófono directamente aquí.');
    focusInput();
  }
  updateMic();
}

function focusInput() {
  panel?.input.focus();
}

// ---------- Panel ----------

export function closeAssistant() {
  panel?.dialog.close();
}

export function openAssistant({ listen = true } = {}) {
  unlockAudio();
  unlockSpeech();
  if (!panel) {
    let dialog;
    openDialog('Asistente', () => {
      const status = h('p', { class: 'assistant-status', 'aria-live': 'polite' });
      const log = h('div', { class: 'assistant-log', role: 'log', 'aria-live': 'polite' });
      const input = h('input', { id: 'assistant-input', maxlength: 300, placeholder: 'Escribe o dicta una orden', enterkeyhint: 'send', autocomplete: 'off' });
      const mic = button('🎙️ Hablar', () => (recognition ? stopListening() : startListening()), 'primary mic-big');
      const hint = h('p', { class: 'hint' }, 'Para dictar, toca el micrófono 🎙 del teclado.');
      const examples = h('details', { class: 'card' }, h('summary', null, 'Qué puedo decir'),
        h('div', { class: 'examples' }, HELP.map((text) => button(text, () => { input.value = text; input.focus(); }, 'chip'))),
        h('p', { class: 'hint' }, 'El reconocimiento de voz lo hace el sistema de tu teléfono (en iPhone, Apple). Ancla interpreta las órdenes en el propio dispositivo.'));
      const form = h('form', {
        class: 'park',
        onsubmit: (e) => {
          e.preventDefault();
          const value = input.value;
          input.value = '';
          handle(value);
        },
      }, input, h('button', { type: 'submit' }, 'Enviar'));
      panel = { status, log, input, mic, hint, examples, dialog: null };
      return [log, status, h('div', { class: 'row center' }, mic), hint, form, examples];
    });
    dialog = panel.log.closest('dialog');
    panel.dialog = dialog;
    dialog.classList.add('assistant');
    dialog.addEventListener('close', () => {
      try { recognition?.abort(); } catch { /* nada */ }
      recognition = null;
      clearTimeout(listenTimer);
      panel = null;
    });
    if (!messages.length) add('bot', 'Hola. Dime qué quieres apuntar o cambiar.');
    else renderLog();
  }
  updateMic();
  if (listen && canListen()) startListening();
  else focusInput();
}
