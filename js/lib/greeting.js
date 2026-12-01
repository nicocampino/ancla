// Texto del saludo del asistente. Lógica pura: se prueba sin navegador.

/** «Buenos días» hasta las 14, «Buenas tardes» hasta las 21 y «Buenas noches» el resto. */
export function salute(date) {
  const hour = date.getHours();
  if (hour >= 5 && hour < 14) return 'Buenos días';
  if (hour >= 14 && hour < 21) return 'Buenas tardes';
  return 'Buenas noches';
}

export const cleanName = (name) => String(name || '').replace(/\s+/g, ' ').trim().slice(0, 30);

const things = (n) => (n === 1 ? 'una cosa' : `${n} cosas`);
const remain = (n) => `${n === 1 ? 'queda' : 'quedan'} ${things(n)}`;

/**
 * Saludo breve: hola, cuánto queda hoy y qué es lo siguiente.
 * @param {object} p
 * @param {Date} p.date        ahora
 * @param {string} [p.name]    cómo quiere que le llame
 * @param {number} p.pending   cosas de hoy sin hacer
 * @param {number} p.done      cosas de hoy ya hechas
 * @param {number} p.carried   cosas de días anteriores sin decidir
 * @param {{title: string, time: string, minutes: number}|null} p.next  lo siguiente con hora
 * @param {number} [p.tomorrow] cosas de mañana (solo se dice por la noche si hoy no queda nada)
 */
export const greetingText = (info) => greetingParts(info).join(' ');

/** Las frases del saludo por separado: la primera es el «hola». */
export function greetingParts({ date, name, pending, done, carried, next, tomorrow = 0 }) {
  const who = cleanName(name);
  const parts = [`${salute(date)}${who ? `, ${who}` : ''}.`];
  if (pending > 0) parts.push(`Hoy te ${remain(pending)}.`);
  else if (done > 0) parts.push('Ya has hecho todo lo de hoy.');
  else parts.push('Hoy no tienes nada apuntado.');
  if (next) {
    const soon = next.minutes > 0 && next.minutes < 60 ? `, dentro de ${next.minutes === 1 ? '1 minuto' : `${next.minutes} minutos`}` : '';
    parts.push(`Lo siguiente: «${next.title}» a las ${next.time}${soon}.`);
  }
  if (carried > 0) parts.push(`De otros días ${remain(carried)} por decidir, sin prisa.`);
  if (pending === 0 && !next && tomorrow > 0 && date.getHours() >= 18) parts.push(`Mañana tienes ${things(tomorrow)}.`);
  return parts;
}
