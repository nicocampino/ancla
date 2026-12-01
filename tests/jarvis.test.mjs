import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanRewrite, readCompletion, normalizeSettings, rewriteRequest, DEFAULTS } from '../js/lib/jarvis.js';
import { interpret } from '../js/lib/assistant.js';

test('limpia lo que devuelve el modelo', () => {
  assert.equal(cleanRewrite('recuérdame llevar el coche al taller el sábado'), 'recuérdame llevar el coche al taller el sábado');
  assert.equal(cleanRewrite('«Recuérdame comprar pilas.»\nEspero que te sirva'), 'Recuérdame comprar pilas');
  assert.equal(cleanRewrite('<think>a ver…</think>\n\nmueve informe al lunes'), 'mueve informe al lunes');
  assert.equal(cleanRewrite('Usuario: el informe mejor el lunes → mueve informe al lunes'), 'mueve informe al lunes');
  assert.equal(cleanRewrite('Orden: estoy bloqueado'), 'estoy bloqueado');
  assert.equal(cleanRewrite(''), '');
  assert.equal(cleanRewrite('ok'), '');
  assert.equal(cleanRewrite('x'.repeat(300)), '');
});

test('lee la respuesta de la API compatible con OpenAI', () => {
  assert.equal(readCompletion({ choices: [{ message: { content: 'hola' } }] }), 'hola');
  assert.throws(() => readCompletion({ detail: 'error' }), /no entiendo/);
});

test('los ajustes solo aceptan este ordenador', () => {
  assert.deepEqual(normalizeSettings(null), DEFAULTS);
  assert.equal(normalizeSettings({ url: 'http://localhost:9000/' }).url, 'http://localhost:9000');
  assert.equal(normalizeSettings({ url: 'https://ejemplo.com' }).url, DEFAULTS.url);
  assert.equal(normalizeSettings({ url: 'http://192.168.1.5:8000' }).url, DEFAULTS.url);
  assert.equal(normalizeSettings({ enabled: 'sí', model: '  ' }).enabled, true);
  assert.equal(normalizeSettings({ model: '  ' }).model, DEFAULTS.model);
});

test('la petición lleva el prompt del sistema y la frase', () => {
  const body = rewriteRequest('esta tarde gimnasio', 'qwen3.5:2b');
  assert.equal(body.model, 'qwen3.5:2b');
  assert.equal(body.temperature, 0);
  assert.equal(body.messages[0].role, 'system');
  assert.deepEqual(body.messages[1], { role: 'user', content: 'esta tarde gimnasio' });
});

test('las órdenes del estilo que pide el prompt las entienden las reglas', () => {
  const now = new Date(2026, 11, 1, 10, 0);
  const st = { items: [{ id: 'i', title: 'Informe', date: '2026-12-04', time: '12:00', repeat: 'none', alerts: [0], doneDates: {}, steps: [] }], routines: [], settings: { defaultAlerts: [0] } };
  const said = (text) => interpret(text, st, now, { events: [] });
  assert.equal(said('recuérdame llevar el coche al taller el sábado').item.date, '2026-12-05');
  assert.equal(said('recuérdame ir al banco mañana a las 8 con 15 minutos de trayecto').item.travel, 15);
  assert.equal(said('mueve informe al lunes').changes.date, '2026-12-07');
  assert.deepEqual(said('avísame 30 minutos antes de informe').changes.alerts, [30, 0]);
  assert.equal(said('estoy bloqueado').type, 'stuck');
});

test('conversación y traducción con OpenJarvis', async () => {
  const { chatRequest, translateRequest, cleanFree } = await import('../js/lib/jarvis.js');
  const chat = chatRequest('¿qué opinas?', 'qwen3.5:2b', 'en', [{ role: 'user', content: 'hola' }]);
  assert.equal(chat.messages[0].role, 'system');
  assert.match(chat.messages[0].content, /ALWAYS reply in natural, friendly spoken ENGLISH/);
  assert.match(chat.messages.at(-1).content, /\(Answer in English\.\)$/);
  assert.equal(chat.messages.length, 3);
  assert.equal(chatRequest('hola', 'm', 'es').messages.at(-1).content, 'hola');
  assert.match(translateRequest('pasado mañana', 'm').messages[0].content, /day after tomorrow/);
  assert.equal(cleanFree('<think>hmm</think>\n"Translation: I\'m swamped."'), "I'm swamped.");
  assert.equal(cleanFree('**Sure!** Let\'s go.'), "Sure! Let's go.");
  assert.equal(cleanFree(''), '');
});
