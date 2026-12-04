#!/usr/bin/env bash
# KYRO por Telegram: guarda la clave de tu bot (sin enseñarla) y crea el enlace para que el bot solo te conteste a ti.
#
#   1. En Telegram, abre @BotFather → /newbot → nombre y usuario del bot. Copia la clave que te da (en el Mac).
#   2. bash scripts/kyro-telegram.sh          # lee la clave del portapapeles, la guarda y vacía el portapapeles
#   3. Abre el enlace que sale y pulsa «Iniciar»: queda enlazado tu usuario.
#
#   bash scripts/kyro-telegram.sh pegar      # pegar o escribir la clave a mano (sin que se vea)
#   bash scripts/kyro-telegram.sh enlazar     # nuevo enlace (otro móvil o cuenta); sustituye al usuario anterior
#   bash scripts/kyro-telegram.sh quitar      # borra la clave y el enlace: el bot deja de funcionar
set -euo pipefail

PY="${OPENJARVIS_HOME:-$HOME/.openjarvis}/.venv/bin/python"
DIR="$HOME/.openjarvis"
TOKEN="$DIR/kyro-telegram-token"
STATE="$DIR/kyro-telegram.json"
ACTION="${1:-clave}"

if [[ "$ACTION" == "quitar" ]]; then
  rm -f "$TOKEN" "$STATE"
  launchctl kickstart -k "gui/$(id -u)/com.kyro.voice" 2>/dev/null || true
  echo "Listo: clave y enlace de Telegram borrados."
  exit 0
fi

if [[ "$ACTION" == "clave" || "$ACTION" == "pegar" ]]; then
  if [[ "$ACTION" == "pegar" ]]; then
    # Se pega (o se escribe) aquí: no se ve en pantalla ni queda en el historial.
    read -rsp "Pega la clave del bot y pulsa Intro (no se verá nada al pegar): " RAW; echo
  else
    RAW="$(pbpaste)"
  fi
  # Vale la clave sola o el mensaje entero de @BotFather: se busca dentro.
  CLIP="$(printf '%s' "$RAW" | grep -oE '[0-9]{5,15}:[A-Za-z0-9_-]{30,60}' | head -1 || true)"
  unset RAW
  if [[ -z "$CLIP" ]]; then
    if [[ "$ACTION" == "pegar" ]]; then echo "Eso no es una clave de bot de Telegram."; else echo "En el portapapeles no hay una clave de bot de Telegram."; fi
    echo "Copia en el Mac la clave que te dio @BotFather (parece 123456789:AA…) y vuelve a ejecutar esto."
    exit 1
  fi
  mkdir -p "$DIR"
  (umask 077; printf '%s' "$CLIP" > "$TOKEN")
  chmod 600 "$TOKEN"
  printf ' ' | pbcopy   # la clave no se queda en el portapapeles
  unset CLIP
fi

[[ -s "$TOKEN" ]] || { echo "Falta la clave del bot. Ejecuta primero: bash scripts/kyro-telegram.sh"; exit 1; }

# Nombre del bot y código de enlace de un solo uso (30 min). Solo se guarda su huella.
"$PY" -I - "$TOKEN" "$STATE" <<'PYEOF'
import hashlib, json, os, secrets, sys, time, urllib.request
token = open(sys.argv[1]).read().strip()
try:
    with urllib.request.urlopen(f"https://api.telegram.org/bot{token}/getMe", timeout=15) as r:
        me = json.load(r)["result"]
except Exception as exc:
    sys.exit(f"Telegram no acepta la clave ({type(exc).__name__}). Cópiala otra vez de @BotFather.")
try:
    state = json.load(open(sys.argv[2]))
except Exception:
    state = {}
code = secrets.token_urlsafe(18)
state.update(pair_hash=hashlib.sha256(code.encode()).hexdigest(), pair_until=time.time() + 1800)
fd = os.open(sys.argv[2], os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
with os.fdopen(fd, "w") as fh:
    json.dump(state, fh)
print(f"✅ Bot @{me['username']} listo.")
print("Abre este enlace en el móvil (con tu Telegram) y pulsa «Iniciar». Caduca en 30 minutos y vale una sola vez:")
print(f"  https://t.me/{me['username']}?start={code}")
PYEOF

launchctl kickstart -k "gui/$(id -u)/com.kyro.voice" 2>/dev/null || echo "Reinicia el motor de voz para que arranque el bot."
