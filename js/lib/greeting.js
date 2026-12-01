// Texto del saludo del asistente, en español o en inglés. Lógica pura: se prueba sin navegador.
import { atTime } from './assistant.js';

/** «Buenos días» hasta las 14, «Buenas tardes» hasta las 21 y «Buenas noches» el resto. */
export function salute(date, en = false) {
  const hour = date.getHours();
  if (en) {
    if (hour >= 5 && hour < 12) return 'Good morning';
    if (hour >= 12 && hour < 18) return 'Good afternoon';
    return 'Good evening';
  }
  if (hour >= 5 && hour < 14) return 'Buenos días';
  if (hour >= 14 && hour < 21) return 'Buenas tardes';
  return 'Buenas noches';
}

export const cleanName = (name) => String(name || '').replace(/\s+/g, ' ').trim().slice(0, 30);

const things = (n) => (n === 1 ? 'una cosa' : `${n} cosas`);
const remain = (n) => `${n === 1 ? 'queda' : 'quedan'} ${things(n)}`;
const thingsEn = (n) => (n === 1 ? 'one thing' : `${n} things`);

export const greetingText = (info) => greetingParts(info).join(' ');

/**
 * Saludo breve: hola, cuánto queda hoy y qué es lo siguiente. Devuelve las frases por separado (la primera es el «hola»).
 * @param {object} p
 * @param {Date} p.date        ahora
 * @param {string} [p.name]    cómo quiere que le llame
 * @param {number} p.pending   cosas de hoy sin hacer
 * @param {number} p.done      cosas de hoy ya hechas
 * @param {number} p.carried   cosas de días anteriores sin decidir
 * @param {{title: string, time: string, minutes: number}|null} p.next  lo siguiente con hora
 * @param {number} [p.tomorrow] cosas de mañana (solo se dice por la noche si hoy no queda nada)
 * @param {'es'|'en'} [p.lang]
 */
export function greetingParts({ date, name, pending, done, carried, next, tomorrow = 0, lang = 'es' }) {
  const en = lang === 'en';
  const who = cleanName(name);
  const parts = [`${salute(date, en)}${who ? `, ${who}` : ''}.`];
  const evening = pending === 0 && !next && tomorrow > 0 && date.getHours() >= 18;
  if (en) {
    if (pending > 0) parts.push(`You have ${thingsEn(pending)} left today.`);
    else if (done > 0) parts.push("You've done everything for today.");
    else parts.push('Nothing on your list today.');
    if (next) {
      const soon = next.minutes > 0 && next.minutes < 60 ? `, in ${next.minutes === 1 ? '1 minute' : `${next.minutes} minutes`}` : '';
      parts.push(`Next up: “${next.title}” ${atTime(next.time, true)}${soon}.`);
    }
    if (carried > 0) parts.push(`${carried === 1 ? 'One thing' : `${carried} things`} from earlier days ${carried === 1 ? 'is' : 'are'} waiting for a decision, no rush.`);
    if (evening) parts.push(`Tomorrow you have ${thingsEn(tomorrow)}.`);
    return parts;
  }
  if (pending > 0) parts.push(`Hoy te ${remain(pending)}.`);
  else if (done > 0) parts.push('Ya has hecho todo lo de hoy.');
  else parts.push('Hoy no tienes nada apuntado.');
  if (next) {
    const soon = next.minutes > 0 && next.minutes < 60 ? `, dentro de ${next.minutes === 1 ? '1 minuto' : `${next.minutes} minutos`}` : '';
    parts.push(`Lo siguiente: «${next.title}» a las ${next.time}${soon}.`);
  }
  if (carried > 0) parts.push(`De otros días ${remain(carried)} por decidir, sin prisa.`);
  if (evening) parts.push(`Mañana tienes ${things(tomorrow)}.`);
  return parts;
}
