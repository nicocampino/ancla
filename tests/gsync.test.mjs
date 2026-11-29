import { test } from 'node:test';
import assert from 'node:assert/strict';
import { eventId, wantsEvent, eventResource, reminderMinutes, simplifyEvents, simplifyMail, eventsOn, hashOf } from '../js/lib/gsync.js';

const item = (extra) => ({ id: '3f2a-9c', title: 'Dentista', kind: 'event', date: '2026-11-30', time: '10:00', repeat: 'none', alerts: [60], travel: 20, prep: 10, estimate: 45, steps: [], notes: '', doneAt: null, doneDates: {}, ...extra });

test('id de evento válido para Calendar', () => {
  const id = eventId('3f2a-9c');
  assert.match(id, /^[0-9a-v]{5,1024}$/);
  assert.equal(id, eventId('3f2a-9c'));
  assert.notEqual(id, eventId('3f2a-9d'));
});

test('qué va al calendario', () => {
  assert.ok(wantsEvent(item()));
  assert.ok(!wantsEvent(item({ doneAt: 1 })));
  assert.ok(wantsEvent(item({ doneAt: 1, repeat: 'daily' })));
  assert.ok(!wantsEvent(item({ date: null })));
});

test('avisos: a la hora, salir, prepararse y previos (máx. 5)', () => {
  assert.deepEqual(reminderMinutes(item()), [0, 20, 30, 60]);
  assert.deepEqual(reminderMinutes(item({ alerts: [1440, 2880, 180, 5], travel: 0, prep: 0 })), [0, 5, 180, 1440, 2880]);
  assert.deepEqual(reminderMinutes(item({ time: null })), []);
});

test('evento con hora, duración y repetición', () => {
  const res = eventResource(item({ repeat: 'weekly', steps: [{ text: 'Llevar informe' }] }), 'Europe/Madrid');
  assert.deepEqual(res.start, { dateTime: '2026-11-30T10:00:00', timeZone: 'Europe/Madrid' });
  assert.deepEqual(res.end, { dateTime: '2026-11-30T10:45:00', timeZone: 'Europe/Madrid' });
  assert.deepEqual(res.recurrence, ['RRULE:FREQ=WEEKLY;BYDAY=MO']);
  assert.match(res.description, /• Llevar informe/);
  assert.equal(res.reminders.useDefault, false);
  const allDay = eventResource(item({ time: null, kind: 'med' }), 'UTC');
  assert.deepEqual(allDay.start, { date: '2026-11-30' });
  assert.deepEqual(allDay.end, { date: '2026-12-01' });
  assert.equal(allDay.summary, '💊 Dentista');
  // De lunes a viernes empezando en domingo: el primer evento es el lunes.
  assert.equal(eventResource(item({ date: '2026-11-29', repeat: 'weekdays' }), 'UTC').start.dateTime, '2026-11-30T10:00:00');
});

test('eventos de Google a formato simple', () => {
  const events = simplifyEvents([
    { id: 'a', summary: 'Cena', start: { dateTime: '2026-11-30T21:00:00+01:00' }, htmlLink: 'https://calendar.google.com/x' },
    { id: 'b', start: { date: '2026-11-30' }, htmlLink: 'javascript:alert(1)' },
    { id: 'c', status: 'cancelled', start: { date: '2026-11-30' } },
  ]);
  assert.equal(events.length, 2);
  assert.equal(events[1].title, '(Sin título)');
  assert.equal(events[1].link, null);
  assert.deepEqual(eventsOn(events, '2026-11-30').map((e) => e.id), ['b', 'a']);
});

test('correo a formato simple', () => {
  const mail = simplifyMail({ id: 'm', threadId: 't', snippet: 'Hola', payload: { headers: [{ name: 'From', value: '"Ana Pérez" <ana@example.com>' }, { name: 'Subject', value: 'Factura' }] } });
  assert.deepEqual(mail, { id: 'm', threadId: 't', from: 'Ana Pérez', subject: 'Factura', snippet: 'Hola', date: null });
  assert.notEqual(hashOf('a'), hashOf('b'));
});
