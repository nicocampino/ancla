#!/usr/bin/env bash
# Arranca el motor de voz de KYRO en este Mac: «Hey KYRO», Whisper local, respuestas de OpenJarvis y voz de macOS.
#
#   bash scripts/kyro-voice.sh            # micrófono real
#   bash scripts/kyro-voice.sh --verbose  # explica qué hace con cada frase
#   bash scripts/kyro-voice.sh --voices   # voces de macOS disponibles
#
# Necesita OpenJarvis en marcha (bash scripts/kyro-openjarvis.sh). Ctrl+C para pararlo.
# Ajustes opcionales en ~/.openjarvis/kyro-voice.toml (ver voice/README.md).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PY="${OPENJARVIS_HOME:-$HOME/.openjarvis}/.venv/bin/python"
[[ -x "$PY" ]] || { echo "No encuentro el Python de OpenJarvis en $PY."; exit 1; }
"$PY" -I -c "import faster_whisper, sounddevice" 2>/dev/null || {
  echo "Faltan los paquetes de voz. Instálalos con:"
  echo "  uv pip install --python $PY \"faster-whisper>=1.0\" \"av>=11,<19\" sounddevice soundfile"
  exit 1
}
cd "$ROOT/voice"
exec "$PY" -m kyro_voice "$@"
