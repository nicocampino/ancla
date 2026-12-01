import test from 'node:test';
import assert from 'node:assert/strict';
import { salute, greetingText, cleanName } from '../js/lib/greeting.js';

const at = (hour, minute = 0) => new Date(2026, 11, 1, hour, minute);

test('saludo según la hora', () => {
  assert.equal(salute(at(5)), 'Buenos días');
  assert.equal(salute(at(13, 59)), 'Buenos días');
  assert.equal(salute(at(14)), 'Buenas tardes');
  assert.equal(salute(at(20, 59)), 'Buenas tardes');
  assert.equal(salute(at(21)), 'Buenas noches');
  assert.equal(salute(at(2)), 'Buenas noches');
});

test('saludo con nombre, lo pendiente y lo siguiente cercano', () => {
  const text = greetingText({ date: at(9), name: '  Ana  ', pending: 4, done: 1, carried: 0, next: { title: 'Dentista', time: '09:20', minutes: 20 } });
  assert.equal(text, 'Buenos días, Ana. Hoy te quedan 4 cosas. Lo siguiente: «Dentista» a las 09:20, dentro de 20 minutos.');
});

test('lo siguiente lejano solo dice la hora; singular y pendientes de otros días', () => {
  const text = greetingText({ date: at(15), pending: 1, done: 0, carried: 2, next: { title: 'Llamar a mamá', time: '18:00', minutes: 180 } });
  assert.equal(text, 'Buenas tardes. Hoy te queda una cosa. Lo siguiente: «Llamar a mamá» a las 18:00. De otros días quedan 2 cosas por decidir, sin prisa.');
  assert.match(greetingText({ date: at(15), pending: 2, done: 0, carried: 1, next: null }), /De otros días queda una cosa por decidir/);
});

test('día vacío, día terminado y adelanto de mañana por la noche', () => {
  assert.equal(greetingText({ date: at(10), pending: 0, done: 0, carried: 0, next: null }), 'Buenos días. Hoy no tienes nada apuntado.');
  assert.equal(greetingText({ date: at(22), pending: 0, done: 3, carried: 0, next: null, tomorrow: 2 }), 'Buenas noches. Ya has hecho todo lo de hoy. Mañana tienes 2 cosas.');
  // Por la mañana no se adelanta mañana.
  assert.equal(greetingText({ date: at(10), pending: 0, done: 3, carried: 0, next: null, tomorrow: 2 }), 'Buenos días. Ya has hecho todo lo de hoy.');
});

test('el nombre se limpia y se recorta', () => {
  assert.equal(cleanName(' Nico   Pérez '), 'Nico Pérez');
  assert.equal(cleanName('x'.repeat(50)).length, 30);
  assert.equal(cleanName(undefined), '');
});
