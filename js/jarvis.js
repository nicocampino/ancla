// Conexión con OpenJarvis en este ordenador. Los ajustes (y la clave) se quedan en este navegador:
// no van a la copia de Drive ni a ningún otro sitio.
import { normalizeSettings, rewriteRequest, cleanRewrite, readCompletion, translateRequest, chatRequest, cleanFree } from './lib/jarvis.js';

const KEY = 'ancla.jarvis';
const TIMEOUT = 45000; // el modelo pequeño tarda unos segundos; la primera vez, más

let settings = (() => {
  try { return normalizeSettings(JSON.parse(localStorage.getItem(KEY) || '{}')); } catch { return normalizeSettings({}); }
})();

export const jarvisSettings = () => ({ ...settings });
export const jarvisOn = () => settings.enabled;

export function saveJarvisSettings(next) {
  settings = normalizeSettings(next);
  try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch { /* sin espacio */ }
  return jarvisSettings();
}

async function call(path, { method = 'GET', body } = {}, current = settings) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT);
  try {
    const response = await fetch(`${current.url}${path}`, {
      method,
      signal: controller.signal,
      headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(current.key ? { Authorization: `Bearer ${current.key}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (response.status === 401) throw new Error('OpenJarvis pide la clave, o la clave no es correcta.');
    if (!response.ok) throw new Error(`OpenJarvis respondió con un error (${response.status}).`);
    return await response.json();
  } catch (error) {
    if (error.name === 'AbortError') throw new Error('OpenJarvis tardó demasiado en responder.');
    if (error instanceof TypeError) throw new Error('No llego a OpenJarvis. ¿Está en marcha en este ordenador?');
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

/** Pide a OpenJarvis que reescriba la frase. Devuelve la orden limpia o '' si no sirvió. */
export async function rewriteWithJarvis(text) {
  return cleanRewrite(readCompletion(await call('/v1/chat/completions', { method: 'POST', body: rewriteRequest(text, settings.model) })));
}

/** Traducción al inglés con el modelo local (respaldo; puede equivocarse). */
export async function translateWithJarvis(text) {
  return cleanFree(readCompletion(await call('/v1/chat/completions', { method: 'POST', body: translateRequest(text, settings.model) })));
}

/** Respuesta de conversación corta, en el idioma pedido. `history`: mensajes {role, content} anteriores. */
export async function chatWithJarvis(text, lang, history = []) {
  return cleanFree(readCompletion(await call('/v1/chat/completions', { method: 'POST', body: chatRequest(text, settings.model, lang, history) })), 400);
}

/** Comprueba la conexión y la clave con unos ajustes (guardados o no). */
export async function checkJarvis(candidate) {
  const current = normalizeSettings(candidate || settings);
  await call('/health', {}, { ...current, key: '' });
  const models = await call('/v1/models', {}, current);
  const ids = (models?.data || []).map((m) => m.id);
  return ids.includes(current.model)
    ? `Conectado. El modelo ${current.model} está listo.`
    : `Conectado, pero OpenJarvis no tiene el modelo ${current.model}. Descárgalo con: ollama pull ${current.model}`;
}
