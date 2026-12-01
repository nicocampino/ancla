// OpenJarvis como ayuda del asistente. Funciones puras y probadas.
// Idea: el modelo pequeño se equivoca con fechas y horas, así que no calcula nada.
// Solo reescribe la frase con palabras que las reglas de KYRO ya entienden; KYRO
// calcula fechas y horas y enseña el resultado antes de hacer nada.

export const DEFAULTS = { enabled: false, url: 'http://127.0.0.1:8000', model: 'qwen3.5:2b', key: '' };

export const REWRITE_PROMPT = `Reescribe lo que dice el usuario como UNA orden corta para una agenda, en español, con este estilo:
- Para apuntar: «recuérdame <tarea> <día> a las <hora>». Si dice trayecto: añade «con <N> minutos de trayecto».
- Para cambiar algo ya apuntado: «mueve <tarea> al <día> a las <hora>».
- Para avisos: «avísame <N> minutos antes de <tarea>».
- Para marcar algo como hecho: «ya he <tarea>».
- Para preguntar: «¿qué tengo <día>?».
- Si se siente bloqueado o agobiado: «estoy bloqueado».
Usa palabras de día tal cual («mañana», «pasado mañana», «el viernes», «el 10 de diciembre», «el sábado»). «Finde» es «el sábado». «Mediodía» son las 12. «Esta tarde» son las 17. «Dentro de dos horas» queda igual.
No inventes horas ni días que el usuario no diga. Responde solo con la orden, sin comillas.
Ejemplos:
Usuario: mañana a las 8 tengo que ir al banco, tardo 15 minutos → recuérdame ir al banco mañana a las 8 con 15 minutos de trayecto
Usuario: la cena con Luis mejor el domingo → mueve cena con Luis al domingo
Usuario: no me dejes olvidar el regalo de mamá → recuérdame comprar el regalo de mamá`;

/** Cuerpo de la petición para la API compatible con OpenAI de OpenJarvis. */
export const rewriteRequest = (text, model) => ({
  model,
  temperature: 0,
  max_tokens: 80,
  stream: false,
  messages: [{ role: 'system', content: REWRITE_PROMPT }, { role: 'user', content: text }],
});

// Traducción de respaldo cuando el navegador no trae traductor. El modelo pequeño confunde a veces
// expresiones («pasado mañana»), por eso se le recuerdan y la app la marca como aproximada.
export const TRANSLATE_PROMPT = `Translate the user's message from Spanish into natural, fluent, conversational English.
Keep the meaning, tone, slang and context. Keep names as they are. "Pasado mañana" means "the day after tomorrow". "Que no se me olvide…" means "I mustn't forget to…". "Estoy hasta arriba" means "I'm swamped".
Do not answer the message and do not explain: output only the English translation.`;

export const translateRequest = (text, model) => ({
  model,
  temperature: 0,
  max_tokens: 160,
  stream: false,
  messages: [{ role: 'system', content: TRANSLATE_PROMPT }, { role: 'user', content: text }],
});

// Conversación cuando lo que dices no es una orden de la agenda.
export const chatPrompt = (lang) => `You are KYRO, a warm, quick and down-to-earth personal assistant for someone with ADHD. The user talks to you in Spanish.
${lang === 'en' ? 'ALWAYS reply in natural, friendly spoken ENGLISH, even though the user writes in Spanish.' : 'Responde siempre en español natural y cercano.'}
Use one to three short sentences, with no lists and no markdown.
You can only talk. You cannot browse, book, call, buy or look anything up, and you cannot see or change their agenda: never say you did or will do any of that. If they want to note or change something, tell them to say it like «recuérdame…» or «mueve…».
Never invent facts about their schedule. If you don't know, say so briefly.`;

// El modelo pequeño tiende a contestar en el idioma del usuario: se le recuerda junto a la frase.
export const chatRequest = (text, model, lang, history = []) => ({
  model,
  temperature: 0.5,
  max_tokens: 140,
  stream: false,
  messages: [
    { role: 'system', content: chatPrompt(lang) },
    ...history.slice(-6),
    { role: 'user', content: lang === 'en' ? `${text}\n\n(Answer in English.)` : text },
  ],
});

/** Texto libre del modelo: sin bloques de pensamiento, comillas que lo envuelvan ni markdown. Vacío si no sirve. */
export function cleanFree(raw, max = 500) {
  const unquote = (s) => s.trim().replace(/^["'«“]+(.*?)["'»”]*$/, '$1').trim();
  const text = unquote(unquote(String(raw ?? '')
    .replace(/<think>[\s\S]*?<\/think>/g, '')
    .replace(/[*_#`]/g, '')
    .replace(/\s+/g, ' '))
    .replace(/^(?:translation|english|traducci[oó]n|respuesta|kyro)\s*:\s*/i, ''));
  return text.length >= 1 && text.length <= max ? text : (text.length > max ? `${text.slice(0, max - 1)}…` : '');
}

/** Se queda con la primera línea útil, sin comillas, prefijos ni punto final. Vacío si no sirve. */
export function cleanRewrite(raw) {
  const line = String(raw ?? '')
    .replace(/<think>[\s\S]*?<\/think>/g, '')
    .split('\n').map((l) => l.trim()).find(Boolean) || '';
  const text = line
    .replace(/^(?:orden|respuesta|usuario)\s*:\s*/i, '')
    .replace(/^.*?→\s*/, '')
    .replace(/^["'«“]+|["'»”]+$/g, '')
    .replace(/[.。]+$/, '')
    .trim();
  return text.length >= 3 && text.length <= 200 ? text : '';
}

/** Texto de la respuesta de /v1/chat/completions, o un error claro. */
export function readCompletion(data) {
  const content = data?.choices?.[0]?.message?.content;
  if (typeof content !== 'string') throw new Error('OpenJarvis respondió algo que no entiendo.');
  return content;
}

/** Normaliza los ajustes guardados. La dirección solo puede ser este ordenador (es lo que permite la CSP). */
export function normalizeSettings(raw) {
  const s = { ...DEFAULTS, ...(raw && typeof raw === 'object' ? raw : {}) };
  s.enabled = !!s.enabled;
  s.url = String(s.url || DEFAULTS.url).trim().replace(/\/+$/, '');
  if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d{1,5})?$/.test(s.url)) s.url = DEFAULTS.url;
  s.model = String(s.model || DEFAULTS.model).trim().slice(0, 80) || DEFAULTS.model;
  s.key = String(s.key || '').trim().slice(0, 200);
  return s;
}
