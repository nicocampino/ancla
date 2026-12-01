# Motor de voz de KYRO (sobre OpenJarvis)

Escucha con el micrófono del Mac, se despierta con **«Hey KYRO» / «Oye KYRO»**, entiende tu español con Whisper en el propio Mac, piensa con **OpenJarvis** y te responde en voz alta (en inglés salvo que pidas español). Funciona aunque la web de KYRO esté cerrada; si la tienes abierta y activas **Más → Asistente de voz → Usar el motor de voz del Mac**, la burbuja enseña su estado.

```
ESPERA («Hey KYRO») → ATENTO → PENSANDO → HABLANDO → ATENTO (30 s) → ESPERA
```

## Arrancar

```bash
bash scripts/kyro-openjarvis.sh   # OpenJarvis (si no está ya en marcha)
bash scripts/kyro-voice.sh        # el motor de voz; --verbose explica cada frase
```

Al iniciar sesión, automáticamente: `bash scripts/kyro-autostart.sh install` (y `status` / `uninstall`). Registros en `~/Library/Logs/KYRO`. La primera vez macOS pide permiso de micrófono para «python3.13»: hay que aceptarlo.

## Qué reutiliza de OpenJarvis

- **Whisper** (`openjarvis.speech.faster_whisper`): carga los modelos. KYRO llama además a su modo de idioma fijo y «hotwords» para que escriba bien «KYRO».
- **El servidor de OpenJarvis** que ya usa KYRO (`127.0.0.1:8000`, con su clave) para las respuestas, en streaming.
- Paquetes de su extra `desktop`: `faster-whisper`, `av`, `sounddevice`, `soundfile` (instalados en su entorno, sin reinstalar nada).

## Piezas nuevas

| Archivo | Qué hace |
|---|---|
| `audio.py` | Corta el micrófono en frases (energía con ruido de fondo adaptable, 400 ms de audio previo). Mientras KYRO habla, sube el listón. |
| `stt.py` | Whisper `base` para esperar «Hey KYRO» (~0,3 s por frase en la GPU del M2) y `small` para las órdenes (~1,3 s). Silero VAD descarta ruidos; filtra las frases que Whisper se inventa con silencio. |
| `wake.py` | «Hey/Oye KYRO» con las formas que escribe Whisper («Kiro», «Kairo»…); en espera exige el «hey/oye» o que la frase sea solo el nombre. Órdenes: «para», «duérmete», «respóndeme en español», «deja de traducir». |
| `engine.py` | La conversación: espera, atento 30 s, eco, interrupciones, respuestas frase a frase, traducción. |
| `brain.py` | OpenJarvis: respuestas en streaming con historial (6 turnos), traducción al inglés y calentado del modelo. |
| `speaker.py` | Voz de macOS (`say`, por defecto Samantha). Se corta al instante. |
| `events.py` | Estado en `http://127.0.0.1:47815` (`/events`, `/state`, `/control`) solo para los orígenes de KYRO. |

## Ajustes (`~/.openjarvis/kyro-voice.toml`, opcional)

```toml
reply_language = "en"     # o "es"
voice = "Samantha"        # bash scripts/kyro-voice.sh --voices; las «Mejorada/Premium» suenan mejor
wake_model = "base"
command_model = "small"
attentive_seconds = 30
```

## Límites medidos (MacBook Air M2, 8 GB)

- Del final de tu frase a la primera palabra de KYRO: unos 2,5–4 s con el modelo cargado; la primera vez tras 5 min sin usar, unos 8 s (Ollama descarga el modelo). Decir solo «Hey KYRO» lo va cargando mientras saluda.
- El modelo `qwen3.5:2b` conversa en inglés, pero **se inventa datos** cuando le pides curiosidades, y tiende a decir que «lo ha apuntado». Por eso las peticiones de agenda, avisos, correo o calendario tienen una respuesta fija («todavía no puedo verla desde aquí») hasta conectarlas en la fase 4.
- La traducción al inglés de lo que dices la hace el mismo modelo: correcta en frases simples, floja con modismos («pasado mañana», «estoy hasta arriba»). Se marca «aprox.».
- Con altavoces, el eco de su voz se filtra (solo cortan «para» u «Oye KYRO» mientras habla). Con auriculares va mejor.
- Solo escucha con la sesión del Mac abierta; con la tapa cerrada o el Mac dormido, no.

## Pruebas

```bash
cd voice && ~/.openjarvis/.venv/bin/python -m unittest discover -s tests
~/.openjarvis/.venv/bin/python -m kyro_voice --no-speak --file frase.wav   # WAV de 16 kHz en vez del micrófono
```
