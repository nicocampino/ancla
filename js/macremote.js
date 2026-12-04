// JARVIS del Mac desde el iPhone (o cualquier otro dispositivo): la app le pregunta al motor de voz
// del Mac (voice/kyro_voice/remote.py) lo que solo sabe hacer allí: memoria de KYRO, resumen del día,
// correo de las dos cuentas de Google, Drive, búsquedas en internet y conversación con OpenJarvis.
// La agenda sigue en esta app. El enlace y la clave se quedan en este dispositivo (no van a la copia de Drive).

const KEY = 'kyro.mac';
const HOST = /^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.ts\.net(?::\d{1,5})?$/i;
const TIMEOUT = 90000; // buscar en internet y resumir con el modelo pequeño puede tardar

let link = (() => {
  try { return normalize(JSON.parse(localStorage.getItem(KEY) || '{}')); } catch { return normalize({}); }
})();

function normalize(raw) {
  const url = String(raw?.url || '').trim().replace(/\/+$/, '');
  return { url: /^https:\/\/[^\s/#?]+(?::\d+)?$/.test(url) ? url : '', token: String(raw?.token || '').trim(), enabled: raw?.enabled !== false };
}

export const macLink = () => ({ ...link, token: link.token ? '•••' : '' });
export const macLinkRaw = () => ({ ...link }); // con la clave: solo para volver a guardarlo
export const macRemoteOn =() => link.enabled && !!link.url && !!link.token;

/** El texto que copia `scripts/kyro-iphone.sh`: «kyro-mac https://tu-mac.ts.net#clave». */
export function parsePairing(text) {
  const m = String(text || '').trim().match(/(https:\/\/[^\s#]+)#([A-Za-z0-9_-]{20,})/);
  // Solo direcciones de Tailscale (*.ts.net): es donde kyro-iphone.sh abre el Mac.
  return m && HOST.test(m[1].replace(/^https:\/\//, '')) ? normalize({ url: m[1], token: m[2] }) : null;
}

export function saveMacLink(next) {
  link = normalize(next);
  try { localStorage.setItem(KEY, JSON.stringify(link)); } catch { /* sin espacio */ }
}

export function forgetMacLink() {
  link = normalize({});
  try { localStorage.removeItem(KEY); } catch { /* nada */ }
}

async function call(path, body, current = link) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), body ? TIMEOUT : 8000);
  try {
    const res = await fetch(`${current.url}${path}`, {
      method: body ? 'POST' : 'GET',
      signal: controller.signal,
      headers: { Authorization: `Bearer ${current.token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (res.status === 401) throw new Error('El Mac no acepta la clave. Vuelve a copiarla con kyro-iphone.sh.');
    if (!res.ok) throw new Error(`El Mac respondió con un error (${res.status}).`);
    return await res.json();
  } catch (error) {
    if (error.name === 'AbortError') throw new Error('El Mac tardó demasiado en responder.');
    if (error instanceof TypeError) throw new Error('No llego al Mac. ¿Está encendido, con el motor de voz en marcha y Tailscale activo en los dos?');
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

/** {text, sources?, briefing?} o {local: true} si es de la agenda (lo hace esta app). */
export const askMac = (text, lang, audio = false) => call('/ask', { text, lang, audio });

/** Comprueba el enlace (guardado o recién pegado). */
export async function checkMac(candidate) {
  const r = await call('/ping', null, candidate ? normalize(candidate) : link);
  return r.openjarvis ? 'Conectado con JARVIS en tu Mac. OpenJarvis está listo.' : 'Conectado con el Mac, pero OpenJarvis no responde allí ahora.';
}

// Enlace por QR: el QR abre KYRO con «#enlazar=<tu-mac>.ts.net:8443,<clave>». La parte tras «#» no sale
// del dispositivo (no llega a ningún servidor) y se borra de la dirección nada más leerla.
export function takePairingFromHash() {
  const m = location.hash.match(/^#enlazar=([^,]+),([A-Za-z0-9_-]{20,})$/);
  if (!m) return null;
  history.replaceState(null, '', `${location.pathname}${location.search}#/asistente`);
  return HOST.test(m[1]) ? normalize({ url: `https://${m[1]}`, token: m[2] }) : null;
}
