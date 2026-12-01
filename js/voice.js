// Asistente de voz: escucha, interpreta en el dispositivo, actúa y responde hablando.
import { state, saveItem, newItem, removeFrom, setDone } from './store.js';
import { interpret, HELP, itemLabel, describeWhen } from './lib/assistant.js';
import { h, button, openDialog, toast } from './dom.js';
import { toKey } from './lib/dates.js';
import { pauseAudio, resumeAudio } from './alarms.js';
import { startFocus } from './views/focus.js';
import { unstuck } from './views/today.js';
import { editItem } from './views/editor.js';
import { active, tokenValid, linked, fetchMail, syncAll, calendarEvents, reconnect } from './google.js';
import { jarvisOn, rewriteWithJarvis } from './jarvis.js';
import { salute, cleanName } from './lib/greeting.js';

const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
const ctx = { lastId: null };
const messages = [];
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

const speechLang = () => {
  const lang = navigator.language || 'es-ES';
  return /^es\b/i.test(lang) ? lang : 'es-ES';
};

window.speechSynthesis?.getVoices?.();
window.speechSynthesis?.addEventListener?.('voiceschanged', () => {});

export function pickVoice() {
  const all = window.speechSynthesis?.getVoices?.() || [];
  const spanish = all.filter((v) => /^es/i.test(v.lang));
  const want = speechLang().toLowerCase().replace('_', '-');
  return spanish.find((v) => v.lang.toLowerCase().replace('_', '-') === want)
    || spanish.find((v) => /^es[-_]es/i.test(v.lang)) || spanish[0] || null;
}

export function speak(text, force = false) {
  if ((!state.settings.voiceReplies && !force) || !window.speechSynthesis || !text) return;
  try {
    speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text.replace(/[«»]/g, ''));
    const voice = pickVoice();
    utterance.lang = voice?.lang || speechLang();
    if (voice) utterance.voice = voice;
    utterance.rate = 1.05;
    speechSynthesis.speak(utterance);
    diag.spokeAt = Date.now();
  } catch { /* sin voz: la respuesta sigue escrita */ }
}

// En iPhone la primera frase hablada tiene que salir de un toque.
// Nunca se hace en el toque del micrófono: reproducir audio justo antes impide escuchar.
export function unlockSpeech() {
  try {
    const silent = new SpeechSynthesisUtterance(' ');
    silent.volume = 0;
    speechSynthesis.speak(silent);
  } catch { /* nada */ }
}

const quietAudio = () => {
  try { if (speechSynthesis.speaking || speechSynthesis.pending) speechSynthesis.cancel(); } catch { /* nada */ }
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
    h('p', null, m.text),
    m.actions?.length > 0 && h('div', { class: 'row' }, m.actions.map((a) => button(a.label, () => {
      if (!a.keep) m.actions = null; // cada botón sirve una sola vez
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
    case 'mail':
      if (!active('gmail')) return reply('Gmail no está conectado. Puedes conectarlo en Más → Google.', [{ label: 'Abrir Google', fn: () => { closeAssistant(); location.hash = '#/google'; } }]);
      if (!tokenValid()) return reply('Tengo que renovar el acceso a Google. Toca reconectar y vuelve a preguntarme.', [{ label: 'Reconectar', fn: reconnect }]);
      add('bot', 'Mirando tu correo…');
      fetchMail().then((list) => {
        if (!list.length) return reply('No tienes correos importantes sin leer. 🙌');
        const top = list.slice(0, 3).map((m) => `${m.from}: ${m.subject}`).join('; ');
        return reply(`Tienes ${list.length === 1 ? 'un correo importante' : `${list.length} correos importantes`} sin leer. ${top}.`, [{ label: 'Ver correos', fn: () => { closeAssistant(); location.hash = '#/correo'; } }]);
      }).catch(() => reply('No pude leer el correo ahora. Comprueba la conexión.'));
      return undefined;
    case 'sync':
      if (!linked()) return reply('Google no está conectado. Puedes conectarlo en Más → Google.');
      if (!tokenValid()) return reply('Tengo que renovar el acceso a Google.', [{ label: 'Reconectar', fn: reconnect }]);
      syncAll().then(() => reply('Listo, todo sincronizado con Google.'));
      return undefined;
    case 'help':
      if (panel) panel.examples.open = true;
      return reply(action.reply);
    default:
      if (action.focusId) ctx.lastId = action.focusId;
      return reply(action.reply);
  }
}

const understand = (text, forceId) => interpret(text, state, new Date(), { lastId: ctx.lastId, forceId, events: calendarEvents() });

export function handle(text, forceId) {
  const clean = String(text || '').trim();
  if (!clean) return;
  if (!forceId) add('me', clean);
  try {
    const result = understand(clean, forceId);
    if (result.type === 'unknown' && !forceId && jarvisOn()) return askJarvis(clean, result);
    perform(result, clean);
  } catch (error) {
    console.error(error);
    reply('Algo falló al entender eso. Prueba a decirlo de otra forma.');
  }
  return undefined;
}

const CHANGES = ['create', 'update', 'done'];

// Qué haría exactamente, para poder ver el error antes de aceptarlo.
function preview(result) {
  if (result.type === 'create') return `Apuntaría «${result.item.title}», ${describeWhen(result.item, toKey(new Date()))}.`;
  if (result.type === 'done') return `Marcaría como hecha «${findItem(result.id)?.title || 'esa tarea'}».`;
  return `Quedaría así: ${result.reply.replace(/^(Listo\.|Anotado:)\s*/, '')}`;
}

// Si las reglas no entienden, OpenJarvis reescribe la frase y se enseña antes de hacer nada:
// el modelo pequeño se equivoca a veces y un aviso mal puesto es peor que ninguno.
function askJarvis(clean, fallback) {
  add('bot', 'No lo entendí a la primera. Se lo pregunto a OpenJarvis en tu ordenador…');
  setStatus('Pensando con OpenJarvis…');
  rewriteWithJarvis(clean).then((rewritten) => {
    setStatus('');
    const result = rewritten ? understand(rewritten) : null;
    if (!result || result.type === 'unknown') return reply(`OpenJarvis tampoco lo tiene claro. ${fallback.reply}`);
    // Preguntas, ayuda y lo que ya pide su propia confirmación no cambian nada todavía.
    if (!CHANGES.includes(result.type)) {
      add('bot', `OpenJarvis lo entendió como: «${rewritten}».`);
      return perform(result, rewritten);
    }
    return reply(`Con ayuda de OpenJarvis entendí: «${rewritten}». ${preview(result)} ¿Lo hago así?`, [
      { label: 'Sí, hazlo', cls: 'chip primary', fn: () => {
        try { perform(understand(rewritten), rewritten); } catch (error) { console.error(error); reply('Algo falló. Prueba a decirlo de otra forma.'); }
      } },
      { label: 'No', fn: () => reply('Vale, no hago nada. Prueba a decirlo de otra forma o apúntalo a mano.') },
    ]);
  }).catch((error) => {
    setStatus('');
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
      add('bot', `${salute(new Date())}${name ? `, ${name}` : ''}. Toca «Hablar» y dime qué quieres apuntar o cambiar.`);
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
