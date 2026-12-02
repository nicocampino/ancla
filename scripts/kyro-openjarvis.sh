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
# Direcciones desde las que KYRO puede hablar con OpenJarvis: la web publicada, Ancla en local (4173/4174)
# y la KYRO nueva en React (5173 en desarrollo y 5174 en la versión compilada), con localhost y 127.0.0.1.
ORIGINS="https://nicocampino.github.io,http://localhost:4173,http://localhost:4174,http://localhost:5173,http://127.0.0.1:5173,http://localhost:5174,http://127.0.0.1:5174"

command -v jarvis >/dev/null || { echo "No encuentro OpenJarvis. Instálalo primero (ver README)."; exit 1; }
command -v ollama >/dev/null || { echo "No encuentro Ollama. Instálalo primero (ver README)."; exit 1; }
mkdir -p "$OJ_HOME/.state"

if [[ ! -s "$KEYFILE" ]]; then
  (umask 077; openssl rand -hex 24 > "$KEYFILE")
  echo "Clave nueva creada en $KEYFILE"
fi

# Configuración propia de KYRO (no toca config.toml). La versión 2 añade la identidad y la memoria.
# Si hay una anterior, se guarda una copia y se reescribe.
CONFIG_VERSION="# kyro-config v3"
if [[ -f "$CONFIG" ]] && ! grep -qx "$CONFIG_VERSION" "$CONFIG"; then
  cp "$CONFIG" "$CONFIG.bak"
  echo "Configuración de KYRO actualizada (copia de la anterior en $CONFIG.bak)."
  rm "$CONFIG"
fi
if [[ ! -f "$CONFIG" ]]; then
  cat > "$CONFIG" <<EOF
$CONFIG_VERSION
# OpenJarvis para KYRO (lo escribe scripts/kyro-openjarvis.sh).
[engine]
default = "ollama"

[intelligence]
default_model = "$MODEL"

[agent]
default_agent = "simple"
context_from_memory = true
default_system_prompt = "You are KYRO, the user's personal AI assistant, running privately on their own Mac with OpenJarvis. If asked who you are, say you are KYRO."

# Sin herramientas todavía: KYRO solo conversa (las acciones llegan en la fase 4).
[tools]
enabled = ["think"]

# Memoria automática de OpenJarvis apagada: con qwen3.5:2b guardaba frases sueltas de la conversación
# (12 «hechos» inútiles en 5 intercambios) y frenaba cada respuesta. KYRO recuerda lo que le pides
# («recuerda que…») en personas/kyro/MEMORY.md, que OpenJarvis añade a cada conversación.
[memory]
enabled = false

# Identidad: personas/kyro/SOUL.md, USER.md y MEMORY.md.
[memory_files]
persona_name = "kyro"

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

# Persona de KYRO: SOUL.md se actualiza desde el repositorio; USER.md y MEMORY.md son tuyos y no se pisan.
PERSONA_SRC="$(cd "$(dirname "$0")/.." && pwd)/voice/persona"
PERSONA_DIR="$OJ_HOME/personas/kyro"
if [[ -d "$PERSONA_SRC" ]]; then
  mkdir -p "$PERSONA_DIR"
  cp "$PERSONA_SRC/SOUL.md" "$PERSONA_DIR/SOUL.md"
  for f in USER.md MEMORY.md; do
    [[ -f "$PERSONA_DIR/$f" ]] || cp "$PERSONA_SRC/$f" "$PERSONA_DIR/$f"
  done
fi

if ! ollama list >/dev/null 2>&1; then
  echo "Arrancando Ollama…"
  # Un solo modelo cargado a la vez: con 8 GB, dos modelos juntos llenan la memoria.
  OLLAMA_MAX_LOADED_MODELS=1 nohup ollama serve > "$OJ_HOME/.state/ollama.log" 2>&1 &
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

# Contexto de 4096 tokens (OpenJarvis pide 16384): a KYRO le sobra y en un Mac de 8 GB la diferencia
# son unos 2 GB de memoria (qwen3:4b pasaba de 3 a 5,6 GB y el Mac se ponía a usar el disco).
JARVIS_NUM_CTX="${KYRO_NUM_CTX:-4096}" \
OPENJARVIS_CONFIG="$CONFIG" OPENJARVIS_CORS_ORIGINS="$ORIGINS" OPENJARVIS_API_KEY="$(cat "$KEYFILE")" \
  exec jarvis serve --host 127.0.0.1 --port "$PORT" --engine ollama --model "$MODEL" --agent simple
