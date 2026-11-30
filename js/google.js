// Conexión con Google (Calendar, Drive y Gmail) sin servidor: OAuth en el navegador.
// El token vive solo en este dispositivo y caduca en una hora; se renueva al abrir la app.
import { state, subscribe, replaceAll, uid, today } from './store.js';
import { GOOGLE_CLIENT_ID } from './config.js';
import { fromKey, toKey } from './lib/dates.js';
import { eventResource, wantsEvent, eventId, simplifyEvents, simplifyMail, hashOf } from './lib/gsync.js';

export const SCOPES = {
  calendarWrite: 'https://www.googleapis.com/auth/calendar.app.created',
  calendarRead: 'https://www.googleapis.com/auth/calendar.events.readonly',
  drive: 'https://www.googleapis.com/auth/drive.appdata',
  gmail: 'https://www.googleapis.com/auth/gmail.readonly',
};

export const FEATURES = [
  ['calendarWrite', 'Tareas a Google Calendar', 'Tus tareas con fecha se copian a un calendario «KYRO» con sus avisos, que suenan aunque la app esté cerrada.'],
  ['calendarRead', 'Ver mis citas de Calendar', 'Tus eventos aparecen en Hoy y Agenda, y el asistente los tiene en cuenta.'],
  ['drive', 'Copia y sincronización en Drive', 'Tus datos se guardan solos en una carpeta oculta de Drive que solo ve KYRO.'],
  ['gmail', 'Correos importantes (Gmail)', 'Ver correos destacados o importantes sin leer y convertirlos en tareas. Solo lectura.'],
];

const KEY = 'ancla.google';
const CAL = 'https://www.googleapis.com/calendar/v3';
const DRIVE = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
const GMAIL = 'https://gmail.googleapis.com/gmail/v1/users/me';
const BACKUP_FILE = 'ancla-datos.json';

const defaults = () => ({
  features: { calendarWrite: true, calendarRead: true, drive: true, gmail: true },
  scopes: [], synced: {}, events: [], deviceId: uid(),
});

function load() {
  try { return { ...defaults(), ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch { return defaults(); }
}

let g = load();
const listeners = new Set();
export const onGoogleChange = (fn) => listeners.add(fn);
export const google = () => g;

function save() {
  try { localStorage.setItem(KEY, JSON.stringify(g)); } catch { /* sin espacio */ }
  listeners.forEach((fn) => fn());
}

// Correos: solo en memoria, nunca se guardan en el dispositivo.
let mail = [];
export const mailList = () => mail;

// ---------- Estado ----------

export const configured = () => !!GOOGLE_CLIENT_ID;
export const tokenValid = () => !!g.token && g.expiresAt > Date.now() + 60000;
export const linked = () => !!g.email || tokenValid();
export const granted = (feature) => (g.scopes || []).includes(SCOPES[feature]);
export const active = (feature) => linked() && !!g.features[feature] && granted(feature);
export const busy = () => !!g.working;

export function setFeature(feature, on) {
  g.features = { ...g.features, [feature]: on };
  save();
}

class NeedsAuth extends Error {}

// ---------- Inicio de sesión ----------

const redirectUri = () => new URL('./', location.href).href;

export function connect({ silent = false } = {}) {
  if (!configured()) return;
  const wanted = Object.keys(SCOPES).filter((f) => g.features[f]).map((f) => SCOPES[f]);
  const nonce = uid();
  g.oauth = { state: nonce, returnTo: silent ? (location.hash || '#/hoy') : '#/google', silent, at: Date.now() };
  save();
  const params = new URLSearchParams({
    client_id: GOOGLE_CLIENT_ID,
    redirect_uri: redirectUri(),
    response_type: 'token',
    scope: ['openid', 'email', ...wanted].join(' '),
    include_granted_scopes: 'true',
    state: nonce,
    prompt: silent ? 'none' : 'select_account consent',
  });
  if (g.email) params.set('login_hint', g.email);
  location.assign(`https://accounts.google.com/o/oauth2/v2/auth?${params}`);
}

// Recoge el token al volver de Google. Debe ejecutarse antes de pintar la app.
export function consumeRedirect() {
  const hash = location.hash.slice(1);
  if (!/(^|&)(access_token|error)=/.test(hash)) return null;
  const params = new URLSearchParams(hash);
  const pending = g.oauth;
  g.oauth = null;
  history.replaceState(null, '', `${location.pathname}${location.search}${pending?.returnTo || '#/google'}`);
  if (!pending || params.get('state') !== pending.state) { save(); return { ok: false, error: 'state' }; }
  if (params.get('error')) {
    g.needsReconnect = true;
    g.lastError = params.get('error');
    save();
    return { ok: false, error: params.get('error'), silent: pending.silent };
  }
  g.token = params.get('access_token');
  g.expiresAt = Date.now() + Number(params.get('expires_in') || 3600) * 1000;
  g.scopes = [...new Set([...(params.get('scope') || '').split(' ').filter(Boolean)])];
  g.needsReconnect = false;
  g.lastError = null;
  save();
  return { ok: true, silent: pending.silent };
}

export async function disconnect() {
  const token = g.token;
  const deviceId = g.deviceId;
  g = { ...defaults(), deviceId };
  mail = [];
  save();
  if (token) {
    try { await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(token)}`, { method: 'POST' }); } catch { /* sin conexión */ }
  }
}

// ---------- Peticiones ----------

async function api(url, { method = 'GET', body, headers = {}, raw = false, keepalive = false } = {}) {
  if (!tokenValid()) throw new NeedsAuth();
  const isText = typeof body === 'string';
  const res = await fetch(url, {
    method,
    keepalive,
    headers: { Authorization: `Bearer ${g.token}`, ...(body && !isText ? { 'Content-Type': 'application/json' } : {}), ...headers },
    body: body === undefined ? undefined : isText ? body : JSON.stringify(body),
  });
  if (res.status === 401) { g.token = null; save(); throw new NeedsAuth(); }
  if (!res.ok) {
    const error = new Error(`Google respondió ${res.status}`);
    error.status = res.status;
    throw error;
  }
  if (res.status === 204) return null;
  return raw ? res.text() : res.json();
}

const timeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

async function loadProfile() {
  const me = await api('https://openidconnect.googleapis.com/v1/userinfo');
  g.email = me.email || g.email;
  save();
}

// ---------- Calendar: tareas → calendario «KYRO» ----------

const CALENDAR = { summary: 'KYRO', description: 'Tareas y avisos creados en KYRO' };

async function ensureCalendar() {
  if (g.calendarId) return g.calendarId;
  const cal = await api(`${CAL}/calendars`, { method: 'POST', body: { ...CALENDAR, timeZone: timeZone() } });
  g.calendarId = cal.id;
  g.calendarName = CALENDAR.summary;
  g.synced = {};
  save();
  return cal.id;
}

// La app se llamaba Ancla: el calendario que ya existía se renombra una sola vez.
// Si falla por otra causa que no sea un calendario borrado, se reintenta en la próxima sincronización.
async function renameCalendar(calendarId) {
  if (g.calendarName === CALENDAR.summary) return;
  try {
    await api(`${CAL}/calendars/${encodeURIComponent(calendarId)}`, { method: 'PATCH', body: CALENDAR });
  } catch (error) {
    if (error.status === 404) throw error;
    return;
  }
  g.calendarName = CALENDAR.summary;
  save();
}

async function upsertEvent(calendarId, resource) {
  const base = `${CAL}/calendars/${encodeURIComponent(calendarId)}/events`;
  try {
    return await api(`${base}/${resource.id}`, { method: 'PUT', body: resource });
  } catch (error) {
    if (error.status !== 404) throw error;
    return api(base, { method: 'POST', body: resource });
  }
}

export async function syncCalendar(retry = true) {
  const calendarId = await ensureCalendar();
  const tz = timeZone();
  const desired = new Map(state.items.filter(wantsEvent).map((item) => [item.id, eventResource(item, tz)]));
  try {
    await renameCalendar(calendarId);
    for (const [id, resource] of desired) {
      const hash = hashOf(JSON.stringify(resource));
      if (g.synced[id] === hash) continue;
      await upsertEvent(calendarId, resource);
      g.synced[id] = hash;
      save();
    }
    for (const id of Object.keys(g.synced)) {
      if (desired.has(id)) continue;
      try {
        await api(`${CAL}/calendars/${encodeURIComponent(calendarId)}/events/${eventId(id)}`, { method: 'DELETE' });
      } catch (error) {
        if (![404, 410].includes(error.status)) throw error;
      }
      delete g.synced[id];
      save();
    }
  } catch (error) {
    // Si borraste el calendario «KYRO» en Google, se crea de nuevo.
    if (error.status === 404 && retry) { g.calendarId = null; g.synced = {}; save(); return syncCalendar(false); }
    throw error;
  }
  g.calendarSyncedAt = Date.now();
  save();
  return undefined;
}

// ---------- Calendar: tus citas → KYRO ----------

// El calendario de la Agenda enseña este mes y el siguiente completos, con sus semanas de borde.
export async function fetchEvents() {
  const now = fromKey(today());
  const start = new Date(now.getFullYear(), now.getMonth(), 1);
  start.setDate(start.getDate() - 7);
  const end = new Date(now.getFullYear(), now.getMonth() + 2, 1);
  end.setDate(end.getDate() + 7);
  const params = new URLSearchParams({
    timeMin: start.toISOString(), timeMax: end.toISOString(), singleEvents: 'true', orderBy: 'startTime',
    maxResults: '2500', fields: 'items(id,status,summary,start,location,htmlLink)',
  });
  const data = await api(`${CAL}/calendars/primary/events?${params}`);
  g.events = simplifyEvents(data.items);
  g.eventsRange = [toKey(start), toKey(end)];
  g.eventsAt = Date.now();
  save();
}

export const calendarEvents = () => (active('calendarRead') ? g.events || [] : []);
/** Fechas [desde, hasta) de las que hay citas de Google, o null si no se leen. */
export const eventsRange = () => (active('calendarRead') && g.eventsRange ? g.eventsRange : null);

// ---------- Drive: copia de seguridad y sincronización ----------

const BOUNDARY = 'ancla-boundary-7d1f';
const multipart = (meta, content) => `--${BOUNDARY}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n`
  + `--${BOUNDARY}\r\nContent-Type: application/json\r\n\r\n${content}\r\n--${BOUNDARY}--`;

function backupData() {
  const { focus, ...rest } = state;
  return rest;
}

async function findBackup() {
  const params = new URLSearchParams({ spaces: 'appDataFolder', q: `name='${BACKUP_FILE}'`, fields: 'files(id,modifiedTime,appProperties)', pageSize: '1' });
  const data = await api(`${DRIVE}/files?${params}`);
  const file = data.files?.[0] || null;
  if (file) { g.driveFileId = file.id; save(); }
  return file;
}

export async function backupNow({ force = false, keepalive = false } = {}) {
  if (g.remoteNewer && !force) return; // no pisar datos más nuevos de otro dispositivo
  const payload = JSON.stringify(backupData());
  const hash = hashOf(payload);
  if (hash === g.backupHash && !force) return;
  if (payload.length > 60000) keepalive = false; // límite del navegador para envíos al cerrar
  const savedAt = Date.now();
  const meta = { name: BACKUP_FILE, mimeType: 'application/json', appProperties: { device: g.deviceId, savedAt: String(savedAt) } };
  const headers = { 'Content-Type': `multipart/related; boundary=${BOUNDARY}` };
  let id = g.driveFileId || (await findBackup())?.id;
  if (id) {
    try {
      await api(`${UPLOAD}/files/${id}?uploadType=multipart&fields=id`, { method: 'PATCH', body: multipart(meta, payload), headers, keepalive });
    } catch (error) {
      if (error.status !== 404) throw error;
      id = null;
    }
  }
  if (!id) {
    const created = await api(`${UPLOAD}/files?uploadType=multipart&fields=id`, { method: 'POST', body: multipart({ ...meta, parents: ['appDataFolder'] }, payload), headers });
    id = created.id;
  }
  g.driveFileId = id;
  g.backupHash = hash;
  g.lastBackup = savedAt;
  g.remoteNewer = null;
  save();
}

// ¿Hay datos más nuevos guardados desde otro dispositivo?
async function checkRemote() {
  const file = await findBackup();
  if (!file) return;
  const savedAt = Number(file.appProperties?.savedAt) || Date.parse(file.modifiedTime) || 0;
  const fromOther = file.appProperties?.device !== g.deviceId;
  if (fromOther && savedAt > (g.lastBackup || 0) && savedAt > (g.dismissedRemote || 0)) {
    g.remoteNewer = { savedAt, empty: !state.items.length && !state.routines.length };
    save();
  }
}

export async function restoreFromDrive() {
  const file = await findBackup();
  if (!file) return false;
  const text = await api(`${DRIVE}/files/${file.id}?alt=media`, { raw: true });
  replaceAll(JSON.parse(text));
  g.backupHash = hashOf(JSON.stringify(backupData()));
  g.lastBackup = Number(file.appProperties?.savedAt) || Date.now();
  g.remoteNewer = null;
  g.synced = {}; // se revisa todo el calendario con los datos recuperados
  save();
  return true;
}

export function dismissRemote() {
  g.dismissedRemote = g.remoteNewer?.savedAt || Date.now();
  g.remoteNewer = null;
  save();
}

// ---------- Gmail: correos importantes ----------

export async function fetchMail() {
  const params = new URLSearchParams({ q: 'is:unread (is:starred OR is:important) newer_than:14d', maxResults: '10' });
  const list = await api(`${GMAIL}/messages?${params}`);
  const out = [];
  for (const { id } of list.messages || []) {
    const message = await api(`${GMAIL}/messages/${id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&fields=id,threadId,snippet,internalDate,payload/headers`);
    out.push(simplifyMail(message));
  }
  mail = out;
  g.mailCount = out.length;
  g.mailAt = Date.now();
  save();
  return out;
}

// ---------- Orquestación ----------

async function guarded(task) {
  try {
    await task();
    return true;
  } catch (error) {
    // Sin acceso válido: se renueva solo la próxima vez que abras la app.
    if (!(error instanceof NeedsAuth)) { g.lastError = error.message; console.warn('Google:', error); }
    save();
    return false;
  }
}

export async function syncAll() {
  if (!tokenValid() || g.working) return;
  g.working = true;
  g.lastError = null;
  save();
  try {
    if (!g.email) await guarded(loadProfile);
    if (active('drive')) await guarded(checkRemote);
    if (active('calendarRead')) await guarded(fetchEvents);
    if (active('calendarWrite')) await guarded(() => syncCalendar());
    if (active('drive')) await guarded(() => backupNow());
    if (active('gmail')) await guarded(fetchMail);
    g.syncedAt = Date.now();
  } finally {
    g.working = false;
    save();
  }
}

let calendarTimer = null;
let backupTimer = null;

function scheduleAfterChange() {
  if (!tokenValid()) return;
  clearTimeout(calendarTimer);
  clearTimeout(backupTimer);
  if (active('calendarWrite')) calendarTimer = setTimeout(() => guarded(() => syncCalendar()), 3000);
  if (active('drive')) backupTimer = setTimeout(() => guarded(() => backupNow()), 30000);
}

// Al abrir: renueva el acceso sin preguntar (si se puede) y sincroniza.
export function startGoogle() {
  if (!configured()) return;
  g.working = false;
  subscribe(scheduleAfterChange);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && tokenValid() && active('drive')) {
      clearTimeout(backupTimer);
      guarded(() => backupNow({ keepalive: true }));
    } else if (!document.hidden && linked()) {
      resume();
    }
  });
  if (linked()) resume();
}

function resume() {
  if (tokenValid()) { if (Date.now() - (g.syncedAt || 0) > 2 * 60000) syncAll(); return; }
  if (!g.email || g.needsReconnect || !navigator.onLine) return;
  if (Date.now() - (g.lastSilentAt || 0) < 10 * 60000) return;
  g.lastSilentAt = Date.now();
  save();
  connect({ silent: true });
}

export function reconnect() {
  g.needsReconnect = false;
  save();
  connect();
}
