// Pantalla «Google»: conectar, elegir qué se comparte y ver el estado.
import { saveItem, newItem } from '../store.js';
import { h, button, toast, empty } from '../dom.js';
import { formatDay, toKey, toTime } from '../lib/dates.js';
import { mailLink } from '../lib/gsync.js';
import { editItem } from './editor.js';
import {
  FEATURES, google, configured, linked, tokenValid, granted, active, setFeature, connect, reconnect, disconnect,
  syncAll, restoreFromDrive, dismissRemote, mailList, fetchMail,
} from '../google.js';

const back = () => h('p', null, h('a', { href: '#/mas' }, '← Más'));
const when = (ms) => (ms ? `${formatDay(toKey(new Date(ms)), toKey(new Date())).toLowerCase()} a las ${toTime(new Date(ms))}` : 'nunca');

// Evento de tu Google Calendar (solo lectura).
export function eventRow(e) {
  return h('li', { class: 'item gcal' },
    h('span', { class: 'gcal-time' }, e.time || 'todo el día'),
    h('div', { class: 'item-body' },
      h('strong', null, e.title),
      e.location && h('small', null, `📍 ${e.location}`)),
    e.link && h('a', { class: 'chip-link', href: e.link, target: '_blank', rel: 'noopener', 'aria-label': `Abrir ${e.title} en Google Calendar` }, 'Abrir'));
}

export function remoteBanner() {
  const g = google();
  if (!g.remoteNewer) return null;
  return h('section', { class: 'block warn' },
    h('p', null, h('strong', null, g.remoteNewer.empty ? 'Tienes datos de KYRO guardados en Drive.' : 'Hay datos más recientes de KYRO en Drive, guardados desde otro dispositivo.')),
    h('p', null, `Guardados ${when(g.remoteNewer.savedAt)}. Si los cargas, sustituyen lo que hay en este dispositivo.`),
    h('div', { class: 'row' },
      button('Cargar desde Drive', async () => {
        if (!g.remoteNewer.empty && !confirm('Esto sustituye los datos de este dispositivo por los de Drive. ¿Continuar?')) return;
        try { if (await restoreFromDrive()) toast('Datos cargados desde Drive.'); } catch { toast('No pude cargar los datos. Inténtalo de nuevo.'); }
      }, 'primary'),
      button('Mantener los de aquí', () => { dismissRemote(); toast('Se mantienen los datos de este dispositivo.'); })));
}

export function reconnectBanner() {
  const g = google();
  if (!linked() || tokenValid() || !g.needsReconnect) return null;
  return h('section', { class: 'block warn' },
    h('p', null, h('strong', null, 'Google necesita que vuelvas a entrar.')),
    h('p', null, 'Mientras tanto, los cambios se guardan aquí y se enviarán después.'),
    button('Reconectar con Google', reconnect, 'primary'));
}

export function mailCard() {
  if (!active('gmail')) return null;
  const count = google().mailCount || 0;
  if (!count) return null;
  return h('section', { class: 'block' }, h('a', { class: 'card-link block-link', href: '#/correo' },
    h('strong', null, `${count === 1 ? '1 correo importante' : `${count} correos importantes`} sin leer`),
    h('small', null, 'Toca para verlos y convertir en tarea lo que necesite acción.')));
}

export function renderMail(rerender) {
  if (!active('gmail')) return [back(), h('h1', null, 'Correo'), empty('Conecta Gmail en Más → Google para ver aquí tus correos importantes.')];
  const list = mailList();
  const toTask = (m) => {
    const item = newItem({ title: `Responder: ${m.subject}`.slice(0, 200), notes: `De: ${m.from}\n${mailLink(m)}` });
    saveItem(item);
    editItem(item);
  };
  return [
    h('p', null, h('a', { href: '#/hoy' }, '← Hoy')),
    h('h1', null, '📧 Correos importantes'),
    h('p', { class: 'hint' }, 'Sin leer, destacados o marcados como importantes en los últimos 14 días. KYRO solo los lee: no envía ni borra nada.'),
    button('↻ Actualizar', async () => { try { await fetchMail(); rerender(); } catch { toast('No pude leer el correo. Comprueba la conexión.'); } }, 'chip'),
    list.length ? h('ul', { class: 'items' }, list.map((m) => h('li', { class: 'item' },
      h('div', { class: 'item-body' },
        h('strong', null, m.subject),
        h('small', null, m.from),
        m.snippet && h('p', { class: 'snippet' }, m.snippet),
        h('div', { class: 'row' },
          button('➕ Convertir en tarea', () => toTask(m), 'chip primary'),
          h('a', { class: 'chip-link', href: mailLink(m), target: '_blank', rel: 'noopener' }, 'Abrir en Gmail'))))))
      : empty(google().mailAt ? 'Nada importante sin leer. 🙌' : 'Toca «Actualizar» para revisar tu correo.'),
  ];
}

export function renderGoogle(rerender) {
  const g = google();
  if (!configured()) {
    return [back(), h('h1', null, 'Google'), h('p', { class: 'warn' }, 'La conexión con Google aún no está configurada en esta versión de KYRO.')];
  }
  const featureList = h('div', null, FEATURES.map(([id, title, text]) => h('label', { class: 'item feature' },
    h('input', { type: 'checkbox', class: 'check', checked: g.features[id], onchange: (e) => { setFeature(id, e.target.checked); rerender(); } }),
    h('div', { class: 'item-body' },
      h('strong', null, title),
      h('small', null, text),
      linked() && g.features[id] && !granted(id) && h('small', { class: 'bad' }, 'Falta el permiso: pulsa «Conectar» de nuevo y márcalo en la pantalla de Google.')))));

  if (!linked()) {
    return [back(), h('h1', null, 'Google'),
      h('p', null, 'Conecta tu cuenta para que KYRO use Calendar, Drive y Gmail. Elige qué quieres activar:'),
      featureList,
      h('section', { class: 'block card' },
        h('h2', null, 'Qué vas a ver'),
        h('ol', null,
          h('li', null, 'Google te pedirá elegir tu cuenta.'),
          g.features.gmail && h('li', null, 'Verás «Google no ha verificado esta app». Es normal en una app personal: pulsa «Configuración avanzada» y luego «Ir a Ancla», el nombre con el que sigue registrada en Google.'),
          h('li', null, 'Marca las casillas de los permisos que quieras dar y pulsa «Continuar».'))),
      h('p', { class: 'hint' }, 'KYRO no tiene servidor: el acceso se queda en este dispositivo y puedes quitarlo cuando quieras desde aquí o desde tu cuenta de Google.'),
      button('🔗 Conectar con Google', () => connect(), 'primary large wide')];
  }

  const status = (id, text) => h('li', { class: 'item diag' }, h('span', null, text),
    h('strong', { class: active(id) ? 'ok' : '' }, active(id) ? 'activo' : g.features[id] ? 'sin permiso' : 'apagado'));
  return [back(), h('h1', null, 'Google'),
    remoteBanner(),
    reconnectBanner(),
    h('p', null, 'Conectado como ', h('strong', null, g.email || 'tu cuenta'), '.'),
    h('ul', { class: 'items diag-list' },
      status('calendarWrite', 'Tareas a Calendar'),
      status('calendarRead', 'Mis citas de Calendar'),
      status('drive', 'Copia en Drive'),
      status('gmail', 'Gmail')),
    h('ul', { class: 'items diag-list' },
      h('li', { class: 'item diag' }, h('span', null, 'Última sincronización'), h('strong', null, g.working ? 'en curso…' : when(g.syncedAt))),
      active('drive') && h('li', { class: 'item diag' }, h('span', null, 'Última copia en Drive'), h('strong', null, when(g.lastBackup))),
      h('li', { class: 'item diag' }, h('span', null, 'Acceso'), h('strong', { class: tokenValid() ? 'ok' : 'bad' }, tokenValid() ? 'vigente' : 'se renovará al abrir'))),
    g.lastError && h('p', { class: 'warn' }, `Último problema: ${g.lastError}`),
    h('div', { class: 'row' },
      tokenValid() ? button('↻ Sincronizar ahora', async () => { await syncAll(); toast('Sincronizado.'); rerender(); }, 'primary')
        : button('Reconectar', reconnect, 'primary'),
      active('drive') && button('Cargar copia de Drive', async () => {
        if (!confirm('Esto sustituye los datos de este dispositivo por la copia de Drive. ¿Continuar?')) return;
        try { toast((await restoreFromDrive()) ? 'Copia cargada.' : 'No hay ninguna copia en Drive todavía.'); } catch { toast('No pude cargar la copia.'); }
      })),
    h('section', { class: 'block' }, h('h2', null, 'Qué compartir'), featureList,
      h('p', { class: 'hint' }, 'Si activas algo nuevo, pulsa «Conectar» para dar ese permiso.'),
      button('Conectar de nuevo (dar permisos)', () => connect())),
    h('section', { class: 'block card' },
      h('h2', null, 'Bueno saber'),
      h('ul', null,
        h('li', null, 'Los avisos del calendario «KYRO» suenan en tu iPhone aunque la app esté cerrada. Revisa que en la app Calendario esté visible el calendario «KYRO» (antes se llamaba «Ancla»).'),
        h('li', null, 'Si una tarea se repite o cambia en KYRO, el evento se actualiza solo. Si la marcas como hecha o la borras, desaparece del calendario.'),
        h('li', null, 'Cada hora, más o menos, Google pide renovar el acceso: la app lo hace sola al abrirse (verás un parpadeo).'))),
    button('Desconectar Google', async () => {
      if (!confirm('¿Desconectar Google? KYRO dejará de sincronizar. Tus datos y el calendario «KYRO» se quedan donde están.')) return;
      await disconnect();
      toast('Google desconectado.');
      rerender();
    }, 'danger')];
}
