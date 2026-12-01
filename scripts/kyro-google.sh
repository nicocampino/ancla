#!/usr/bin/env bash
# Conecta tu Google (Calendar, Gmail, Drive) a OpenJarvis para KYRO, solo con permisos de lectura.
#
#   bash scripts/kyro-google.sh              # conectar
#   bash scripts/kyro-google.sh status       # comprobar
#   bash scripts/kyro-google.sh disconnect   # borrar los tokens de este Mac
#
# Antes, crea en Google Cloud un «ID de cliente de OAuth» de tipo «App de escritorio» (el script lo explica).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PY="${OPENJARVIS_HOME:-$HOME/.openjarvis}/.venv/bin/python"
[[ -x "$PY" ]] || { echo "No encuentro el Python de OpenJarvis en $PY."; exit 1; }
cd "$ROOT/voice"
exec "$PY" -m kyro_voice.google_setup "$@"
