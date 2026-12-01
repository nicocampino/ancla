// Entiende frases como "llamar al dentista mañana a las 10:30".
// La interfaz siempre muestra lo entendido antes de guardar.
import { toKey, toTime, addDays, fromKey, daysInMonth, pad } from './dates.js';

const WEEKDAYS = { domingo: 0, lunes: 1, martes: 2, miercoles: 3, jueves: 4, viernes: 5, sabado: 6 };
const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const DAY = Object.keys(WEEKDAYS).join('|');
const NUM = { un: 1, una: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, diez: 10, quince: 15, veinte: 20, treinta: 30 };
const AMOUNT = `(\\d{1,3}|${Object.keys(NUM).join('|')})`;

// Quita tildes sin cambiar la longitud, para poder recortar el texto original.
export const plain = (s) => s.split('').map((c) => c.normalize('NFD')[0]).join('').toLowerCase();

function nextWeekday(today, target) {
  const diff = (target - fromKey(today).getDay() + 7) % 7;
  return addDays(today, diff || 7);
}

function dateFromParts(today, day, month, year) {
  const now = fromKey(today);
  let y = year ?? now.getFullYear();
  if (month < 0 || month > 11 || day < 1 || day > daysInMonth(y, month)) return null;
  let key = `${y}-${pad(month + 1)}-${pad(day)}`;
  if (year === undefined && key < today) key = `${y + 1}-${pad(month + 1)}-${pad(day)}`;
  return key;
}

// fill: false = no inventar fecha (para editar algo que ya existe).
export function parseCapture(input, now = new Date(), { fill = true } = {}) {
  const today = toKey(now);
  let text = input.normalize('NFC');
  let norm = plain(text);
  const out = { title: '', date: null, time: null, repeat: 'none' };

  // Busca un patrón; si el manejador lo acepta, lo borra del texto.
  const take = (regex, handler) => {
    const m = regex.exec(norm);
    if (!m || handler(m) === false) return false;
    const blank = ' '.repeat(m[0].length);
    text = text.slice(0, m.index) + blank + text.slice(m.index + m[0].length);
    norm = norm.slice(0, m.index) + blank + norm.slice(m.index + m[0].length);
    return true;
  };

  // Repeticiones
  take(/\b(todos los dias|cada dia|a diario)\b/, () => { out.repeat = 'daily'; });
  take(/\b(de lunes a viernes|entre semana|dias laborables)\b/, () => { out.repeat = 'weekdays'; });
  take(new RegExp(`\\b(?:cada|todos los) (${DAY})s?\\b`), (m) => {
    out.repeat = 'weekly';
    const target = WEEKDAYS[m[1]];
    out.date = fromKey(today).getDay() === target ? today : nextWeekday(today, target);
  });
  take(/\b(cada semana|todas las semanas|semanalmente)\b/, () => { out.repeat = 'weekly'; });
  take(/\b(cada mes|todos los meses|mensualmente)\b/, () => { out.repeat = 'monthly'; });

  // "en 20 minutos" / "en 2 horas" fijan fecha y hora a la vez
  take(new RegExp(`\\b(?:en|dentro de) ${AMOUNT} (minutos?|min|horas?)\\b`), (m) => {
    const n = NUM[m[1]] ?? Number(m[1]);
    const d = new Date(now.getTime() + n * (m[2].startsWith('h') ? 60 : 1) * 60000);
    out.date = toKey(d);
    out.time = toTime(d);
  });
  take(new RegExp(`\\b(?:en|dentro de) ${AMOUNT} (dias?|semanas?)\\b`), (m) => {
    const n = NUM[m[1]] ?? Number(m[1]);
    out.date = addDays(today, n * (m[2].startsWith('s') ? 7 : 1));
  });

  // Hora
  if (!out.time) {
    let period = null;
    const setTime = (h, min, suffix) => {
      if (h > 23 || min > 59) return false;
      const s = (suffix || '').replace(/[.\s]/g, '');
      if (/(tarde|noche|pm)$/.test(s)) { if (h < 12) h += 12; }
      else if (/(manana|am|madrugada)$/.test(s)) { if (h === 12) h = 0; }
      else if (h >= 1 && h <= 6) h += 12; // "a las 5" casi siempre es por la tarde
      out.time = `${pad(h)}:${pad(min)}`;
    };
    const SUFFIX = '(\\s*(?:de la manana|de la tarde|de la noche|de la madrugada|a\\.?\\s?m\\.?(?![a-z])|p\\.?\\s?m\\.?(?![a-z])))?';
    take(new RegExp(`\\ba las? (\\d{1,2})(?:[:.h](\\d{2}))?(?!\\d)( y media| y cuarto)?${SUFFIX}`), (m) => {
      const min = m[3] ? (m[3].includes('media') ? 30 : 15) : Number(m[2] || 0);
      return setTime(Number(m[1]), min, m[4]);
    })
      || take(new RegExp(`\\b(\\d{1,2}):(\\d{2})(?!\\d)${SUFFIX}`), (m) => setTime(Number(m[1]), Number(m[2]), m[3]))
      || take(/\b(\d{1,2})\s?(am|pm)\b/, (m) => setTime(Number(m[1]), 0, m[2]))
      || take(/\b(?:al )?mediodia\b/, () => { out.time = '12:00'; });
    take(/\b(?:por|en) la (manana|tarde|noche)\b/, (m) => { period = m[1]; });
    if (!out.time && period) out.time = { manana: '09:00', tarde: '17:00', noche: '21:00' }[period];
  }

  // Fecha
  if (!out.date) {
    take(/\bpasado manana\b/, () => { out.date = addDays(today, 2); })
      || take(/\b(?:para )?manana\b/, () => { out.date = addDays(today, 1); })
      || take(/\b(?:para )?hoy\b/, () => { out.date = today; })
      || take(/\besta (tarde|noche)\b/, (m) => {
        out.date = today;
        if (!out.time) out.time = m[1] === 'tarde' ? '17:00' : '21:00';
      })
      || take(new RegExp(`\\b(?:para |antes del |antes de |hasta el |hasta )?(?:el |al )?(?:(?:${DAY}),? )?(\\d{1,2}) de (${MONTHS.join('|')})(?: de (\\d{4}))?\\b`), (m) => {
        const key = dateFromParts(today, Number(m[1]), MONTHS.indexOf(m[2]), m[3] ? Number(m[3]) : undefined);
        if (!key) return false;
        out.date = key;
      })
      || take(/\b(?:para |antes del |antes de |hasta el |hasta )?(?:el |al )?(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?\b/, (m) => {
        const key = dateFromParts(today, Number(m[1]), Number(m[2]) - 1, m[3] ? Number(m[3]) : undefined);
        if (!key) return false;
        out.date = key;
      })
      // «Antes del viernes» / «hasta el viernes»: plazo. Va antes que «al viernes» para no confundirlo con «del viernes al lunes».
      || take(new RegExp(`\\b(?:antes del|antes de el|hasta el) (${DAY})\\b`), (m) => { out.date = nextWeekday(today, WEEKDAYS[m[1]]); })
      || take(new RegExp(`\\b(?:para )?(?:el |al |este |el proximo |al proximo |proximo )(${DAY})(?: que viene)?\\b`), (m) => { out.date = nextWeekday(today, WEEKDAYS[m[1]]); })
      || take(new RegExp(`\\b(${DAY})$`), (m) => { out.date = nextWeekday(today, WEEKDAYS[m[1]]); });
  }

  // Hora sin fecha: hoy, o mañana si esa hora ya pasó. Repetición sin fecha: desde hoy.
  if (fill && out.time && !out.date) out.date = out.time > toTime(now) ? today : addDays(today, 1);
  if (fill && out.repeat !== 'none' && !out.date) out.date = today;

  const title = text.replace(/\s+/g, ' ').replace(/^[\s,;.-]+|[\s,;-]+$/g, '').trim();
  out.title = title ? title.charAt(0).toUpperCase() + title.slice(1) : (fill ? input.trim() : '');
  return out;
}
