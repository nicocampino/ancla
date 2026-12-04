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

## Identidad y memoria (fase 3)

- **Identidad:** la persona de KYRO en OpenJarvis, `voice/persona/SOUL.md` (quién es, cómo habla, idioma, honestidad). `scripts/kyro-openjarvis.sh` la copia a `~/.openjarvis/personas/kyro/` y `kyro.toml` la activa (`[memory_files] persona_name = "kyro"`, sin tocar `config.toml` ni el `SOUL.md` general). El motor de voz ya no manda instrucciones propias: OpenJarvis añade la identidad, lo que recuerda y la hora a cada respuesta. Solo se añade el idioma de la respuesta.
- **Memoria:** di «**recuerda que** trabajo en…», «**acuérdate de que**…» o «**memoriza**…» y se guarda en `~/.openjarvis/personas/kyro/MEMORY.md` (memoria de la persona en OpenJarvis, que va en cada conversación). «**Olvida que**…» lo quita y «**¿qué sabes de mí?**» lo lee tal cual, sin pasar por el modelo. «Recuérdame…» sigue siendo un aviso de la agenda (fase 4). Puedes editar ese archivo a mano.
- **Perfil:** `~/.openjarvis/personas/kyro/USER.md` es tuyo (en el repositorio solo hay una plantilla sin datos personales).
- **Idioma:** «respóndeme en español» / «háblame en inglés» y «deja de traducir» se guardan en `~/.openjarvis/kyro-voice-state.json` y se mantienen al reiniciar.
- **Memoria automática de OpenJarvis, apagada:** con `qwen3.5:2b` guardó 12 «hechos» inútiles en 5 intercambios (frases de la conversación y del propio KYRO) que luego iban en cada respuesta. Se puede volver a probar con un modelo mayor.

## Agenda por voz (fase 4)

Tus tareas, avisos y la conexión con Google viven en la app web de KYRO. Por eso, cuando el motor oye una petición de agenda («recuérdame…», «¿qué tengo mañana?», «mueve…», «borra…», «avísame…», «¿tengo correos importantes?», «lo siguiente»…), se la pasa a la **página de KYRO abierta en Chrome en este Mac** (con **Usar el motor de voz del Mac** activado). La página la ejecuta con las reglas del asistente de KYRO (las mismas de la app: borrar pide confirmación, lo que no lleva «recuérdame/apunta/tengo» pregunta antes de apuntar, y todo se puede deshacer en la app) y devuelve la respuesta, que el motor dice en voz alta. Si la app pregunta algo, tu siguiente frase («sí», «no», «el segundo») le llega a ella.

- Solo actúa la primera pestaña que reclama cada orden (`bridge.py`: `/claim` y `/reply`).
- Sin ninguna página de KYRO conectada, el motor lo dice («abre KYRO en Chrome…») en vez de fingir.
- Lo que la app sincroniza con Google Calendar o lee de Gmail sigue igual: usa la conexión con Google de la app.

## Búsqueda en internet por voz (fase 4)

«Hey KYRO, **busca** cuánto mide la torre Eiffel», «**búscame en internet**…», «**investiga**…», «**averigua**…», «**mira en internet**…» o «¿qué dice internet de…?». KYRO dice «Let me look that up», busca con la herramienta `web_search` de OpenJarvis (`research.py`; por defecto el nivel gratuito de You.com y, si falla, DuckDuckGo: solo se envía el texto de la búsqueda) y el modelo resume **solo lo encontrado** en una a tres frases, diciendo de qué sitio sale; si los resultados no responden, lo dice. La burbuja enseña las fuentes. Medido: búsqueda en 0,7–1 s y respuesta completa en unos 7 s.

## Tu Google con la app cerrada (fase 4)

Con la página de KYRO abierta, la agenda la lleva la app (y su conexión con Google). Si no está abierta, las preguntas que **solo leen** se contestan con los conectores de Google de OpenJarvis (`google.py`):

- «¿Qué tengo hoy / mañana / el viernes / esta semana?» y «¿qué es lo siguiente?» → tus calendarios de Google.
- «¿Tengo correos importantes?» → Gmail (no leídos e importantes de los últimos 7 días: remitente y asunto).
- «Busca en mi Drive el contrato de Pérez» → nombres de archivos de Drive.

Las respuestas son fijas (no pasan por el modelo). Apuntar, mover o borrar sigue necesitando la app.

**Varias cuentas:** `bash scripts/kyro-google.sh add personal` conecta otra cuenta (mismo cliente, solo lectura, archivo `kyro-personal.json`). `google_main_account` en `~/.openjarvis/kyro-voice.toml` da nombre a la principal. Sin decir cuenta se leen todas, marcando de cuál es cada cosa; «del trabajo» o «personal» limitan a una.

**Conectar** (una vez): `bash scripts/kyro-google.sh`. Pide un «ID de cliente de OAuth» de tipo **App de escritorio** creado en Google Cloud (el script explica dónde) y abre Google para aceptar. Usa el inicio de sesión de OpenJarvis, pero pide **solo permisos de lectura** (`calendar.readonly`, `gmail.readonly`, `drive.readonly`): OpenJarvis pediría también modificar el calendario y mover correos a la papelera. Los tokens los guarda OpenJarvis en `~/.openjarvis/connectors/`. `status` comprueba, `disconnect` los borra (y el acceso se retira del todo en https://myaccount.google.com/permissions).

## Ayuda proactiva (fase 5)

- **Resumen de la mañana en voz alta** a las 8:30 (`briefing_time`): saludo, citas de hoy de tus cuentas de Google, cuántos correos importantes hay (por cuenta) y, si la app de KYRO está abierta, tus tareas de hoy. Si el Mac dormía a esa hora, lo da al volver, hasta las 12:00. Una vez al día. También a demanda: «Hey KYRO, buenos días» o «resumen del día».
- **Avisos de citas**: notificación del Mac, sin sonido, 10 minutos antes (`reminder_minutes`; 0 para quitarlos) de cada cita con hora de tus cuentas.
- **Horas de silencio** 22:00–8:00 (`quiet_start`, `quiet_end`): no habla por su cuenta.

Hecho en KYRO con lo que ya funciona (los datos reales de Google, las respuestas fijas y la voz de macOS) en vez de `jarvis digest`, que resume con el modelo (con el 2B se inventaría cosas) y lee con voces de pago en la nube.

## JARVIS en el iPhone

La app de KYRO en el iPhone le pregunta al Mac lo que solo sabe hacer JARVIS: memoria, «buenos días»,
correo de las dos cuentas, Drive, «busca…» y conversación con OpenJarvis. La agenda la sigue haciendo
la app; la voz, el iPhone (una frase por toque: Apple no deja escuchar en segundo plano).

- El motor abre `127.0.0.1:47816` (`remote.py`), siempre con clave (`~/.openjarvis/kyro-remote-token`, 600).
- Desde fuera solo se llega por HTTPS con Tailscale (`tailscale serve`), únicamente desde tus dispositivos.
- `bash scripts/kyro-iphone.sh` lo prepara y copia el enlace con la clave (sin enseñarla) para pegarlo
  en la app: Más → Asistente de voz → «JARVIS del Mac en este dispositivo». `nueva-clave` la cambia;
  `cerrar` deja de abrirlo.
- Si el Mac no contesta, la app sigue funcionando sola y lo dice.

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
- Con lo que recuerda, el mismo modelo es irregular: a veces lo usa bien («trabajas en el sector inmobiliario»), a veces dice que no lo sabe y a veces adorna (añadió «arquitecto» y «en España»). Guardar, olvidar y «¿qué sabes de mí?» son exactos; usarlo en la conversación depende del modelo.
- Con la identidad de KYRO, la primera palabra tarda unos 2–4 s desde que OpenJarvis recibe la frase (antes 0,8–1,6 s), medido con el motor de voz usando la misma GPU a la vez.
- Se probó `qwen3:4b` (2,5 GB) como cerebro: con 8 GB de memoria tardaba 120 s en cargar y 76–92 s por respuesta (el Mac usaba el disco como memoria), y además soltaba su razonamiento en vez de contestar. Se mantiene `qwen3.5:2b`. OpenJarvis usa ahora un contexto de 4096 tokens (`JARVIS_NUM_CTX`) en vez de 16384: ahorra unos 2 GB. Para quitar el modelo descargado: `ollama rm qwen3:4b`.
- Whisper recibe pistas de vocabulario (`HINTS` en `stt.py`): solo verbos sueltos. Con frases («qué tengo») se las saltaba en la transcripción.
- La traducción al inglés de lo que dices la hace el mismo modelo: correcta en frases simples, floja con modismos («pasado mañana», «estoy hasta arriba»). Se marca «aprox.».
- Con altavoces, el eco de su voz se filtra (solo cortan «para» u «Oye KYRO» mientras habla). Con auriculares va mejor.
- Solo escucha con la sesión del Mac abierta; con la tapa cerrada o el Mac dormido, no.

## Pruebas

```bash
cd voice && ~/.openjarvis/.venv/bin/python -m unittest discover -s tests
~/.openjarvis/.venv/bin/python -m kyro_voice --no-speak --file frase.wav   # WAV de 16 kHz en vez del micrófono
```

## KYRO por Telegram

Un bot tuyo que guarda notas en la memoria de KYRO (en este Mac) y contesta como JARVIS: el tiempo,
la hora, dudas (busca en internet), Google y charla. También entiende notas de voz (Whisper del Mac).

1. En Telegram, @BotFather → `/newbot`. Copia en el Mac la clave que te da (o el mensaje entero).
2. `bash scripts/kyro-telegram.sh` (o `… pegar` para pegarla sin portapapeles). Guarda la clave en
   `~/.openjarvis/kyro-telegram-token` (600) y da un enlace de un solo uso (30 min): ábrelo y pulsa «Iniciar».
3. Solo contesta al usuario enlazado. `… enlazar` crea otro enlace; `… quitar` lo borra todo.

En el bot: `/nota …` o «recuerda que…» → memoria; «¿qué sabes de mí?»; cualquier pregunta.
Los mensajes a un bot no van cifrados de extremo a extremo.
