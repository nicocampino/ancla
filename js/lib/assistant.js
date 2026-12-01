// Intérprete de órdenes en español para el asistente de voz.
// Funciona sin conexión y sin enviar nada fuera del dispositivo.
// Devuelve una acción; quien llama decide cómo aplicarla.
import { parseCapture, plain } from './parser.js';
import { toKey, toTime, addDays, fromKey, formatDay } from './dates.js';
import { itemsOn, isDone, isRepeating, carriedOver, unscheduled, occursOn } from './schedule.js';

// ---------- Preparación del texto ----------

const NUMBER_WORDS = {
  un: 1, uno: 1, una: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10,
  once: 11, doce: 12, trece: 13, catorce: 14, quince: 15, dieciseis: 16, diecisiete: 17, dieciocho: 18, diecinueve: 19,
  veinte: 20, veintiuno: 21, veintidos: 22, veintitres: 23, veinticuatro: 24, veinticinco: 25, treinta: 30,
  'treinta y cinco': 35, cuarenta: 40, 'cuarenta y cinco': 45, cincuenta: 50, sesenta: 60, noventa: 90,
};
const NUM = Object.keys(NUMBER_WORDS).sort((a, b) => b.length - a.length).join('|');
const MONTHS = 'enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre';
const WEEKDAYS = 'lunes|martes|miercoles|jueves|viernes|sabado|domingo';

// Reemplaza en paralelo en el texto original y en su versión sin tildes (misma longitud).
function replaceAligned(text, norm, regex, fn) {
  let outText = '';
  let outNorm = '';
  let last = 0;
  for (const m of norm.matchAll(regex)) {
    const rep = fn(m);
    if (rep === null || rep === undefined) continue;
    outText += text.slice(last, m.index) + rep;
    outNorm += norm.slice(last, m.index) + rep;
    last = m.index + m[0].length;
  }
  return [outText + text.slice(last), outNorm + norm.slice(last)];
}

export function prepare(input) {
  let text = String(input || '').normalize('NFC').replace(/[¿¡?!]/g, ' ').replace(/\s+/g, ' ').trim()
    .replace(/^[¿¡"'«\s]+/, '').replace(/[.?!,;:"'»\s]+$/, '');
  let norm = plain(text);
  const strip = (regex) => { [text, norm] = replaceAligned(text, norm, regex, () => ''); };
  strip(/^(?:(?:oye|hola|vale|bueno|ok|okay|por favor|porfa|ancla|kyro|kiro|kairo|asistente)[,\s]+)+/g);
  strip(/[,\s]+(?:por favor|porfa|gracias)$/g);
  strip(/^(?:(?:me |por favor )?(?:puedes|podrias|quiero que|necesito que)\s+)/g);
  // Números dichos con palabras en los sitios donde importan.
  const n = (w) => String(NUMBER_WORDS[w]);
  [text, norm] = replaceAligned(text, norm, new RegExp(`\\b(a las?|las|sobre las|hacia las) (${NUM})\\b`, 'g'), (m) => `${m[1]} ${n(m[2])}`);
  [text, norm] = replaceAligned(text, norm, new RegExp(`\\b(${NUM}) (minutos?|mins?|horas?|dias?|semanas?)\\b`, 'g'), (m) => `${n(m[1])} ${m[2]}`);
  [text, norm] = replaceAligned(text, norm, new RegExp(`\\b(el|al|para el) (${NUM}) de (${MONTHS})\\b`, 'g'), (m) => `${m[1]} ${n(m[2])} de ${m[3]}`);
  return { text: text.trim(), norm: norm.trim() };
}

// ---------- Duraciones ----------

const DUR = '(?:\\d{1,4} (?:minutos?|mins?|horas?|dias?|semanas?)(?: y media)?|(?:una )?hora y media|media hora|(?:un )?cuarto de hora)';

export function toMinutes(str) {
  const m = /(\d{1,4}) (minutos?|mins?|horas?|dias?|semanas?)( y media)?/.exec(str);
  if (m) {
    const base = { m: 1, h: 60, d: 1440, s: 10080 }[m[2][0]];
    return Number(m[1]) * base + (m[3] ? base / 2 : 0);
  }
  if (/hora y media/.test(str)) return 90;
  if (/media hora/.test(str)) return 30;
  if (/cuarto de hora/.test(str)) return 15;
  return null;
}

const ALERT_WORD = /\b(avis\w*|alarmas?|alertas?|alertame|recuerdamelo)\b/;
const ALERT_RE = new RegExp(`(?:,?\\s*(?:y\\s+)?(?:(?:avisame|avisarme|alertame|recuerdamelo|recuerdame)|con (?:un |una )?(?:aviso|alarma|alerta)|(?:ponme |ponle |pon )?(?:un |una )?(?:aviso|alarma|alerta)(?: de)?)?\\s*)?\\b(${DUR}(?:(?:,| y) ${DUR})*) antes\\b(?: de tiempo| de antelacion)?`, 'g');
const TRAVEL_RES = [
  new RegExp(`(?:,?\\s*(?:y\\s+)?)?(?:(?:tardo|tardare|tengo|son|hay|con|ponle|pon)\\s+)?(${DUR}) (?:de (?:trayecto|viaje|camino|desplazamiento)|en llegar|para llegar|hasta alli|de ida)`, 'g'),
  new RegExp(`(?:,?\\s*(?:y\\s+)?)?(?:el |un |con )?(?:trayecto|viaje|camino|desplazamiento)(?: es| sera)?(?: de)? (${DUR})`, 'g'),
];
const PREP_RES = [
  new RegExp(`(?:,?\\s*(?:y\\s+)?)?(?:(?:tardo|tardare|necesito|con|ponle|pon)\\s+)?(${DUR}) (?:para|de|en) (?:prepararme|preparacion|arreglarme|alistarme|prepararte|vestirme)`, 'g'),
  new RegExp(`(?:,?\\s*(?:y\\s+)?)?(?:la |una |con )?(?:preparacion)(?: es| sera)?(?: de)? (${DUR})`, 'g'),
];

// Saca frases de aviso/trayecto/preparación del texto y devuelve lo encontrado.
function extractDetails(text, norm) {
  const found = { alerts: [], travel: null, prep: null };
  [text, norm] = replaceAligned(text, norm, ALERT_RE, (m) => {
    for (const piece of m[1].split(/,| y (?=\d|media|un|una|hora|cuarto)/)) {
      const minutes = toMinutes(piece);
      if (minutes) found.alerts.push(minutes);
    }
    return ' ';
  });
  for (const re of TRAVEL_RES) [text, norm] = replaceAligned(text, norm, re, (m) => { found.travel = toMinutes(m[1]); return ' '; });
  for (const re of PREP_RES) [text, norm] = replaceAligned(text, norm, re, (m) => { found.prep = toMinutes(m[1]); return ' '; });
  return { text: text.replace(/\s+/g, ' ').trim(), norm: norm.replace(/\s+/g, ' ').trim(), found };
}

// ---------- Buscar a qué tarea se refiere ----------

const STOP = new Set(('el la los las lo le les de del a al con mi mis tu tus un una unos unas que para por y en se me te su sus es esta este '
  + 'esto eso esa ese ya he ha hoy manana pasado proximo proxima siguiente cosa tarea tareas cita recordatorio evento hora fecha dia sea '
  + 'como hecho hecha hechas completado completada terminado terminada lista listo').split(' '));
const PRONOUN = /^(lo|la|eso|esto|esa|ese|aquello|lo ultimo|la ultima|el ultimo|lo anterior)$/;
const tokens = (s) => plain(s).replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter((w) => w && !STOP.has(w));

function similar(a, b) {
  if (a === b) return true;
  const min = Math.min(a.length, b.length);
  if (min < 3) return false;
  let shared = 0;
  while (shared < min && a[shared] === b[shared]) shared += 1;
  return shared >= Math.max(3, Math.ceil(min * 0.75));
}

// Una pista de día dentro de la referencia («la reunión del viernes»).
function dayHint(norm, now) {
  const m = new RegExp(`\\b(?:del?|el|de este|para el) (${WEEKDAYS})\\b|\\b(hoy|pasado manana|manana)\\b`).exec(norm);
  if (!m) return null;
  const parsed = parseCapture(m[1] ? `el ${m[1]}` : m[2], now, { fill: false });
  return parsed.date ? { date: parsed.date, words: tokens(m[0]) } : null;
}

export function findItem(ref, state, now, ctx = {}, { pendingOnly = true } = {}) {
  if (ctx.forceId) {
    const forced = state.items.find((i) => i.id === ctx.forceId);
    if (forced) return { item: forced };
  }
  const norm = plain(ref || '').trim();
  const last = state.items.find((i) => i.id === ctx.lastId);
  if (!norm || PRONOUN.test(norm)) return last ? { item: last } : { none: true };
  const hint = dayHint(norm, now);
  const refTokens = tokens(norm).filter((t) => !hint || !hint.words.includes(t));
  if (!refTokens.length) return last ? { item: last } : { none: true };
  const today = toKey(now);
  const pool = state.items.filter((i) => !pendingOnly || isRepeating(i) || !i.doneAt);
  const scored = pool.map((item) => {
    const title = tokens(item.title);
    const hits = refTokens.filter((r) => title.some((t) => similar(r, t))).length;
    const covered = title.filter((t) => refTokens.some((r) => similar(r, t))).length;
    let score = (hits / refTokens.length) * 0.7 + (title.length ? covered / title.length : 0) * 0.3;
    if (hint && occursOn(item, hint.date)) score += 0.3;
    const distance = item.date ? Math.abs(fromKey(item.date) - fromKey(today)) / 86400000 : 400;
    return { item, score, hits, distance };
  }).filter((s) => s.hits > 0 && s.hits / refTokens.length >= 0.5)
    .sort((a, b) => b.score - a.score || a.distance - b.distance);
  if (!scored.length) return { none: true };
  const close = scored.filter((s) => s.score >= scored[0].score - 0.05);
  if (close.length > 1) return { ambiguous: close.slice(0, 4).map((s) => s.item) };
  return { item: scored[0].item };
}

// ---------- Frases de respuesta ----------

const lowerFirst = (s) => s.charAt(0).toLowerCase() + s.slice(1);

// «a las 9:00», «a la 1:30»: sin cero inicial para que se lea bien en voz alta.
// En inglés, con AM/PM: «at 9 AM», «at 6:30 PM».
export function atTime(time, en = false) {
  if (en) {
    const [h, m] = time.split(':').map(Number);
    return `at ${h % 12 || 12}${m ? `:${String(m).padStart(2, '0')}` : ''} ${h < 12 ? 'AM' : 'PM'}`;
  }
  const clock = time.replace(/^0(?=\d)/, '');
  return `${clock.startsWith('1:') ? 'a la' : 'a las'} ${clock}`;
}

export function spoken(minutes, en = false) {
  const m = Math.abs(Math.round(minutes));
  if (en) {
    const unit = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
    if (m < 60) return unit(m, 'minute');
    if (m >= 1440) return unit(Math.round(m / 1440), 'day');
    const h = Math.floor(m / 60);
    const rest = m % 60;
    if (!rest) return unit(h, 'hour');
    if (rest === 30) return h === 1 ? 'an hour and a half' : `${h} and a half hours`;
    return `${unit(h, 'hour')} and ${unit(rest, 'minute')}`;
  }
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  if (m < 60) return plural(m, 'minuto', 'minutos');
  if (m % 1440 === 0) return plural(m / 1440, 'día', 'días');
  if (m >= 1440) return plural(Math.round(m / 1440), 'día', 'días');
  const h = Math.floor(m / 60);
  const rest = m % 60;
  if (!rest) return plural(h, 'hora', 'horas');
  if (rest === 30) return `${plural(h, 'hora', 'horas')} y media`;
  return `${plural(h, 'hora', 'horas')} y ${plural(rest, 'minuto', 'minutos')}`;
}
const REPEAT_TEXT = { daily: 'cada día', weekdays: 'de lunes a viernes', weekly: 'cada semana', monthly: 'cada mes' };
const REPEAT_EN = { daily: 'every day', weekdays: 'every weekday', weekly: 'every week', monthly: 'every month' };

/** Nombre del día en inglés: «Today», «Tomorrow», «Thursday, December 3». */
export function dayTitleEn(key, today) {
  if (key === today) return 'Today';
  if (key === addDays(today, 1)) return 'Tomorrow';
  if (key === addDays(today, -1)) return 'Yesterday';
  return fromKey(key).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
}

// «today», «tomorrow», «on Friday» (esta semana) o «on Friday, December 11».
function dayPhraseEn(key, today) {
  const title = dayTitleEn(key, today);
  if (['Today', 'Tomorrow', 'Yesterday'].includes(title)) return title.toLowerCase();
  const ahead = Math.round((fromKey(key) - fromKey(today)) / 86400000);
  return ahead > 1 && ahead < 7 ? `on ${fromKey(key).toLocaleDateString('en-US', { weekday: 'long' })}` : `on ${title}`;
}

export function describeWhen(item, today, en = false) {
  if (!item.date) return en ? 'with no date' : 'sin fecha';
  const at = item.time ? ` ${atTime(item.time, en)}` : '';
  if (isRepeating(item)) {
    const day = en
      ? (item.repeat === 'weekly' ? `every ${fromKey(item.date).toLocaleDateString('en-US', { weekday: 'long' })}` : REPEAT_EN[item.repeat])
      : (item.repeat === 'weekly' ? `cada ${fromKey(item.date).toLocaleDateString('es', { weekday: 'long' })}` : REPEAT_TEXT[item.repeat]);
    return `${day}${at}`;
  }
  if (en) return `${dayPhraseEn(item.date, today)}${at}`;
  const label = formatDay(item.date, today);
  return `${['Hoy', 'Mañana', 'Ayer'].includes(label) ? label.toLowerCase() : `el ${lowerFirst(label)}`}${at}`;
}

export const itemLabel = (item, today, en = false) => `${item.title} · ${describeWhen(item, today, en)}`;

// Solo cuenta los avisos que todavía pueden sonar.
function alertsText(alerts, item, now, en = false) {
  const start = item?.date && item?.time && !isRepeating(item) ? fromKey(item.date, item.time).getTime() : null;
  const list = [...alerts].filter((m) => m > 0 && (start === null || start - m * 60000 > now))
    .sort((a, b) => b - a).map((m) => spoken(m, en));
  if (!list.length) return en ? 'only at the exact time' : 'solo a la hora exacta';
  const joined = list.length > 1 ? `${list.slice(0, -1).join(', ')} ${en ? 'and' : 'y'} ${list.at(-1)}` : list[0];
  return `${joined} ${en ? 'before' : 'antes'}`;
}

function listForSpeech(items, day, today, en = false) {
  const parts = items.slice(0, 6).map((i) => (i.time ? `${atTime(i.time, en)}, ${i.title}` : i.title));
  if (items.length > 6) parts.push(en ? `and ${items.length - 6} more` : `y ${items.length - 6} más`);
  return parts.length > 1 ? `${parts.slice(0, -1).join('; ')}; ${en ? 'and' : 'y'} ${parts.at(-1)}` : parts[0];
}

// Citas de Google Calendar (si están conectadas) para un día.
const dayEvents = (ctx, day) => (ctx.events || []).filter((e) => e.date === day).map((e) => ({ title: e.title, time: e.time }));

export const HELP = [
  'Recuérdame llamar a mamá mañana a las 6',
  'Tengo dentista el jueves a las 10 y avísame una hora antes',
  'Mueve el dentista al viernes a las 5',
  'Pospón la reunión 30 minutos',
  'Avísame un día antes del informe',
  'Pon 20 minutos de trayecto al dentista',
  'Ya tomé la pastilla',
  '¿Qué tengo mañana?',
  '¿Cuándo es el dentista?',
  'Empieza un enfoque de 25 minutos',
  'Borra comprar pan',
  'Deshacer',
];

// ---------- Intérprete ----------

const CREATE = /^(me recuerdes|me recuerdas|me apuntes|me anotes|me agendes|recuerdame|recordarme|recuerda(?:me)?|apunta(?:me|r)?|anota(?:me|r)?|agenda(?:me|r)?|anade|agrega|crea(?:r)?|programa(?:me)?|ponme|pon|guarda|tengo que|tengo|hay que|necesito|debo|nueva tarea|nueva cita)\b\s*/;
const EDIT = /^(mueve|mover|cambia|cambiar|pasa|pasar|reprograma|reprogramar|pospon|posponer|aplaza|aplazar|traslada|trasladar|retrasa|retrasar|atrasa|atrasar|adelanta|adelantar|corre|correr|pon|ponle|haz que|ajusta|ajustar|modifica|modificar)(?:lo|la|le)?\b\s*/;
const SHIFT_VERB = /^(mueve|mover|pasa|pasar|pospon|posponer|aplaza|aplazar|retrasa|retrasar|atrasa|atrasar|adelanta|adelantar|corre|correr)/;
const DELETE = /^(borra|borrar|elimina|eliminar|quita|quitar|cancela|cancelar|anula|anular|olvida|olvidate de)(?:lo|la)?\b\s*/;
const DONE = /^(?:marca|marcar|completa|completar|tacha|tachar|termina|terminar|finaliza)(?:lo|la)?\b\s*(.*?)(?:\s+como\s+(?:hech[oa]s?|completad[oa]s?|terminad[oa]s?|list[oa]s?))?$/;
const DONE_YA = /^(?:ya\s+)(?:he |lo he |la he )?(.+)$/;
const DONE_HE = /^(?:he |ya he )?(?:terminado|acabado|hecho|completado)(?: con)?\s+(.+)$/;
const QUESTION = /^(que|quien|como|cuando|donde|cuanto|cuantos|cuantas|cual|cuales|por que|a que|hay)\b/;

const say = (type, reply, extra = {}) => ({ type, reply, ...extra });

function cleanRef(norm) {
  return norm.replace(/\b(la hora|la fecha|el dia|el aviso|los avisos|la alarma|las alarmas|el trayecto|la preparacion)\s+(de la|del|de los|de las|de|para)\b/g, ' ')
    .replace(/\b(para que sea|que sea|para el|para la|para)\s*$/g, ' ')
    .replace(/\s+(a|al|para|de|del|en)\s*$/g, ' ')
    .replace(/\s+/g, ' ').trim();
}

function notFound(ref, en) {
  if (en) return say('unknown', ref ? `I couldn't find anything like “${ref}”. Tell me the name the way you wrote it down.` : "I'm not sure what you mean. Tell me the name of the task.");
  return say('unknown', ref ? `No encontré nada parecido a «${ref}». Dime el nombre como lo apuntaste.` : 'No sé a qué te refieres. Dime el nombre de la tarea.');
}

function choose(found, reply) {
  return say('choose', reply, { candidates: found.ambiguous.map((i) => i.id) });
}

function resolve(ref, state, now, ctx, opts) {
  const en = ctx.lang === 'en';
  const found = findItem(ref, state, now, ctx, opts);
  if (found.item) return { item: found.item };
  if (found.ambiguous) return { action: choose(found, en ? 'I found a few. Which one?' : 'Encontré varias. ¿Cuál?') };
  return { action: notFound(ref, en) };
}

/**
 * Entiende una orden en español. Con `ctx.lang === 'en'` responde en inglés
 * (las órdenes se siguen diciendo en español; los títulos quedan como los apuntaste).
 */
export function interpret(input, state, now = new Date(), ctx = {}) {
  const { text, norm } = prepare(input);
  const today = toKey(now);
  const en = ctx.lang === 'en';
  const T = (es, english) => (en ? english : es);
  if (!norm) return say('unknown', T('No te oí. Prueba otra vez.', "I didn't catch that. Try again."));

  // Deshacer, ayuda y atajos
  if (/^(deshaz(lo)?|deshacer|anula lo ultimo|cancela lo ultimo|vuelve atras|me equivoque)\b/.test(norm)) return say('undo', '');
  if (/^(ayuda|que puedes hacer|que sabes hacer|como funciona|que te puedo (pedir|decir)|que puedo decir)/.test(norm)) {
    return say('help', T('Puedo apuntar cosas, moverlas, posponerlas, cambiar sus avisos, decirte qué tienes y marcar tareas como hechas. Por ejemplo: «Mueve el dentista al viernes a las 5».',
      'I can note things down, move them, push them back, change their reminders, tell you what you have coming up and check things off. For example: «Mueve el dentista al viernes a las 5».'));
  }
  if (/\b(estoy bloquead[oa]|no se por donde empezar|no puedo empezar|me cuesta empezar)\b/.test(norm)) return say('stuck', T('Vamos a empezar con algo muy pequeño.', "Let's start with something really small."));

  if (/^(que hora es|me dices la hora)$/.test(norm)) return say('answer', T(`Son ${atTime(toTime(now)).replace(/^a /, '')}.`, `It's ${atTime(toTime(now), true).replace(/^at /, '')}.`));
  if (/^(que dia es hoy|que dia es|a que dia estamos|que fecha es hoy|que fecha es)$/.test(norm)) {
    return say('answer', T(`Hoy es ${lowerFirst(fromKey(today).toLocaleDateString('es', { weekday: 'long', day: 'numeric', month: 'long' }))}.`,
      `Today is ${fromKey(today).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })}.`));
  }

  // ¿Qué es lo siguiente?
  if (/^(que (es lo|hay|tengo|me toca) (siguiente|proximo|ahora)|que me toca|cual es (lo|mi) (siguiente|proxim[oa])|lo siguiente|que sigue|que viene ahora)/.test(norm)) {
    const upcoming = [today, addDays(today, 1)].flatMap((day) => [
      ...itemsOn(state.items, day).filter((i) => i.time && !isDone(i, day)),
      ...dayEvents(ctx, day).filter((e) => e.time),
    ].filter((i) => fromKey(day, i.time) >= now - 15 * 60000).map((i) => ({ i, day })))
      .sort((a, b) => fromKey(a.day, a.i.time) - fromKey(b.day, b.i.time));
    if (upcoming.length) {
      const { i, day } = upcoming[0];
      const minutes = Math.round((fromKey(day, i.time) - now) / 60000);
      const at = describeWhen({ ...i, date: day, repeat: 'none' }, today, en);
      if (en) return say('answer', `Next up is ${i.title}, ${minutes > 0 ? `in ${spoken(minutes, true)}, ${at}` : `it was ${at}`}.`, { focusId: i.id });
      const when = minutes > 0 ? `en ${spoken(minutes)}, ${at}` : `era ${at}`;
      return say('answer', `Lo siguiente es ${i.title}, ${when}.`, { focusId: i.id });
    }
    const open = [...carriedOver(state.items, today), ...itemsOn(state.items, today).filter((i) => !isDone(i, today))];
    if (en) return say('answer', open.length ? `Nothing else with a time today. Still to do: ${open[0].title}.` : 'Nothing with a time left. A good moment to rest or go through your inbox.');
    return say('answer', open.length ? `No tienes nada más con hora hoy. Pendiente: ${open[0].title}.` : 'No tienes nada pendiente con hora. Buen momento para descansar o mirar la bandeja.');
  }

  // ¿Cuándo es X?
  const when = /^(?:cuando|a que hora|que dia)\b(?:\s+(?:es|son|tengo|toca|me toca|era|hay que|tengo que|debo|vence|empieza|fue))?\s*(.*)$/.exec(norm);
  if (when) {
    const r = resolve(when[1], state, now, ctx, { pendingOnly: false });
    if (r.action) return r.action;
    return say('answer', `${r.item.title}: ${describeWhen(r.item, today, en)}.`, { focusId: r.item.id });
  }

  // Correo y sincronización con Google
  if (/\b(correos?|emails?|e-mails?|mails?|gmail|bandeja de entrada)\b/.test(norm) && (QUESTION.test(norm) || /^(dime|lee(me)?|revisa|mira|tengo|hay)\b/.test(norm))) {
    return say('mail', '');
  }
  if (/^(sincroniza(r|lo)?|actualiza (con )?google|sube (todo )?a google|sincronizacion)\b/.test(norm)) return say('sync', '');

  // ¿Qué tengo hoy / mañana / esta semana?
  if (QUESTION.test(norm) || /^(dime|lee(me)?|cuentame|repasa|muestrame|revisa)\b/.test(norm)) {
    if (/\b(tengo|hay|agenda|pendientes?|planes?|toca|tareas?|citas?|que hacer)\b/.test(norm)) {
      if (/\bsemana\b/.test(norm)) {
        const days = Array.from({ length: 7 }, (_, n) => addDays(today, n))
          .map((d) => [d, [...itemsOn(state.items, d).filter((i) => !isDone(i, d) && !['daily', 'weekdays'].includes(i.repeat)), ...dayEvents(ctx, d)]])
          .filter(([, list]) => list.length);
        if (!days.length) return say('answer', T('No tienes nada programado esta semana, aparte de lo diario.', 'Nothing scheduled this week, apart from your daily things.'));
        return say('answer', days.map(([d, list]) => `${en ? dayTitleEn(d, today) : formatDay(d, today)}: ${list.map((i) => i.title).join(', ')}`).join('. ') + '.');
      }
      const day = parseCapture(text, now, { fill: false }).date || today;
      const list = [...itemsOn(state.items, day).filter((i) => !isDone(i, day)), ...dayEvents(ctx, day)]
        .sort((a, b) => (a.time || '99:99').localeCompare(b.time || '99:99'));
      const late = day === today ? carriedOver(state.items, today) : [];
      if (en) {
        const title = dayTitleEn(day, today);
        const label = ['Today', 'Tomorrow'].includes(title) ? title : `On ${title},`;
        if (!list.length && !late.length) return say('answer', `${label} you have nothing pending.`);
        const parts = [];
        if (list.length) parts.push(`${label} you have ${list.length === 1 ? 'one thing' : `${list.length} things`}: ${listForSpeech(list, day, today, true)}.`);
        if (late.length) parts.push(`Also still pending: ${late.slice(0, 3).map((i) => i.title).join(', ')}.`);
        return say('answer', parts.join(' '));
      }
      const label = ['Hoy', 'Mañana'].includes(formatDay(day, today)) ? formatDay(day, today) : `El ${lowerFirst(formatDay(day, today))},`;
      if (!list.length && !late.length) return say('answer', `${label} no tienes nada pendiente.`);
      const parts = [];
      if (list.length) parts.push(`${label} tienes ${list.length === 1 ? 'una cosa' : `${list.length} cosas`}: ${listForSpeech(list, day, today)}.`);
      if (late.length) parts.push(`Además quedó pendiente: ${late.slice(0, 3).map((i) => i.title).join(', ')}.`);
      return say('answer', parts.join(' '));
    }
  }

  // Enfoque / temporizador
  if (/\b(enfoque|temporizador|pomodoro|cronometro|concentrarme)\b/.test(norm) && !CREATE.test(norm.replace(/^pon /, ''))) {
    const minutes = toMinutes(norm) || (/pomodoro/.test(norm) ? 25 : 15);
    const [focusText, focusNorm] = replaceAligned(text, norm, new RegExp(DUR, 'g'), () => ' ');
    const forMatch = /\bpara (?!\d)(.+)$/.exec(focusNorm);
    const ref = forMatch ? focusText.slice(forMatch.index + 5).trim() : '';
    const found = ref ? findItem(ref, state, now, ctx) : {};
    return say('focus', T(`Empiezo ${spoken(minutes)} de enfoque${found.item ? ` para ${found.item.title}` : ''}.`,
      `Starting ${spoken(minutes, true)} of focus time${found.item ? ` for ${found.item.title}` : ''}.`), {
      minutes: Math.min(240, minutes), title: found.item?.title || ref || 'Enfoque', itemId: found.item?.id,
    });
  }

  const startsCreate = CREATE.test(norm) && !/^(pon|ponle) /.test(norm);

  // Quitar avisos
  if (/\b(quita|quitar|quitale|elimina|eliminar|borra|borrar|desactiva|desactivar|sin)\b/.test(norm) && /\b(avisos?|alarmas?|alertas?)\b/.test(norm)) {
    const ref = cleanRef(norm.replace(/\b(quita(le)?|quitar|elimina(r)?|borra(r)?|desactiva(r)?|sin|todos?|todas?|los|las|el|la|avisos?|alarmas?|alertas?|previos?|de|del|para|a|al)\b/g, ' '));
    const r = resolve(ref, state, now, ctx);
    if (r.action) return r.action;
    return say('update', T(`Quité los avisos previos de ${r.item.title}. Te avisaré solo a la hora exacta.`,
      `I removed the early reminders for ${r.item.title}. I'll only remind you at the exact time.`), { id: r.item.id, changes: { alerts: [] } });
  }

  // Ajustar avisos de algo existente
  if (!startsCreate && ALERT_WORD.test(norm)) {
    const details = extractDetails(text, norm);
    if (details.found.alerts.length) {
      const replace = /\b(cambia|cambiar|ajusta|ajustar|modifica|modificar|solo|unicamente|en vez de|en lugar de)\b/.test(norm);
      const ref = cleanRef(details.norm.replace(/\b(avisame|avisarme|alertame|recuerdamelo|recuerdame|cambia(le)?|cambiar|ajusta(r)?|modifica(r)?|pon(me|le)?|anade|agrega|quiero|solo|unicamente|tambien|ademas|otra vez|otro|otra|un|una|el|la|los|las|aviso|avisos|alarma|alarmas|alerta|alertas|recordatorio|antes|y|de|del|para|a|al|que)\b/g, ' '));
      const r = resolve(ref, state, now, ctx);
      if (r.item) {
        const alerts = [...new Set([...(replace ? [] : r.item.alerts), ...details.found.alerts])].sort((a, b) => b - a);
        const warn = r.item.time ? '' : T(' Ojo: no tiene hora, así que dime a qué hora es para poder avisarte.', " Heads up: it has no time yet, so tell me when it is and I'll be able to remind you.");
        return say('update', T(`Listo. ${r.item.title}: te aviso ${alertsText(alerts, r.item, now)}.${warn}`,
          `Done. ${r.item.title}: I'll remind you ${alertsText(alerts, r.item, now, true)}.${warn}`), { id: r.item.id, changes: { alerts } });
      }
      if (r.action.type === 'choose') return r.action;
      // No existe: si trae fecha u hora, se trata como algo nuevo.
      if (!parseCapture(details.text, now, { fill: false }).date && !parseCapture(details.text, now, { fill: false }).time) return r.action;
    }
  }

  // Trayecto o preparación de algo existente
  if (!startsCreate) {
    const details = extractDetails(text, norm);
    const { travel, prep } = details.found;
    if ((travel || prep) && !details.found.alerts.length) {
      const ref = cleanRef(details.norm.replace(/^(pon(le)?|cambia(le)?|ajusta|para|el|la)\b/g, ' ').replace(/\b(pon(le)?|cambia(le)?|ajusta|tardo|tardare|necesito|y|al|a|del|de|para)\b/g, ' '));
      const r = resolve(ref, state, now, ctx);
      if (r.action) return r.action;
      const changes = {};
      const said = [];
      if (travel) { changes.travel = travel; said.push(T(`${spoken(travel)} de trayecto`, `${spoken(travel, true)} of travel`)); }
      if (prep) { changes.prep = prep; said.push(T(`${spoken(prep)} para prepararte`, `${spoken(prep, true)} to get ready`)); }
      const next = { ...r.item, ...changes };
      let extra = '';
      if (next.time) {
        const leave = new Date(fromKey(next.date || today, next.time) - (next.travel || 0) * 60000);
        const ready = new Date(leave - (next.prep || 0) * 60000);
        extra = en
          ? (next.prep ? ` I'll remind you ${atTime(toTime(ready), true)} to get ready and ${atTime(toTime(leave), true)} to leave.` : ` I'll remind you ${atTime(toTime(leave), true)} to leave.`)
          : (next.prep ? ` Te aviso ${atTime(toTime(ready))} para prepararte y ${atTime(toTime(leave))} para salir.` : ` Te aviso ${atTime(toTime(leave))} para salir.`);
      }
      return say('update', T(`Anotado: ${said.join(' y ')} para ${r.item.title}.${extra}`, `Got it: ${said.join(' and ')} for ${r.item.title}.${extra}`), { id: r.item.id, changes });
    }
  }

  // Borrar
  const del = DELETE.exec(norm);
  if (del && !startsCreate) {
    const r = resolve(cleanRef(norm.slice(del[0].length)), state, now, ctx, { pendingOnly: false });
    if (r.action) return r.action;
    return say('delete', T(`¿Borro «${r.item.title}» (${describeWhen(r.item, today)})?`, `Should I delete “${r.item.title}” (${describeWhen(r.item, today, true)})?`), { id: r.item.id });
  }

  // Marcar como hecho
  const done = DONE.exec(norm) || DONE_HE.exec(norm) || (!QUESTION.test(norm) ? DONE_YA.exec(norm) : null);
  if (done && !startsCreate) {
    let ref = cleanRef(done[1]);
    const core = ref.replace(/^(?:(?:lo|la) )?(?:he )?(?:hice|hecho|termine|terminado|acabe|acabado|complete|completado|tome|tomado)\b\s*/, '');
    if (!tokens(core).length) {
      if (!/\b(lo|la)\b/.test(ref)) return say('unknown', T('¿Qué has terminado? Dímelo con su nombre.', 'What did you finish? Tell me its name.'));
      ref = '';
    }
    const r = resolve(ref, state, now, ctx);
    if (r.action) return r.action;
    const day = isRepeating(r.item) || !r.item.date || r.item.date < today ? today : r.item.date;
    if (isDone(r.item, day)) return say('answer', T(`${r.item.title} ya estaba marcada como hecha.`, `${r.item.title} was already checked off.`));
    const reply = en
      ? (r.item.kind === 'med' ? `Logged: you took ${r.item.title} ${atTime(toTime(now), true)}.` : `Done! I checked off ${r.item.title}.`)
      : (r.item.kind === 'med' ? `Registrada la toma de ${r.item.title} ${atTime(toTime(now))}.` : `¡Hecho! Marqué ${r.item.title}.`);
    return say('done', reply, { id: r.item.id, date: day });
  }

  // Mover, posponer o cambiar la hora/repetición de algo existente
  const edit = EDIT.exec(norm);
  if (edit) {
    const restText = text.slice(edit[0].length);
    const restNorm = norm.slice(edit[0].length);
    const noRepeat = /\b(no se repita|que no se repita|sin repetir|una sola vez|solo una vez|deje de repetirse)\b/.test(restNorm);
    const shiftDur = new RegExp(`\\b(${DUR})(?:\\s+(mas tarde|despues|antes|mas temprano))?\\b`).exec(restNorm);
    const parsed = parseCapture(restText, now, { fill: false });
    const isShift = SHIFT_VERB.test(edit[1]) && shiftDur && !parsed.time && !parsed.date;
    if (isShift || parsed.date || parsed.time || parsed.repeat !== 'none' || noRepeat) {
      let refNorm = isShift ? `${restNorm.slice(0, shiftDur.index)} ${restNorm.slice(shiftDur.index + shiftDur[0].length)}` : plain(parsed.title);
      refNorm = cleanRef(refNorm.replace(/\b(no se repita|que no se repita|sin repetir|una sola vez|solo una vez|deje de repetirse|hasta)\b/g, ' '));
      const r = resolve(refNorm, state, now, ctx);
      if (r.item) {
        const item = r.item;
        const changes = {};
        if (isShift) {
          const sign = /^(adelanta|adelantar)/.test(edit[1]) || /antes|temprano/.test(shiftDur[2] || '') ? -1 : 1;
          const minutes = toMinutes(shiftDur[1]) * sign;
          if (Math.abs(minutes) % 1440 === 0) {
            changes.date = addDays(item.date || today, minutes / 1440);
          } else {
            if (!item.time) return say('unknown', T(`${item.title} no tiene hora. Dime a qué hora la paso, por ejemplo: «muévelo a las 5».`, `${item.title} has no time. Tell me what time to move it to, for example: «muévelo a las 5».`));
            const moved = new Date(fromKey(item.date || today, item.time).getTime() + minutes * 60000);
            changes.date = toKey(moved);
            changes.time = toTime(moved);
          }
        } else {
          if (parsed.date) changes.date = parsed.date;
          if (parsed.time) {
            changes.time = parsed.time;
            if (!parsed.date && !item.date) changes.date = parsed.time > toTime(now) ? today : addDays(today, 1);
          }
          if (parsed.repeat !== 'none') { changes.repeat = parsed.repeat; if (!item.date && !changes.date) changes.date = today; }
          if (noRepeat) changes.repeat = 'none';
        }
        const next = { ...item, ...changes };
        if (isRepeating(item) && changes.date && !changes.repeat && !isShift && !noRepeat) {
          // Mover una repetición cambia toda la serie: se avisa.
          return say('update', T(`Cambié toda la serie: ${item.title} ahora es ${describeWhen(next, today)}.`, `I changed the whole series: ${item.title} is now ${describeWhen(next, today, true)}.`), { id: item.id, changes });
        }
        const pastWarn = !isRepeating(next) && next.date && next.time && fromKey(next.date, next.time) < now ? T(' Ojo: esa hora ya pasó.', ' Heads up: that time has already passed.') : '';
        return say('update', T(`Listo. ${item.title}: ${describeWhen(next, today)}.${pastWarn}`, `Done. ${item.title}: ${describeWhen(next, today, true)}.${pastWarn}`), { id: item.id, changes });
      }
      if (r.action.type === 'choose') return r.action;
      if (!/^(pon|ponle)$/.test(edit[1])) return r.action;
    } else if (!/^(pon|ponle)$/.test(edit[1])) {
      return say('unknown', T('Dime adónde lo muevo: por ejemplo «al viernes a las 5» o «30 minutos más tarde».', 'Tell me where to move it, for example «al viernes a las 5» or «30 minutos más tarde».'));
    }
  }

  // ¿Pregunta que no entendí? Mejor no apuntarla como tarea.
  if (QUESTION.test(norm) && !CREATE.test(norm)) {
    return say('unknown', T('No te he entendido. Prueba: «¿Qué tengo mañana?» o «Recuérdame llamar a mamá a las 6».', "Sorry, I didn't get that. Try «¿Qué tengo mañana?» or «Recuérdame llamar a mamá a las 6»."));
  }

  // Crear algo nuevo (también lo que no encaje en nada: mejor apuntarlo que perderlo)
  let createText = text;
  let createNorm = norm;
  [createText, createNorm] = replaceAligned(createText, createNorm, /^(?:avisame|avisarme|alertame)\s+(?:de\s+|que\s+|para\s+)?/g, () => '');
  const verb = CREATE.exec(createNorm);
  let kind = 'task';
  if (verb) {
    if (verb[1] === 'tengo') kind = 'event';
    createText = createText.slice(verb[0].length);
    createNorm = createNorm.slice(verb[0].length);
  }
  const lead = /^((?:una?|el|la) (?:tarea|cita|recordatorio|nota|evento|alarma|aviso)(?: (?:de|para|que diga|llamad[oa]))?|que|de|:)\s+/.exec(createNorm);
  if (lead) {
    if (/cita|evento/.test(lead[1])) kind = 'event';
    createText = createText.slice(lead[0].length);
    createNorm = createNorm.slice(lead[0].length);
  }
  const details = extractDetails(createText, createNorm);
  const parsed = parseCapture(details.text.replace(/[,;]\s*$/, ''), now);
  if (!parseCapture(details.text, now, { fill: false }).title) return say('unknown', T('¿Qué quieres que apunte?', 'What should I note down?'));
  const title = parsed.title.replace(/(?:[,;:\s]+(?:y|e|o|con)?)+$/i, '').trim();
  if (!title || !tokens(title).length) return say('unknown', T('¿Qué quieres que apunte?', 'What should I note down?'));
  if (/\b(cita|reunion|consulta|entrevista|turno|cumpleanos)\b/.test(plain(title))) kind = 'event';
  if (/\b(pastillas?|medicacion|medicamentos?|medicina|dosis)\b/.test(plain(title))) kind = 'med';
  const item = { title, kind, date: parsed.date, time: parsed.time, repeat: parsed.repeat };
  if (details.found.alerts.length) item.alerts = [...new Set(details.found.alerts)].sort((a, b) => b - a);
  if (details.found.travel) item.travel = details.found.travel;
  if (details.found.prep) item.prep = details.found.prep;
  const whenText = describeWhen({ ...item, repeat: item.repeat }, today, en);
  const alerts = item.alerts || state.settings?.defaultAlerts || [];
  const alertNote = item.time ? T(` Te aviso ${alertsText(alerts, item, now)}.`, ` I'll remind you ${alertsText(alerts, item, now, true)}.`) : '';
  const travelNote = item.travel ? T(` Con ${spoken(item.travel)} de trayecto.`, ` With ${spoken(item.travel, true)} of travel.`) : '';
  const pastWarn = item.date && item.time && item.repeat === 'none' && fromKey(item.date, item.time) < now ? T(' Ojo: esa hora ya pasó.', ' Heads up: that time has already passed.') : '';
  // `explicit`: se pidió apuntar («recuérdame…», «tengo…»). Si no, en manos libres se confirma antes.
  const explicit = !!verb || !!lead || /^(?:avisame|avisarme|alertame)\b/.test(norm);
  return say('create', T(`Apuntado: ${title}, ${whenText}.${alertNote}${travelNote}${pastWarn}`, `Noted: ${title}, ${whenText}.${alertNote}${travelNote}${pastWarn}`), { item, explicit });
}
