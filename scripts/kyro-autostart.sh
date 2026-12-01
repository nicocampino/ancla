#!/usr/bin/env bash
# Arranque de KYRO al iniciar sesión en el Mac: OpenJarvis y el motor de voz, con LaunchAgents de macOS.
#
#   bash scripts/kyro-autostart.sh install    # instala y arranca ya
#   bash scripts/kyro-autostart.sh status     # ¿están en marcha? ¿hay micrófono?
#   bash scripts/kyro-autostart.sh uninstall  # lo quita todo
#
# Registros en ~/Library/Logs/KYRO. Si uno se cae, macOS lo vuelve a arrancar (como mucho cada 30 s).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
AGENTS="$HOME/Library/LaunchAgents"
LOGS="$HOME/Library/Logs/KYRO"
DOMAIN="gui/$(id -u)"
LABELS=(com.kyro.openjarvis com.kyro.voice)

plist() { # etiqueta script registro
  cat <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$1</string>
  <key>ProgramArguments</key>
  <array><string>/bin/bash</string><string>$ROOT/scripts/$2</string></array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>KYRO_NO_CLIPBOARD</key><string>1</string>
    <key>PATH</key><string>$HOME/.local/bin:/usr/bin:/bin:/usr/sbin:/sbin</string>
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
  <key>ThrottleInterval</key><integer>30</integer>
  <key>ProcessType</key><string>Interactive</string>
  <key>StandardOutPath</key><string>$LOGS/$3.log</string>
  <key>StandardErrorPath</key><string>$LOGS/$3.log</string>
</dict>
</plist>
EOF
}

case "${1:-status}" in
  install)
    mkdir -p "$AGENTS" "$LOGS"
    plist com.kyro.openjarvis kyro-openjarvis.sh openjarvis > "$AGENTS/com.kyro.openjarvis.plist"
    plist com.kyro.voice kyro-voice.sh voice > "$AGENTS/com.kyro.voice.plist"
    for label in "${LABELS[@]}"; do
      launchctl bootout "$DOMAIN/$label" 2>/dev/null || true
      launchctl bootstrap "$DOMAIN" "$AGENTS/$label.plist"
    done
    echo "KYRO arrancará al iniciar sesión. Registros en $LOGS."
    echo "La primera vez, macOS puede pedir permiso para el micrófono: acéptalo."
    ;;
  uninstall)
    for label in "${LABELS[@]}"; do
      launchctl bootout "$DOMAIN/$label" 2>/dev/null || true
      rm -f "$AGENTS/$label.plist"
    done
    echo "Quitado: KYRO ya no arranca al iniciar sesión."
    ;;
  status)
    for label in "${LABELS[@]}"; do
      if launchctl print "$DOMAIN/$label" >/dev/null 2>&1; then
        state=$(launchctl print "$DOMAIN/$label" | awk -F'= ' '/^\tstate =/ {print $2; exit}')
        echo "$label: instalado (${state:-?})"
      else
        echo "$label: no instalado"
      fi
    done
    curl -s -m 2 http://127.0.0.1:8000/health >/dev/null && echo "OpenJarvis: responde" || echo "OpenJarvis: no responde"
    curl -s -m 2 http://127.0.0.1:47815/state 2>/dev/null | python3 -c "import sys,json; d=json.load(sys.stdin); print(f\"Motor de voz: {d.get('phase')} · micrófono {d.get('mic')} · nivel {d.get('level')}\")" 2>/dev/null || echo "Motor de voz: no responde"
    ;;
  *)
    echo "Uso: bash scripts/kyro-autostart.sh install | status | uninstall"; exit 1 ;;
esac
