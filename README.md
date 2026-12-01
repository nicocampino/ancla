# KYRO

**Piensa. Organiza. Ejecuta.** App web para **no olvidar** y **organizar el día** con TDAH. Funciona en el navegador y se puede instalar en el teléfono. No tiene cuenta, servidor de datos ni dependencias.

La base científica de cada función está en [docs/INVESTIGACION.md](docs/INVESTIGACION.md).

Antes se llamaba **Ancla**. Para no perder nada se mantienen la dirección (`/ancla/`), las claves de datos del navegador (`ancla.v1`, `ancla.google`), los nombres de las copias (`ancla-copia-*.json` y `ancla-datos.json` en Drive) y los identificadores de los eventos exportados. En Google Cloud la app sigue registrada como «Ancla».

Identidad visual: la del sistema de diseño de KYRO (negro mate `#1A1A1A`, plata `#C6C8CC` solo sobre oscuro, Goldenrod `#DBA12C` para el tiempo y lo principal, Dust Grey y Dark Coffee; símbolo «Impulso»; Manrope + Inter, incluidas en `fonts/` con licencia OFL).

## Arrancar

```bash
npm start
```

Abre http://localhost:4173. Para las pruebas:

```bash
npm test
```

## Qué incluye

| Pantalla | Para qué |
|---|---|
| **Barra de captura** (siempre abajo) | Apuntar en segundos: «llamar al dentista mañana a las 10», «pastilla todos los días a las 8», «sacar la ropa en 20 minutos». Enseña lo que entendió antes de guardar. |
| **Hoy** | Saludo del asistente al abrir la app (cuánto queda hoy y qué es lo siguiente; en voz alta con el primer toque, porque los navegadores no dejan hablar antes), reloj, cuenta atrás a lo siguiente («Prepárate en…», «Sal en…»), 3 prioridades, lo atrasado sin culpa, rutinas y botón «Estoy bloqueado». El saludo y tu nombre se configuran en Más → Avisos y datos. |
| **Agenda** | Calendario por **mes, semana y día**: cuántas cosas tiene cada día, cuánto has hecho, el día más cargado y los días libres; barras de carga de la semana y el día por horas, con los huecos sin nada. También la lista de los próximos 30 días, la bandeja sin fecha, la búsqueda y la exportación al calendario. Lo que se repite a diario se oculta salvo que lo pidas. |
| **Rutinas** | Mañana, noche, reinicio de 10 minutos o tus propias rutinas, con avisos y un modo paso a paso que enseña una sola cosa. |
| **Enfoque** | Temporizador visual, campo para aparcar distracciones y comparación de lo calculado con lo real. |
| **Asistente de voz** (🎙️ en la barra) | Habla para apuntar, mover, posponer, cambiar avisos, trayecto y preparación, marcar como hecho, borrar (con confirmación) o preguntar «¿qué tengo mañana?». Responde en voz alta y cada cambio se puede deshacer. |
| **Google** (Más → 🔗 Google) | Tareas con fecha → calendario «KYRO» de Google Calendar con sus avisos (suenan con la app cerrada); tus citas de Calendar en Hoy, Agenda y el asistente; copia automática en Drive; correos importantes de Gmail convertibles en tarea. |
| **Más** | Listas antes de salir, «¿Dónde lo dejé?», planes «si… entonces», revisión semanal, guía sobre el TDAH, avisos y copias de seguridad. |

Cada tarea admite repetición, avisos previos, minutos de trayecto y de preparación (para avisar de cuándo salir), una estimación de duración, pasos y notas. La medicación tiene un tipo propio que registra la hora de la toma.

## ⚠️ Límite importante: los avisos

Los avisos de KYRO (pantalla, sonido, vibración y notificación) **solo funcionan con la app abierta**. Ninguna app web puede programar alarmas locales fiables con el navegador cerrado, y en iPhone haría falta un servidor de notificaciones.

Para lo que no puedes olvidar, usa **«📲 Al calendario del teléfono»**. Genera un archivo `.ics` con alarmas que tu calendario hará sonar aunque la app esté cerrada. **Haz una prueba** la primera vez: algunos calendarios importan sin alarmas. Los cambios posteriores en KYRO no se pasan solos al calendario.

## Usarla en el teléfono

Está publicada en **https://nicocampino.github.io/ancla/** (GitHub Pages).

- **iPhone:** ábrela en Safari → botón Compartir → «Añadir a pantalla de inicio».
- **Android:** ábrela en Chrome → menú ⋮ → «Instalar app» o «Añadir a pantalla de inicio».

Instalada así, funciona sin conexión y el navegador no borra sus datos por falta de uso.

**Actualizar la web:** cada `git push` a `main` vuelve a publicarla en uno o dos minutos. El teléfono recibe la versión nueva la próxima vez que abra la app con conexión.

## Asistente de voz y privacidad

KYRO interpreta las órdenes **en el propio dispositivo**: no usa ninguna IA externa ni envía tus tareas a un servidor. El paso de voz a texto lo hace el sistema (en iPhone, el dictado de Apple; en Chrome, Google), igual que al dictar en cualquier app. Si el navegador no deja escuchar directamente, el asistente abre un campo de texto y puedes dictar con el micrófono del teclado.

Le hablas en español y **responde en inglés** (frases escritas en KYRO, sin traductor ni conexión). «Respóndeme en español» lo cambia; también en Más → Asistente de voz.

## Manos libres («modo JARVIS»)

Una burbuja encima de la barra de captura enseña si KYRO está en pausa, esperando «Oye KYRO», escuchando, pensando o hablando, con lo último que dijiste, su traducción al inglés y la respuesta. Tocarla empieza o pausa la escucha, o corta a KYRO si está hablando. Al lado, 🔊/🔇 silencia su voz.

- **Al abrir la app** escucha 30 segundos todo lo que dices. Después espera a **«Oye KYRO»** (el dictado lo escribe también «Kiro» o «Kairo»).
- **Cortarle:** di «para» u «Oye KYRO» mientras habla, o toca la burbuja. Lo demás que se oiga mientras habla se ignora, porque suele ser su propia voz.
- **Responder por voz:** «sí», «no» o «el segundo» contestan a lo que pregunta. Lo que no empieza por «recuérdame», «apunta», «tengo»… lo pregunta antes de apuntarlo, para no guardar conversaciones de fondo.
- **Órdenes de la conversación:** «respóndeme en español», «háblame en inglés», «deja de traducir», «duérmete».
- **Traducción al inglés de lo que dices:** con el traductor integrado de Chrome (en el ordenador, sin enviar nada; la primera vez descarga el modelo) o, si no hay, con OpenJarvis en tu Mac (marcada «aprox.»).
- **Conversación libre** (lo que no es de la agenda): la contesta OpenJarvis en tu Mac, en inglés. Sin OpenJarvis, KYRO solo entiende órdenes de la agenda.

| Dónde | Qué funciona |
|---|---|
| **Chrome en Mac/PC** | Escucha al abrir sin tocar (si ya diste permiso al micrófono), «Oye KYRO», cortarle con la voz y traducción integrada. Para que hable, la página necesita antes un toque o una tecla: si no, la burbuja dice «Toca aquí para oír la respuesta». |
| **iPhone / iPad** | Una frase por toque de la burbuja: Apple no deja a las webs empezar a escuchar sin un toque ni mantener el dictado continuo. Después de responder intenta volver a escuchar sola; si el sistema no lo deja, pide otro toque. Sin traducción (Safari no tiene traductor para webs). |
| **Cualquier navegador** | Nada escucha con la app cerrada, en segundo plano o con la pantalla bloqueada: es un límite de los sistemas, no de KYRO. |

Privacidad: mientras escucha, también esperando «Oye KYRO», el audio lo procesa el dictado del sistema (Apple o Google). Si no quieres eso, desactiva «Escuchar al abrir la app» y usa el micrófono con un toque.

## IA local con OpenJarvis (opcional)

[OpenJarvis](https://github.com/open-jarvis/OpenJarvis) (Stanford, Apache 2.0) ejecuta una IA en tu propio ordenador con Ollama. KYRO no copia su código: OpenJarvis está escrito en Python, necesita modelos de varios GB y no funciona dentro de una página web ni en el iPhone. Lo que hace KYRO es **hablar con su servidor local**.

Cómo se usa: cuando las reglas del asistente no entienden una frase, KYRO pide a OpenJarvis que la **reescriba** con palabras que las reglas sí entienden («que no se me olvide pagar la luz antes del viernes» → «recuérdame pagar la luz el viernes»). KYRO calcula las fechas y **enseña lo que haría antes de hacerlo**; nada se guarda sin tu «Sí». Las preguntas se responden directamente. Si OpenJarvis no está en marcha, el asistente sigue como siempre.

Por qué así: con el modelo que cabe en un Mac de 8 GB (`qwen3.5:2b`), dejar que la IA calcule días y horas daba errores en casi todas las frases de prueba, mientras que las reglas acertaban 7 de 8 al instante. Como ayuda para lo que las reglas no entienden sí aporta, aunque tarda de 1 a 10 segundos y a veces se equivoca: por eso pide confirmación.

Ponerlo en marcha en el Mac:

```bash
bash scripts/kyro-openjarvis.sh
```

El script solo escucha en `127.0.0.1:8000`, solo acepta peticiones de KYRO (CORS), exige una clave (se crea la primera vez en `~/.openjarvis/kyro-api-key` y se copia al portapapeles en cada arranque) y usa una configuración propia sin herramientas: el modelo no puede ejecutar órdenes ni leer archivos. Después, en KYRO: **Más → IA local (OpenJarvis)**, pega la clave, marca la casilla, «Guardar» y «Probar conexión». Solo funciona abriendo KYRO en ese mismo ordenador; desde el iPhone haría falta un túnel seguro (por ejemplo Tailscale), que aún no está preparado.

Instalación que se hizo en este Mac: Ollama 0.40.19 en `~/.local/lib/ollama` (sin tocar `/Applications`), OpenJarvis en `~/.openjarvis` con su instalador oficial (`--no-bg-orchestrator --no-analytics`: sin estadísticas ni descargas en segundo plano) y el modelo `qwen3.5:2b` (3,1 GB). Para quitarlo: `jarvis-uninstall`, borrar `~/.local/lib/ollama` y `~/.local/bin/ollama`, y los modelos en `~/.ollama`.

## Motor de voz del Mac: «Hey KYRO» (sobre OpenJarvis)

Además del modo manos libres del navegador, KYRO tiene un motor de voz propio en `voice/` que corre en el Mac aunque la web esté cerrada: se despierta con **«Hey KYRO» / «Oye KYRO»**, transcribe tu español con Whisper en el propio Mac (GPU de Apple), piensa con OpenJarvis y responde con la voz de macOS. Se le corta con «para».

```bash
bash scripts/kyro-voice.sh               # arrancarlo a mano (necesita OpenJarvis en marcha)
bash scripts/kyro-autostart.sh install   # que arranque al iniciar sesión (status / uninstall)
```

En la web, **Más → Asistente de voz → Usar el motor de voz del Mac** hace que la burbuja enseñe su estado (en espera, escuchando con nivel de voz, pensando, hablando), lo que oyó, la traducción y la respuesta, y lo controla. Con la página de KYRO abierta en Chrome en el Mac, las peticiones de agenda que oye el motor («Hey KYRO, recuérdame…», «¿qué tengo mañana?», «borra…» y luego «sí») las ejecuta la app con sus reglas y su conexión con Google, y el motor dice la respuesta. Lo que le pides que recuerde («recuerda que…») se guarda en la memoria de KYRO en OpenJarvis. «Busca…» consulta internet con OpenJarvis y resume solo lo encontrado, con sus fuentes. Con la app cerrada, «¿qué tengo mañana?», «¿tengo correos importantes?» y «busca en mi Drive…» se leen de tu Google con los conectores de OpenJarvis, solo con permisos de lectura (`bash scripts/kyro-google.sh`). Detalles, piezas y límites medidos en [voice/README.md](voice/README.md).

## Google (Calendar, Drive y Gmail)

KYRO se conecta sin servidor: el inicio de sesión de Google devuelve un acceso que se guarda solo en ese dispositivo, dura una hora y se renueva al abrir la app.

| Permiso | Para qué | Tipo |
|---|---|---|
| `calendar.app.created` | Crear y gestionar **solo** el calendario «KYRO» (el que ya existía como «Ancla» se renombra solo) | — |
| `calendar.events.readonly` | Leer tus citas para mostrarlas | sensible |
| `drive.appdata` | Copia en una carpeta oculta que solo ve KYRO | no sensible |
| `gmail.readonly` | Ver correos importantes sin leer (nunca envía ni borra) | restringido |

El proyecto de Google Cloud es `ancla-516216`, en modo **prueba**: solo pueden conectarse los usuarios de prueba añadidos en *Google Auth Platform → Público*. Por el permiso de Gmail, Google muestra «app no verificada». El ID de cliente está en `js/config.js` y es público; el secreto de cliente no se usa.

## Datos

Se guardan en el `localStorage` del navegador, solo en ese dispositivo. Si borras los datos del navegador, se pierden. Usa **Más → Avisos y datos → Guardar copia** con frecuencia.

## Estructura

```
index.html, css/styles.css, sw.js, manifest.webmanifest
js/app.js          navegación, barra de captura, reloj
js/store.js        estado y guardado
js/alarms.js       motor de avisos
js/voice.js        asistente de voz (micrófono, voz, conversación)
js/google.js       conexión con Google: acceso, Calendar, Drive y Gmail
js/lib/            lógica pura y probada: frases, órdenes del asistente, calendario, avisos, .ics
js/views/          pantallas
tests/             pruebas (node --test)
docs/              investigación
```

KYRO es un apoyo y **no sustituye** el diagnóstico ni el tratamiento profesional.
