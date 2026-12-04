#!/usr/bin/env bash
# JARVIS del Mac en el iPhone: abre el motor de voz de KYRO a tus dispositivos con Tailscale (HTTPS)
# y copia el enlace con su clave para pegarlo en la app de KYRO del iPhone. La clave no se enseña.
#
#   bash scripts/kyro-iphone.sh            # preparar y copiar el enlace
#   bash scripts/kyro-iphone.sh nueva-clave  # cambia la clave (el iPhone tendrá que volver a enlazarse)
#   bash scripts/kyro-iphone.sh cerrar     # deja de abrirlo por Tailscale
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PY="${OPENJARVIS_HOME:-$HOME/.openjarvis}/.venv/bin/python"
PORT=47816    # remote_port del motor de voz (kyro-voice.toml)
HTTPS=8443    # puerto HTTPS en Tailscale
ACTION="${1:-enlazar}"

TS="$(command -v tailscale || true)"
[[ -z "$TS" && -x /usr/local/bin/tailscale ]] && TS=/usr/local/bin/tailscale
[[ -z "$TS" && -x /Applications/Tailscale.app/Contents/MacOS/Tailscale ]] && TS=/Applications/Tailscale.app/Contents/MacOS/Tailscale
if [[ -z "$TS" ]]; then
  cat <<'EOF'
Falta Tailscale (gratis): crea una red privada solo entre tus dispositivos, con HTTPS.
  1. En el Mac: instala «Tailscale» desde la App Store (o tailscale.com/download) y entra con tu cuenta.
  2. En el iPhone: instala «Tailscale» desde la App Store y entra con la MISMA cuenta. Actívalo.
  3. En https://login.tailscale.com/admin/dns activa «MagicDNS» y, abajo, «HTTPS Certificates».
Luego vuelve a ejecutar: bash ~/m1/scripts/kyro-iphone.sh
EOF
  exit 1
fi

if [[ "$ACTION" == "cerrar" ]]; then
  "$TS" serve --https="$HTTPS" off && echo "Listo: el iPhone ya no llega al Mac por Tailscale."
  exit 0
fi

DNS="$("$TS" status --json 2>/dev/null | "$PY" -I -c 'import json,sys; print(json.load(sys.stdin).get("Self",{}).get("DNSName","").rstrip("."))' || true)"
if [[ -z "$DNS" ]]; then
  echo "Tailscale no está conectado en este Mac: ábrelo, entra con tu cuenta y vuelve a probar."
  exit 1
fi

# La clave: 32 bytes aleatorios en ~/.openjarvis/kyro-remote-token (solo tu usuario puede leerla).
cd "$ROOT/voice"
if [[ "$ACTION" == "nueva-clave" ]]; then rm -f "$HOME/.openjarvis/kyro-remote-token"; fi
"$PY" -c 'from kyro_voice.remote import load_token; load_token(create=True)'

# ¿Está el motor de voz en marcha con la puerta del iPhone? (sin clave responde 401)
CODE="$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PORT/ping" || true)"
if [[ "$CODE" != "401" && "$CODE" != "200" ]]; then
  echo "El motor de voz no tiene abierta la puerta del iPhone (puerto $PORT)."
  echo "Reinícialo para que cargue la versión nueva:  launchctl kickstart -k gui/$(id -u)/com.kyro.voice"
  echo "y vuelve a ejecutar este script."
  exit 1
fi

if ! "$TS" serve --bg --https="$HTTPS" "http://127.0.0.1:$PORT" >/dev/null 2>&1; then
  echo "Tailscale no pudo abrir HTTPS. Activa «MagicDNS» y «HTTPS Certificates» en"
  echo "https://login.tailscale.com/admin/dns y vuelve a ejecutar este script."
  exit 1
fi

URL="https://$DNS:$HTTPS"
printf 'kyro-mac %s#%s' "$URL" "$(cat "$HOME/.openjarvis/kyro-remote-token")" | pbcopy
cat <<EOF
✅ JARVIS del Mac abierto solo para tus dispositivos de Tailscale en $URL

El enlace (con la clave) está copiado en el portapapeles. En el iPhone:
  1. Abre Tailscale y comprueba que está conectado.
  2. Abre la app de KYRO → Más → Asistente de voz → «JARVIS del Mac en este dispositivo».
  3. Toca el campo, Pegar (el portapapeles del Mac pasa al iPhone con la misma cuenta de Apple) → Enlazar.
Cuando lo hayas pegado, copia cualquier otra cosa en el Mac para que la clave no se quede en el portapapeles.
EOF
