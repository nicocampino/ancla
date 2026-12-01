#!/usr/bin/env bash
# Arranca OpenJarvis en este Mac para el asistente de KYRO.
#
#   bash scripts/kyro-openjarvis.sh
#
# Qué hace:
#  - Solo escucha en este ordenador (127.0.0.1:8000) y solo acepta peticiones de KYRO.
#  - Usa una configuración propia sin herramientas: el modelo no puede ejecutar órdenes ni leer archivos.
#  - Pide una clave. La primera vez la crea y, en cada arranque, la copia al portapapeles
#    para pegarla en KYRO → Más → IA local (OpenJarvis). La clave nunca se muestra en pantalla.
#  - Si Ollama no está en marcha, lo arranca; si falta el modelo, lo descarga.
# Para pararlo: Ctrl+C en esta ventana.
set -euo pipefail

export PATH="$HOME/.local/bin:$PATH"
OJ_HOME="${OPENJARVIS_HOME:-$HOME/.openjarvis}"
CONFIG="$OJ_HOME/kyro.toml"
KEYFILE="$OJ_HOME/kyro-api-key"
MODEL="${KYRO_MODEL:-qwen3.5:2b}"
PORT="${KYRO_PORT:-8000}"
ORIGINS="https://nicocampino.github.io,http://localhost:4173,http://localhost:4174"

command -v jarvis >/dev/null || { echo "No encuentro OpenJarvis. Instálalo primero (ver README)."; exit 1; }
command -v ollama >/dev/null || { echo "No encuentro Ollama. Instálalo primero (ver README)."; exit 1; }
mkdir -p "$OJ_HOME/.state"

if [[ ! -s "$KEYFILE" ]]; then
  (umask 077; openssl rand -hex 24 > "$KEYFILE")
  echo "Clave nueva creada en $KEYFILE"
fi

if [[ ! -f "$CONFIG" ]]; then
  cat > "$CONFIG" <<EOF
# OpenJarvis para el asistente de KYRO (lo usa scripts/kyro-openjarvis.sh).
[engine]
default = "ollama"

[intelligence]
default_model = "$MODEL"

[agent]
default_agent = "simple"

# Sin herramientas: KYRO solo le pide reescribir frases.
[tools]
enabled = ["think"]

[server]
host = "127.0.0.1"
port = $PORT
agent = "simple"
model = "$MODEL"

[analytics]
enabled = false
choice_recorded = true
EOF
fi

if ! ollama list >/dev/null 2>&1; then
  echo "Arrancando Ollama…"
  nohup ollama serve > "$OJ_HOME/.state/ollama.log" 2>&1 &
  for _ in $(seq 1 60); do ollama list >/dev/null 2>&1 && break; sleep 1; done
fi
if ! ollama list | awk 'NR > 1 { print $1 }' | grep -qx "$MODEL"; then
  echo "Descargando el modelo $MODEL…"
  ollama pull "$MODEL"
fi

# Al arrancar con el Mac (scripts/kyro-autostart.sh) no se toca el portapapeles.
if command -v pbcopy >/dev/null && [[ -z "${KYRO_NO_CLIPBOARD:-}" ]]; then
  pbcopy < "$KEYFILE"
  echo "La clave para KYRO está en el portapapeles."
fi

# Si ya hay un OpenJarvis escuchando en ese puerto, no arrancar otro: basta con la clave.
if curl -s -m 2 "http://127.0.0.1:$PORT/health" 2>/dev/null | grep -q '"ok"'; then
  echo "OpenJarvis ya está en marcha en http://127.0.0.1:$PORT. Puedes usarlo desde KYRO."
  exit 0
fi
if lsof -nP -iTCP:"$PORT" -sTCP:LISTEN >/dev/null 2>&1; then
  echo "El puerto $PORT lo está usando otro programa. Prueba con: KYRO_PORT=8010 bash $0"
  echo "(y en KYRO cambia la dirección a http://127.0.0.1:8010)"
  exit 1
fi

echo "OpenJarvis para KYRO en http://127.0.0.1:$PORT (modelo $MODEL). Ctrl+C para pararlo."

OPENJARVIS_CONFIG="$CONFIG" OPENJARVIS_CORS_ORIGINS="$ORIGINS" OPENJARVIS_API_KEY="$(cat "$KEYFILE")" \
  exec jarvis serve --host 127.0.0.1 --port "$PORT" --engine ollama --model "$MODEL" --agent simple
