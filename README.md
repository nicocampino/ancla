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
| **Hoy** | Reloj, cuenta atrás a lo siguiente («Prepárate en…», «Sal en…»), 3 prioridades, lo atrasado sin culpa, rutinas y botón «Estoy bloqueado». |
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
