// Traducción al inglés de lo que dices.
// 1) El traductor integrado de Chrome (Translator API): funciona en el propio ordenador, gratis y rápido.
//    Solo existe en Chrome de escritorio; la primera vez descarga su modelo y eso exige un toque.
// 2) Si no hay, OpenJarvis en tu ordenador (más lento y aproximado).
// Nunca se envía a servicios de traducción de terceros.
import { jarvisOn, translateWithJarvis } from './jarvis.js';
import { guessLanguage } from './lib/wake.js';

const PAIR = { sourceLanguage: 'es', targetLanguage: 'en' };
let translator = null;
let preparing = null;
let lastState = null;
const cache = new Map();

// Algunos navegadores tienen la API pero nunca contestan: no se espera más de unos segundos.
const within = (promise, ms) => Promise.race([promise, new Promise((_, reject) => setTimeout(() => reject(new Error('El traductor no responde.')), ms))]);

/** 'unsupported' (no hay API), 'unavailable', 'downloadable', 'downloading' o 'available'. */
export async function chromeTranslatorState() {
  if (translator) return 'available';
  if (!('Translator' in globalThis)) return 'unsupported';
  if (lastState === 'unavailable') return lastState;
  try { lastState = await within(globalThis.Translator.availability(PAIR), 3000); } catch { lastState = 'unavailable'; }
  return lastState;
}

/** Prepara el traductor de Chrome. Si hay que descargar el modelo, llamar desde un toque. */
export function prepareChromeTranslator(onProgress) {
  if (translator) return Promise.resolve(translator);
  if (!('Translator' in globalThis)) return Promise.reject(new Error('Este navegador no tiene traductor integrado.'));
  preparing ||= globalThis.Translator.create({
    ...PAIR,
    monitor(m) { m.addEventListener('downloadprogress', (e) => onProgress?.(e.loaded)); },
  }).then((t) => { translator = t; return t; }).finally(() => { preparing = null; });
  return preparing;
}

/** Qué traductor se usaría ahora: 'chrome', 'jarvis' o null. */
export async function translationEngine() {
  if (translator) return 'chrome';
  if (await chromeTranslatorState() === 'available') {
    try { await within(prepareChromeTranslator(), 5000); return 'chrome'; } catch { /* sigue con el siguiente */ }
  }
  return jarvisOn() ? 'jarvis' : null;
}

/**
 * Traduce al inglés. Devuelve { text, engine } o null si no hay ningún traductor.
 * Si ya parece inglés, lo devuelve tal cual (engine 'none').
 */
export async function translateToEnglish(text) {
  const clean = String(text || '').trim();
  if (!clean) return null;
  if (guessLanguage(clean) === 'en') return { text: clean, engine: 'none' };
  if (cache.has(clean)) return cache.get(clean);
  const engine = await translationEngine();
  let result = null;
  if (engine === 'chrome') result = { text: (await within(translator.translate(clean), 8000)).trim(), engine };
  else if (engine === 'jarvis') {
    const out = await translateWithJarvis(clean);
    result = out ? { text: out, engine } : null;
  }
  if (result?.text) {
    cache.set(clean, result);
    if (cache.size > 100) cache.delete(cache.keys().next().value);
  }
  return result;
}
