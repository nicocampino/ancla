import { test } from 'node:test';
import assert from 'node:assert/strict';
import { interpret, prepare, toMinutes, spoken } from '../js/lib/assistant.js';

const NOW = new Date(2026, 10, 29, 16, 0); // domingo 29-11-2026, 16:00
const it = (id, title, extra) => ({ id, title, kind: 'task', date: null, time: null, repeat: 'none', alerts: [], steps: [], doneDates: {}, doneAt: null, travel: 0, prep: 0, ...extra });
const state = {
  settings: { defaultAlerts: [60, 10] },
  items: [
    it('den', 'Dentista', { kind: 'event', date: '2026-11-30', time: '10:00', alerts: [60] }),
    it('reu', 'Reunión con Ana', { kind: 'event', date: '2026-12-04', time: '09:00' }),
    it('pas', 'Tomar pastilla', { kind: 'med', date: '2026-11-29', time: '08:00', repeat: 'daily' }),
    it('pan', 'Comprar pan'),
    it('inf', 'Entregar informe', { date: '2026-12-01' }),
    it('gym', 'Gimnasio', { date: '2026-11-29', time: '19:00' }),
    it('r1', 'Llamar a Pedro'),
    it('r2', 'Llamar a Pedro', { date: '2026-12-02' }),
  ],
};
const run = (text, ctx = {}) => interpret(text, state, NOW, ctx);

test('prepara números dichos con palabras', () => {
  assert.equal(prepare('a las seis y media').norm, 'a las 6 y media');
  assert.equal(prepare('¿Oye, cuarenta y cinco minutos?').norm, '45 minutos');
  assert.equal(toMinutes('1 hora y media'), 90);
  assert.equal(toMinutes('media hora'), 30);
  assert.equal(toMinutes('2 dias'), 2880);
  assert.equal(spoken(90), '1 hora y media');
  assert.equal(spoken(1440), '1 día');
});

test('crea con fecha, hora, avisos y trayecto', () => {
  const a = run('Recuérdame que llame a mamá mañana a las seis de la tarde y avísame 10 minutos antes');
  assert.equal(a.type, 'create');
  assert.deepEqual(a.item, { title: 'Llame a mamá', kind: 'task', date: '2026-11-30', time: '18:00', repeat: 'none', alerts: [10] });
  const b = run('apunta cita con el médico el lunes 7 de diciembre a las 9:30, avísame un día antes y una hora antes');
  assert.deepEqual(b.item, { title: 'Cita con el médico', kind: 'event', date: '2026-12-07', time: '09:30', repeat: 'none', alerts: [1440, 60] });
  const c = run('tengo entrevista el jueves a las 10 con 20 minutos de trayecto');
  assert.equal(c.item.kind, 'event');
  assert.equal(c.item.travel, 20);
  assert.equal(c.item.date, '2026-12-03');
  assert.equal(run('tomar vitaminas todos los días a las 9').item.repeat, 'daily');
  assert.equal(run('comprar leche').item.date, null);
});

test('no promete avisos que ya pasaron', () => {
  const a = run('recuérdame sacar la ropa en 20 minutos');
  assert.equal(a.item.time, '16:20');
  assert.match(a.reply, /10 minutos antes/);
  assert.doesNotMatch(a.reply, /hora/);
});

test('mueve y pospone', () => {
  assert.deepEqual(run('Mueve el dentista al viernes a las 5').changes, { date: '2026-12-04', time: '17:00' });
  assert.deepEqual(run('cambia la hora del dentista a las 11:30').changes, { time: '11:30' });
  assert.deepEqual(run('pasa el informe a mañana').changes, { date: '2026-11-30' });
  assert.deepEqual(run('Pospón la reunión media hora').changes, { date: '2026-12-04', time: '09:30' });
  assert.deepEqual(run('adelanta el gimnasio una hora').changes, { date: '2026-11-29', time: '18:00' });
  assert.deepEqual(run('mueve el dentista 15 minutos más tarde').changes, { date: '2026-11-30', time: '10:15' });
  assert.deepEqual(run('pospón el informe dos días').changes, { date: '2026-12-03' });
  assert.deepEqual(run('cambia la reunión del viernes al lunes').changes, { date: '2026-11-30' });
  assert.deepEqual(run('haz que el gimnasio se repita cada semana').changes, { repeat: 'weekly' });
  assert.deepEqual(run('cambia el gimnasio para que no se repita').changes, { repeat: 'none' });
});

test('entiende «lo» como lo último que se tocó', () => {
  assert.deepEqual(run('muévelo a las 8', { lastId: 'gym' }), { type: 'update', id: 'gym', changes: { time: '08:00' }, reply: 'Listo. Gimnasio: hoy a las 8:00. Ojo: esa hora ya pasó.' });
  assert.equal(run('bórralo', { lastId: 'gym' }).id, 'gym');
  assert.equal(run('ya lo hice', { lastId: 'gym' }).type, 'done');
});

test('ajusta avisos, trayecto y preparación', () => {
  assert.deepEqual(run('Avísame un día antes del dentista').changes, { alerts: [1440, 60] });
  assert.deepEqual(run('cambia la alarma del dentista a 10 minutos antes').changes, { alerts: [10] });
  assert.deepEqual(run('quita las alarmas del dentista').changes, { alerts: [] });
  const t = run('tardo 25 minutos en llegar al dentista y 15 minutos para prepararme');
  assert.deepEqual(t.changes, { travel: 25, prep: 15 });
  assert.match(t.reply, /a las 9:20 para prepararte y a las 9:35 para salir/);
});

test('marca hecho y protege frases vagas', () => {
  assert.deepEqual(run('Ya tomé la pastilla'), { type: 'done', id: 'pas', date: '2026-11-29', reply: 'Registrada la toma de Tomar pastilla a las 16:00.' });
  assert.equal(run('marca comprar pan como hecho').id, 'pan');
  assert.equal(run('ya está').type, 'unknown');
});

test('borrar pide confirmación y ante dudas pregunta', () => {
  assert.equal(run('cancela la cita del dentista').type, 'delete');
  const a = run('borra llamar a Pedro');
  assert.equal(a.type, 'choose');
  assert.deepEqual(a.candidates.sort(), ['r1', 'r2']);
  assert.equal(run('borra llamar a Pedro', { forceId: 'r2' }).id, 'r2');
  assert.equal(run('borra la factura del gas').type, 'unknown');
});

test('responde preguntas', () => {
  assert.equal(run('¿Qué tengo mañana?').reply, 'Mañana tienes 2 cosas: a las 8:00, Tomar pastilla; y a las 10:00, Dentista.');
  assert.equal(run('¿Cuándo es el dentista?').reply, 'Dentista: mañana a las 10:00.');
  assert.equal(run('qué es lo siguiente').reply, 'Lo siguiente es Gimnasio, en 3 horas, hoy a las 19:00.');
  assert.equal(run('qué hora es').reply, 'Son las 16:00.');
  assert.equal(run('qué tiempo hace mañana').type, 'unknown');
});

test('enfoque, deshacer y ayuda', () => {
  assert.deepEqual(run('pon un temporizador de 10 minutos para el informe'), { type: 'focus', reply: 'Empiezo 10 minutos de enfoque para Entregar informe.', minutes: 10, title: 'Entregar informe', itemId: 'inf' });
  assert.equal(run('Deshacer').type, 'undo');
  assert.equal(run('qué puedes hacer').type, 'help');
  assert.equal(run('avísame a la una').type, 'unknown');
});

test('incluye citas de Google y entiende correo y sincronizar', () => {
  const events = [{ title: 'Cena con Laura', date: '2026-11-30', time: '21:00' }, { title: 'Café', date: '2026-11-29', time: '17:00' }];
  assert.equal(run('¿Qué tengo mañana?', { events }).reply, 'Mañana tienes 3 cosas: a las 8:00, Tomar pastilla; a las 10:00, Dentista; y a las 21:00, Cena con Laura.');
  assert.equal(run('qué es lo siguiente', { events }).reply, 'Lo siguiente es Café, en 1 hora, hoy a las 17:00.');
  assert.equal(run('¿tengo correos importantes?').type, 'mail');
  assert.equal(run('lee mis emails').type, 'mail');
  assert.equal(run('sincroniza').type, 'sync');
});
