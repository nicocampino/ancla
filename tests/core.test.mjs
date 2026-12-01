import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCapture } from '../js/lib/parser.js';
import { occursOn, alertsFor, dueAlerts, carriedOver, timeFactor } from '../js/lib/schedule.js';
import { buildIcs } from '../js/lib/ics.js';
import { fromKey } from '../js/lib/dates.js';

const NOW = new Date(2026, 10, 29, 16, 0); // domingo 29-11-2026, 16:00
const parse = (s) => parseCapture(s, NOW);
const item = (extra) => ({ id: 'a', title: 'Dentista', date: '2026-11-30', time: '10:00', repeat: 'none', alerts: [60], ...extra });
const state = (extra) => ({ items: [], routines: [], acks: {}, snoozes: {}, ...extra });

test('fecha y hora en español', () => {
  assert.deepEqual(parse('llamar al dentista mañana a las 10:30'), { title: 'Llamar al dentista', date: '2026-11-30', time: '10:30', repeat: 'none' });
  assert.deepEqual(parse('Reunión el viernes a las 5'), { title: 'Reunión', date: '2026-12-04', time: '17:00', repeat: 'none' });
  assert.equal(parse('correr mañana a las 6 de la mañana').time, '06:00');
  assert.equal(parse('cena a las 9 de la noche').time, '21:00');
  assert.equal(parse('comprar pan por la mañana').time, '09:00');
  assert.equal(parse('comprar pan por la mañana').title, 'Comprar pan');
  assert.equal(parse('pagar alquiler el 5 de enero').date, '2027-01-05');
  assert.equal(parse('entregar informe 15/12').date, '2026-12-15');
  assert.equal(parse('ver a Ana pasado mañana').date, '2026-12-01');
  assert.equal(parse('yoga lunes').date, '2026-11-30');
});

test('tiempos relativos y repeticiones', () => {
  assert.deepEqual(parse('sacar la ropa en 20 minutos'), { title: 'Sacar la ropa', date: '2026-11-29', time: '16:20', repeat: 'none' });
  assert.equal(parse('revisar en dos semanas').date, '2026-12-13');
  assert.deepEqual(parse('tomar pastilla todos los días a las 8:00'), { title: 'Tomar pastilla', date: '2026-11-30', time: '08:00', repeat: 'daily' });
  assert.deepEqual(parse('sacar basura cada martes'), { title: 'Sacar basura', date: '2026-12-01', time: null, repeat: 'weekly' });
});

test('no inventa fechas', () => {
  assert.deepEqual(parse('comprar 2 litros de leche'), { title: 'Comprar 2 litros de leche', date: null, time: null, repeat: 'none' });
  assert.equal(parse('leer el capítulo 31/2').date, null);
  assert.equal(parse('llamar a las 99').time, null);
});

test('repeticiones, incluido fin de mes', () => {
  const monthly = item({ date: '2027-01-31', repeat: 'monthly' });
  assert.ok(occursOn(monthly, '2027-02-28'));
  assert.ok(!occursOn(monthly, '2027-03-28'));
  assert.ok(occursOn(monthly, '2027-03-31'));
  assert.ok(!occursOn(item({ repeat: 'weekdays' }), '2026-12-05'));
  assert.ok(!occursOn(item({ repeat: 'daily' }), '2026-11-29'));
});

test('avisos de preparación y salida', () => {
  const alerts = alertsFor(item({ travel: 30, prep: 15, alerts: [60, 30] }), '2026-11-30');
  const byBefore = Object.fromEntries(alerts.map((a) => [a.before, a.message]));
  assert.equal(byBefore[45], 'Empieza a prepararte para salir');
  assert.equal(byBefore[30], 'Sal ahora');
  assert.equal(byBefore[0], 'Es la hora');
  assert.equal(alerts.length, 4);
});

test('un aviso por elemento, se confirma y se pospone', () => {
  const s = state({ items: [item()] });
  const at = fromKey('2026-11-30', '10:05').getTime();
  const [due] = dueAlerts(s, at);
  assert.equal(due.before, 0);
  assert.equal(due.covers.length, 2);
  due.covers.forEach((id) => { s.acks[id] = at; });
  assert.equal(dueAlerts(s, at).length, 0);
  delete s.acks[due.id];
  s.snoozes[due.id] = at + 300000;
  assert.equal(dueAlerts(s, at).length, 0);
  assert.equal(dueAlerts(s, at + 300000).length, 1);
});

test('aviso con días de antelación', () => {
  const s = state({ items: [item({ date: '2026-12-03', alerts: [2880] })] });
  assert.equal(dueAlerts(s, fromKey('2026-12-01', '10:01').getTime()).length, 1);
});

test('sin avisos si está hecho o se programó después', () => {
  const at = fromKey('2026-11-30', '10:05').getTime();
  assert.equal(dueAlerts(state({ items: [item({ doneAt: 1 })] }), at).length, 0);
  assert.equal(dueAlerts(state({ items: [item({ scheduledAt: at })] }), at).length, 0);
});

test('rutinas avisan salvo si ya están completas', () => {
  const routine = { id: 'r', name: 'Mañana', time: '08:00', days: [1], steps: [{ id: 's', text: 'Agua' }], log: {} };
  const at = fromKey('2026-11-30', '08:01').getTime();
  assert.equal(dueAlerts(state({ routines: [routine] }), at).length, 1);
  routine.log['2026-11-30'] = ['s'];
  assert.equal(dueAlerts(state({ routines: [routine] }), at).length, 0);
});

test('pendientes arrastrados', () => {
  const items = [item({ date: '2026-11-27' }), item({ id: 'b', date: '2026-11-27', repeat: 'daily' }), item({ id: 'c', date: '2026-11-27', doneAt: 1 })];
  assert.deepEqual(carriedOver(items, '2026-11-29').map((i) => i.id), ['a']);
});

test('factor de tiempo necesita 3 datos', () => {
  assert.equal(timeFactor([{ estimate: 10, actual: 20 }]), null);
  assert.equal(timeFactor([{ estimate: 10, actual: 20 }, { estimate: 10, actual: 15 }, { estimate: 10, actual: 40 }]), 2);
});

test('calendario .ics válido con alarmas', () => {
  const ics = buildIcs({
    items: [item({ title: 'Dentista, revisión; ' + 'ñ'.repeat(80), travel: 20 })],
    routines: [{ id: 'r', name: 'Noche', time: '22:00', days: [1, 3], steps: [] }],
    today: '2026-11-29', stamp: NOW,
  });
  assert.equal(ics.match(/BEGIN:VEVENT/g).length, 2);
  assert.equal(ics.match(/BEGIN:VALARM/g).length, 4);
  assert.match(ics, /TRIGGER:-PT20M/);
  assert.match(ics, /DTSTART:20261130T100000/);
  assert.match(ics, /RRULE:FREQ=WEEKLY;BYDAY=MO,WE/);
  assert.match(ics.replace(/\r\n /g, ''), /Dentista\\, revisión\\;/);
  for (const line of ics.split('\r\n')) assert.ok(Buffer.byteLength(line) <= 75, line);
});

test('«antes del» y «hasta el» marcan la fecha sin ensuciar el título', () => {
  assert.deepEqual(parse('pagar la luz antes del viernes'), { title: 'Pagar la luz', date: '2026-12-04', time: null, repeat: 'none' });
  assert.deepEqual(parse('entregar el informe antes del 10 de diciembre'), { title: 'Entregar el informe', date: '2026-12-10', time: null, repeat: 'none' });
  assert.equal(parse('vacaciones hasta el 15/12').date, '2026-12-15');
});
