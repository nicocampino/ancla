// Estado de la app. Todo se guarda solo en este dispositivo.
import { toKey, addDays } from './lib/dates.js';
import { isRepeating, isDone } from './lib/schedule.js';

const KEY = 'ancla.v1';
export const uid = () => (globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`);
export const today = () => toKey(new Date());

const defaults = () => ({
  version: 1, items: [], routines: [],
  checklists: [{ id: uid(), name: 'Antes de salir', items: ['Llaves', 'Cartera', 'Teléfono', 'Medicación (si toca)'].map((text) => ({ id: uid(), text, checked: false })) }],
  plans: [], places: [], timeLog: [], focus: null, priorities: {},
  acks: {}, snoozes: {}, lastReview: null, lastBackup: null,
  settings: {
    sound: true, voiceReplies: true, defaultAlerts: [60, 10], welcomed: false, greet: true, greetAloud: true, name: '',
    // Manos libres: escuchar al abrir, despertar con «Oye KYRO», responder en inglés y traducir lo que dices.
    handsfree: true, wake: true, replyLang: 'en', translate: true, enVoice: '',
    voiceEngine: false, // el motor de voz del Mac (voice/): se activa en Más → Asistente de voz
  },
});

// Acepta datos antiguos o incompletos sin romper la app.
export function normalize(data) {
  if (!data || typeof data !== 'object' || !Array.isArray(data.items)) throw new Error('El archivo no es una copia válida.');
  const base = defaults();
  const out = { ...base, ...data, settings: { ...base.settings, ...data.settings } };
  for (const k of ['items', 'routines', 'checklists', 'plans', 'places', 'timeLog']) if (!Array.isArray(out[k])) out[k] = base[k];
  for (const k of ['priorities', 'acks', 'snoozes']) if (!out[k] || typeof out[k] !== 'object') out[k] = {};
  out.items = out.items.filter((i) => i && i.id && typeof i.title === 'string')
    .map((i) => ({ ...i, alerts: Array.isArray(i.alerts) ? i.alerts : [], steps: Array.isArray(i.steps) ? i.steps : [], doneDates: i.doneDates || {}, repeat: i.repeat || 'none' }));
  out.routines = out.routines.filter((r) => r && r.id)
    .map((r) => ({ ...r, steps: Array.isArray(r.steps) ? r.steps : [], days: Array.isArray(r.days) ? r.days : [], log: r.log || {} }));
  out.checklists = out.checklists.filter((c) => c && Array.isArray(c.items));
  return out;
}

export let loadError = null;
function load() {
  let raw = null;
  try {
    raw = localStorage.getItem(KEY);
    return raw ? normalize(JSON.parse(raw)) : defaults();
  } catch (error) {
    // No pisar datos que no se pudieron leer.
    try { if (raw) localStorage.setItem(`${KEY}.dañado.${Date.now()}`, raw); } catch { /* sin espacio */ }
    loadError = 'No pude leer tus datos guardados. He apartado una copia sin modificarla.';
    return defaults();
  }
}

export let state = load();
const listeners = new Set();
export const subscribe = (fn) => listeners.add(fn);
const emit = () => listeners.forEach((fn) => fn());
export let saveFailed = false;

export function commit(change) {
  change(state);
  prune();
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
    saveFailed = false;
  } catch {
    saveFailed = true;
  }
  emit();
}

function prune() {
  const limit = Date.now() - 14 * 86400000;
  for (const [id, at] of Object.entries(state.acks)) if (at < limit) delete state.acks[id];
  const oldDay = addDays(today(), -14);
  for (const day of Object.keys(state.priorities)) if (day < oldDay) delete state.priorities[day];
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => { if (e.key === KEY) { state = load(); emit(); } });
}

export function replaceAll(data) {
  const next = normalize(data);
  commit(() => { state = next; });
}

const clearAlerts = (s, id) => {
  for (const map of [s.acks, s.snoozes]) for (const k of Object.keys(map)) if (k.startsWith(`${id}|`)) delete map[k];
};

export function newItem(extra = {}) {
  return {
    id: uid(), title: '', notes: '', kind: 'task', date: null, time: null, repeat: 'none',
    alerts: [...state.settings.defaultAlerts], travel: 0, prep: 0, estimate: 0, steps: [],
    doneAt: null, doneDates: {}, createdAt: Date.now(), ...extra,
  };
}

export function saveItem(item) {
  commit((s) => {
    const index = s.items.findIndex((i) => i.id === item.id);
    const old = s.items[index];
    const moved = !old || ['date', 'time', 'repeat', 'travel', 'prep'].some((k) => old[k] !== item[k]) || String(old.alerts) !== String(item.alerts);
    const next = { ...item, scheduledAt: moved ? Date.now() : old.scheduledAt };
    if (moved) { clearAlerts(s, item.id); if (old && old.date !== item.date) next.doneAt = null; }
    if (index < 0) s.items.push(next); else s.items[index] = next;
  });
}

// Devuelve una función para deshacer.
export function removeFrom(list, id) {
  const index = state[list].findIndex((x) => x.id === id);
  if (index < 0) return () => {};
  const [gone] = state[list].slice(index, index + 1);
  commit((s) => { s[list].splice(index, 1); });
  return () => commit((s) => { s[list].splice(index, 0, gone); });
}

export function setDone(id, key, done) {
  commit((s) => {
    const item = s.items.find((i) => i.id === id);
    if (!item) return;
    if (isRepeating(item)) {
      if (done) item.doneDates[key] = Date.now(); else delete item.doneDates[key];
    } else {
      item.doneAt = done ? Date.now() : null;
    }
  });
}

export const priorityIds = (key) => state.priorities[key] || [];

// Máximo 3 prioridades: devuelve false si ya están ocupadas.
export function togglePriority(id, key) {
  const current = priorityIds(key).filter((x) => {
    const item = state.items.find((i) => i.id === x);
    return item && (x === id || !isDone(item, key));
  });
  const has = current.includes(id);
  if (!has && current.length >= 3) return false;
  commit((s) => { s.priorities[key] = has ? current.filter((x) => x !== id) : [...current, id]; });
  return true;
}

export function toggleRoutineStep(routineId, stepId, key, done) {
  commit((s) => {
    const r = s.routines.find((x) => x.id === routineId);
    if (!r) return;
    const set = new Set(r.log[key] || []);
    if (done) set.add(stepId); else set.delete(stepId);
    r.log[key] = [...set];
    const limit = addDays(key, -30);
    for (const day of Object.keys(r.log)) if (day < limit) delete r.log[day];
  });
}

export function saveRoutine(routine) {
  commit((s) => {
    const index = s.routines.findIndex((r) => r.id === routine.id);
    const old = s.routines[index];
    const moved = !old || old.time !== routine.time || String(old.days) !== String(routine.days);
    if (moved) clearAlerts(s, routine.id);
    const next = { ...routine, scheduledAt: moved ? Date.now() : old.scheduledAt };
    if (index < 0) s.routines.push(next); else s.routines[index] = next;
  });
}
