// Palabra de activación («Oye KYRO»), órdenes para controlar la conversación por voz
// y una pista del idioma de una frase. Lógica pura: se prueba sin navegador.
import { plain } from './parser.js';

// El dictado escribe «KYRO» de muchas formas. Las dudosas («Ciro», «Cairo») solo valen detrás de «oye/hey».
const NAME = '(?:kyro|kiro|kairo|quiro|kyros|kiros|kairos|kyrou)';
const LOOSE = '(?:ciro|cairo|giro|guiro|tiro)';
const CALL = '(?:oye|hey|ey|ei|eh|ok|okey|okay|hola|hello|hi)';
const WAKE_RE = new RegExp(`(?:^|[\\s,.¿¡])(?:${CALL}[\\s,]+(?:${NAME}|${LOOSE})|${NAME})\\b[\\s,.:;!?¡¿]*`);

// `plain` conserva la longitud, así que los índices valen para el texto original.
const norm = (text) => plain(String(text || '')).replace(/[¿¡?!.,;:]/g, ' ').replace(/\s+/g, ' ').trim();

/** ¿Lleva la palabra de activación? `rest` es lo que se dijo después («Oye KYRO, apunta pan» → «apunta pan»). */
export function findWake(text) {
  const original = String(text || '');
  const m = WAKE_RE.exec(plain(original));
  if (!m) return { found: false, rest: original.trim() };
  return { found: true, rest: original.slice(m.index + m[0].length).replace(/^[\s,.:;!?¡¿]+/, '').trim() };
}

const STOP = /^(?:para|paralo|stop|calla|callate|silencio|basta|espera|corta|ya esta|vale ya|shh+|chis+t?)$/;
const SLEEP = /^(?:duermete|a dormir|deja de escuchar|para de escuchar|no escuches|adios|hasta luego|hasta manana|stop listening|go to sleep)(?: kyro| kiro)?$/;
const SAY_SPANISH = /\b(?:respondeme|contestame|hablame|habla|responde|contesta|dimelo)(?: siempre| ya)? en (?:espanol|castellano)\b/;
const SAY_ENGLISH = /\b(?:respondeme|contestame|hablame|habla|responde|contesta|dimelo)(?: siempre| ya)? en ingles\b|\b(?:speak|answer|reply|talk)(?: to me)? in english\b/;
const TRANSLATE_OFF = /\b(?:deja de traducir|no traduzcas|sin traducir|quita la traduccion)\b/;
const TRANSLATE_ON = /\b(?:traduce(?:me)? (?:lo que digo|todo|al ingles)|vuelve a traducir|pon la traduccion)\b/;

/** Órdenes que controlan la conversación, no la agenda. null si no es ninguna. */
export function controlCommand(text) {
  const n = norm(text);
  if (!n) return null;
  if (STOP.test(n)) return { type: 'stop' };
  if (SLEEP.test(n)) return { type: 'sleep' };
  if (SAY_SPANISH.test(n)) return { type: 'lang', lang: 'es' };
  if (SAY_ENGLISH.test(n)) return { type: 'lang', lang: 'en' };
  if (TRANSLATE_OFF.test(n)) return { type: 'translate', on: false };
  if (TRANSLATE_ON.test(n)) return { type: 'translate', on: true };
  return null;
}

/** Mientras KYRO habla, solo cortan «para», «calla»… o «Oye KYRO»: lo demás puede ser su propia voz. */
export function interrupts(text) {
  const n = norm(text);
  return /^(?:para|stop|calla|callate|silencio|basta|espera|corta)\b/.test(n) || findWake(text).found;
}

const ES_WORDS = new Set(('el la los las de del que y en por para con una un mi me te se es esta estoy tengo hay pero como cuando donde mas muy ya lo le al su sus hoy manana ayer no si '
  + 'borra apunta anota mueve cambia pon quita avisame recuerdame dime marca pospon').split(' '));
const EN_WORDS = new Set('the and to of is are you i my it what for with have do at on this that be will can your me please tomorrow today not'.split(' '));

/** Pista del idioma: 'es', 'en' o null si no está claro. */
export function guessLanguage(text) {
  const raw = String(text || '');
  if (/[ñ¿¡áéíóú]/i.test(raw)) return 'es';
  const words = norm(raw).split(' ').filter(Boolean);
  let es = 0;
  let enCount = 0;
  for (const w of words) {
    if (ES_WORDS.has(w)) es += 1;
    if (EN_WORDS.has(w)) enCount += 1;
  }
  if (es === enCount) return null;
  return es > enCount ? 'es' : 'en';
}
