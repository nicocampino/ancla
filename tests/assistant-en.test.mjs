// El asistente entiende órdenes en español y, en modo inglés, responde en inglés.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { interpret, spoken, atTime, describeWhen, dayTitleEn } from '../js/lib/assistant.js';

const NOW = new Date(2026, 10, 29, 16, 0); // domingo 29-11-2026, 16:00
const TODAY = '2026-11-29';
const it = (id, title, extra) => ({ id, title, kind: 'task', date: null, time: null, repeat: 'none', alerts: [], steps: [], doneDates: {}, doneAt: null, travel: 0, prep: 0, ...extra });
const state = {
  settings: { defaultAlerts: [60, 10] },
  items: [
    it('den', 'Dentista', { kind: 'event', date: '2026-11-30', time: '10:00', alerts: [60] }),
    it('gym', 'Gimnasio', { date: '2026-11-29', time: '19:00' }),
    it('pas', 'Tomar pastilla', { kind: 'med', date: '2026-11-29', time: '08:00', repeat: 'daily' }),
    it('pan', 'Comprar pan'),
  ],
};
const en = (text) => interpret(text, state, NOW, { lang: 'en' });

test('horas, duraciones y días en inglés', () => {
  assert.equal(atTime('09:00', true), 'at 9 AM');
  assert.equal(atTime('18:30', true), 'at 6:30 PM');
  assert.equal(atTime('00:05', true), 'at 12:05 AM');
  assert.equal(atTime('12:00', true), 'at 12 PM');
  assert.equal(spoken(1, true), '1 minute');
  assert.equal(spoken(20, true), '20 minutes');
  assert.equal(spoken(90, true), 'an hour and a half');
  assert.equal(spoken(150, true), '2 and a half hours');
  assert.equal(spoken(75, true), '1 hour and 15 minutes');
  assert.equal(spoken(2880, true), '2 days');
  assert.equal(describeWhen({ date: '2026-11-30', time: '10:00', repeat: 'none' }, TODAY, true), 'tomorrow at 10 AM');
  assert.equal(describeWhen({ date: '2026-12-02', time: null, repeat: 'none' }, TODAY, true), 'on Wednesday');
  assert.equal(describeWhen({ date: '2026-12-11', time: '17:00', repeat: 'none' }, TODAY, true), 'on Friday, December 11 at 5 PM');
  assert.equal(describeWhen({ date: TODAY, time: '08:00', repeat: 'daily' }, TODAY, true), 'every day at 8 AM');
  assert.equal(describeWhen({ date: null }, TODAY, true), 'with no date');
  assert.equal(dayTitleEn('2026-12-03', TODAY), 'Thursday, December 3');
});

test('apuntar: entiende español y responde en inglés', () => {
  const a = en('recuérdame llamar a mamá mañana a las seis de la tarde');
  assert.equal(a.type, 'create');
  assert.equal(a.item.time, '18:00');
  assert.equal(a.reply, "Noted: Llamar a mamá, tomorrow at 6 PM. I'll remind you 1 hour and 10 minutes before.");
  assert.equal(en('apunta').reply, 'What should I note down?');
});

test('preguntas, cambios y hechos en inglés', () => {
  assert.equal(en('¿qué tengo mañana?').reply, 'Tomorrow you have 2 things: at 8 AM, Tomar pastilla; and at 10 AM, Dentista.');
  assert.match(en('¿qué es lo siguiente?').reply, /^Next up is Gimnasio, in 3 hours, today at 7 PM\.$/);
  assert.equal(en('¿cuándo es el dentista?').reply, 'Dentista: tomorrow at 10 AM.');
  assert.equal(en('mueve el dentista al viernes a las 5').reply, 'Done. Dentista: on Friday at 5 PM.');
  assert.equal(en('avísame 30 minutos antes del gimnasio').reply, "Done. Gimnasio: I'll remind you 30 minutes before.");
  assert.equal(en('ya tomé la pastilla').reply, 'Logged: you took Tomar pastilla at 4 PM.');
  assert.equal(en('ya compré pan').reply, 'Done! I checked off Comprar pan.');
  assert.equal(en('borra comprar pan').reply, 'Should I delete “Comprar pan” (with no date)?');
  assert.equal(en('¿qué hora es?').reply, "It's 4 PM.");
  assert.equal(en('¿qué día es hoy?').reply, 'Today is Sunday, November 29.');
  assert.equal(en('mueve el unicornio al lunes').reply, 'I couldn\'t find anything like “el unicornio”. Tell me the name the way you wrote it down.');
  assert.equal(en('estoy bloqueado').reply, "Let's start with something really small.");
});

test('sin idioma indicado sigue respondiendo en español', () => {
  assert.equal(interpret('¿cuándo es el dentista?', state, NOW).reply, 'Dentista: mañana a las 10:00.');
});
