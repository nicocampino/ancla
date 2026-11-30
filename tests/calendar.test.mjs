import { test } from 'node:test';
import assert from 'node:assert/strict';
import { weekOf, monthGrid, addMonths, monthTitle, dayTitle, weekTitle, summarize, daySlots } from '../js/lib/calendar.js';

test('la semana va de lunes a domingo', () => {
  assert.deepEqual(weekOf('2026-11-29'), ['2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27', '2026-11-28', '2026-11-29']);
  assert.equal(weekOf('2026-11-30')[0], '2026-11-30');
  assert.equal(weekOf('2026-12-31')[6], '2027-01-03');
});

test('la rejilla del mes cubre semanas completas', () => {
  const nov = monthGrid('2026-11-15'); // el 1 es domingo
  assert.equal(nov.length, 6);
  assert.equal(nov[0][0], '2026-10-26');
  assert.equal(nov[5][6], '2026-12-06');
  const feb = monthGrid('2027-02-10'); // empieza en lunes y tiene 28 días
  assert.equal(feb.length, 4);
  assert.deepEqual([feb[0][0], feb[3][6]], ['2027-02-01', '2027-02-28']);
});

test('cambiar de mes no se sale del mes', () => {
  assert.equal(addMonths('2026-01-31', 1), '2026-02-28');
  assert.equal(addMonths('2026-12-15', 1), '2027-01-15');
  assert.equal(addMonths('2026-03-31', -1), '2026-02-28');
});

test('títulos en español', () => {
  assert.equal(monthTitle('2026-11-30'), 'Noviembre de 2026');
  assert.equal(dayTitle('2026-11-30'), 'Lunes, 30 de noviembre');
  assert.equal(weekTitle(weekOf('2026-11-04')), '2 – 8 de noviembre');
  assert.equal(weekTitle(weekOf('2026-11-30')), '30 nov – 6 dic');
});

test('resumen de un periodo', () => {
  const s = summarize([
    { date: '2026-11-30', items: 2, done: 1, events: 1 },
    { date: '2026-12-01', items: 0, done: 0, events: 0 },
    { date: '2026-12-02', items: 3, done: 3, events: 0 },
  ]);
  assert.deepEqual(s, { total: 6, items: 5, done: 4, events: 1, empty: 1, busiest: { date: '2026-11-30', total: 3 } });
  assert.equal(summarize([]).busiest, null);
});

test('el día se reparte por horas y junta las horas vacías', () => {
  const { untimed, slots } = daySlots([
    { time: '09:30', id: 'b' }, { time: null, id: 'x' }, { time: '09:00', id: 'a' }, { time: '13:15', id: 'c' },
  ], { from: 8, to: 14 });
  assert.deepEqual(untimed.map((e) => e.id), ['x']);
  assert.deepEqual(slots.map((s) => ('from' in s ? `${s.from}-${s.to}` : `${s.hour}:${s.entries.map((e) => e.id).join('')}`)),
    ['8-9', '9:ab', '10-13', '13:c', '14-15']);
});

test('la hora actual y lo que se sale del horario no se pierden', () => {
  const { slots } = daySlots([{ time: '23:00', id: 'tarde' }], { from: 8, to: 10, mark: 6 });
  const shown = slots.map((s) => ('from' in s ? `${s.from}-${s.to}` : `${s.hour}`));
  assert.deepEqual(shown, ['6', '7-23', '23']);
});
