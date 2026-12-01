import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findWake, controlCommand, interrupts, guessLanguage } from '../js/lib/wake.js';

test('detecta «Oye KYRO» con las formas en que lo escribe el dictado', () => {
  assert.deepEqual(findWake('Oye KYRO, apunta comprar pan'), { found: true, rest: 'apunta comprar pan' });
  assert.deepEqual(findWake('oye kiro qué tengo mañana'), { found: true, rest: 'qué tengo mañana' });
  assert.deepEqual(findWake('Hey Kairo'), { found: true, rest: '' });
  assert.deepEqual(findWake('Oye, Ciro, mueve el dentista al viernes'), { found: true, rest: 'mueve el dentista al viernes' });
  assert.deepEqual(findWake('Kyro recuérdame la pastilla'), { found: true, rest: 'recuérdame la pastilla' });
  assert.deepEqual(findWake('bueno pues oye Kyro ¿qué hora es?'), { found: true, rest: 'qué hora es?' });
});

test('no se despierta con nombres parecidos sin «oye» ni con conversación normal', () => {
  assert.equal(findWake('Ciro viene a cenar el sábado').found, false);
  assert.equal(findWake('el vuelo sale de El Cairo').found, false);
  assert.equal(findWake('quiero comprar un kiosko').found, false);
  assert.equal(findWake('').found, false);
});

test('órdenes de control', () => {
  assert.deepEqual(controlCommand('Para'), { type: 'stop' });
  assert.deepEqual(controlCommand('¡cállate!'), { type: 'stop' });
  assert.deepEqual(controlCommand('duérmete'), { type: 'sleep' });
  assert.deepEqual(controlCommand('deja de escuchar'), { type: 'sleep' });
  assert.deepEqual(controlCommand('respóndeme en español'), { type: 'lang', lang: 'es' });
  assert.deepEqual(controlCommand('háblame siempre en inglés'), { type: 'lang', lang: 'en' });
  assert.deepEqual(controlCommand('answer in English'), { type: 'lang', lang: 'en' });
  assert.deepEqual(controlCommand('deja de traducir'), { type: 'translate', on: false });
  assert.deepEqual(controlCommand('tradúceme todo'), { type: 'translate', on: true });
  assert.equal(controlCommand('para el viernes apunta el informe'), null);
  assert.equal(controlCommand('recuérdame pagar la luz'), null);
});

test('mientras habla, solo cortan «para» o la palabra de activación', () => {
  assert.equal(interrupts('para'), true);
  assert.equal(interrupts('espera, espera'), true);
  assert.equal(interrupts('oye kyro'), true);
  assert.equal(interrupts('tomorrow at ten'), false);
  assert.equal(interrupts('du ar mi'), false);
});

test('pista de idioma', () => {
  assert.equal(guessLanguage('mañana tengo dentista'), 'es');
  assert.equal(guessLanguage('que no se me olvide pagar la luz'), 'es');
  assert.equal(guessLanguage('what do I have tomorrow'), 'en');
  assert.equal(guessLanguage('Luis'), null);
});
