# Ancla ⚓

App web para **no olvidar** y **organizar el día** con TDAH. Funciona en el navegador y se puede instalar en el teléfono. No tiene cuenta, servidor de datos ni dependencias.

La base científica de cada función está en [docs/INVESTIGACION.md](docs/INVESTIGACION.md).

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
| **Agenda** | Próximos 30 días, bandeja sin fecha, búsqueda y exportación al calendario. |
| **Rutinas** | Mañana, noche, reinicio de 10 minutos o tus propias rutinas, con avisos y un modo paso a paso que enseña una sola cosa. |
| **Enfoque** | Temporizador visual, campo para aparcar distracciones y comparación de lo calculado con lo real. |
| **Asistente de voz** (🎙️ en la barra) | Habla para apuntar, mover, posponer, cambiar avisos, trayecto y preparación, marcar como hecho, borrar (con confirmación) o preguntar «¿qué tengo mañana?». Responde en voz alta y cada cambio se puede deshacer. |
| **Más** | Listas antes de salir, «¿Dónde lo dejé?», planes «si… entonces», revisión semanal, guía sobre el TDAH, avisos y copias de seguridad. |

Cada tarea admite repetición, avisos previos, minutos de trayecto y de preparación (para avisar de cuándo salir), una estimación de duración, pasos y notas. La medicación tiene un tipo propio que registra la hora de la toma.

## ⚠️ Límite importante: los avisos

Los avisos de Ancla (pantalla, sonido, vibración y notificación) **solo funcionan con la app abierta**. Ninguna app web puede programar alarmas locales fiables con el navegador cerrado, y en iPhone haría falta un servidor de notificaciones.

Para lo que no puedes olvidar, usa **«📲 Al calendario del teléfono»**. Genera un archivo `.ics` con alarmas que tu calendario hará sonar aunque Ancla esté cerrada. **Haz una prueba** la primera vez: algunos calendarios importan sin alarmas. Los cambios posteriores en Ancla no se pasan solos al calendario.

## Usarla en el teléfono

Está publicada en **https://nicocampino.github.io/ancla/** (GitHub Pages).

- **iPhone:** ábrela en Safari → botón Compartir → «Añadir a pantalla de inicio».
- **Android:** ábrela en Chrome → menú ⋮ → «Instalar app» o «Añadir a pantalla de inicio».

Instalada así, funciona sin conexión y el navegador no borra sus datos por falta de uso.

**Actualizar la web:** cada `git push` a `main` vuelve a publicarla en uno o dos minutos. El teléfono recibe la versión nueva la próxima vez que abra la app con conexión.

## Asistente de voz y privacidad

Ancla interpreta las órdenes **en el propio dispositivo**: no usa ninguna IA externa ni envía tus tareas a un servidor. El paso de voz a texto lo hace el sistema (en iPhone, el dictado de Apple; en Chrome, Google), igual que al dictar en cualquier app. Si el navegador no deja escuchar directamente, el asistente abre un campo de texto y puedes dictar con el micrófono del teclado.

## Datos

Se guardan en el `localStorage` del navegador, solo en ese dispositivo. Si borras los datos del navegador, se pierden. Usa **Más → Avisos y datos → Guardar copia** con frecuencia.

## Estructura

```
index.html, css/styles.css, sw.js, manifest.webmanifest
js/app.js          navegación, barra de captura, reloj
js/store.js        estado y guardado
js/alarms.js       motor de avisos
js/voice.js        asistente de voz (micrófono, voz, conversación)
js/lib/            lógica pura y probada: frases, órdenes del asistente, calendario, avisos, .ics
js/views/          pantallas
tests/             pruebas (node --test)
docs/              investigación
```

Ancla es un apoyo y **no sustituye** el diagnóstico ni el tratamiento profesional.
