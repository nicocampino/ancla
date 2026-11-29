// Contenido educativo. Fuentes y matices en docs/INVESTIGACION.md.
import { h } from '../dom.js';

const CARDS = [
  ['Qué es el TDAH', ['Es un trastorno del neurodesarrollo con inatención y/o hiperactividad-impulsividad que interfiere en la vida diaria.', 'Empieza en la infancia y en muchas personas continúa de adultas. En adultos la hiperactividad puede sentirse como inquietud interna.', 'No es pereza ni falta de voluntad. En él influyen muchos factores genéticos y ambientales.']],
  ['Cómo se diagnostica', ['Solo un profesional puede hacerlo. Ningún test o app basta por sí solo.', 'Se revisa la historia desde la infancia, que los síntomas duren, que aparezcan en varios ámbitos y que afecten a tu vida.', 'También se descartan otras causas. La ansiedad, la depresión y los problemas de sueño son frecuentes y pueden coexistir o parecerse.']],
  ['Por qué se olvidan las cosas', ['«Memoria prospectiva» es acordarse de hacer algo más tarde. Lo que más suele fallar es lo que depende de la hora («a las 5 llamo»).', 'Apoyo práctico: convierte la intención en una señal externa, como una alarma, un objeto a la vista o un lugar fijo.', 'Apunta en el momento. «Luego lo apunto» es donde más cosas se pierden.']],
  ['El tiempo se percibe distinto', ['Muchos estudios encuentran dificultades para estimar y medir el tiempo.', 'Ayuda hacerlo visible: temporizador, hora de salida calculada y comparar lo que creías con lo que tardaste.']],
  ['Planes «si… entonces»', ['Decidir de antemano la situación y la acción: «Cuando llegue a casa, dejo las llaves en el cuenco».', 'Hay buena evidencia general y estudios prometedores, sobre todo pequeños y en niños con TDAH.']],
  ['Qué tratamientos tienen apoyo', ['Existen medicamentos eficaces. Su elección, dosis y seguimiento son cosa de tu médico: nunca los cambies por tu cuenta.', 'La terapia cognitivo-conductual adaptada al TDAH en adultos muestra beneficios, sobre todo al practicar organización y planificación.', 'Esta app es un apoyo y no sustituye ninguno de esos tratamientos.']],
  ['Sueño y bienestar', ['Los problemas de sueño y el horario retrasado son frecuentes. Cuéntaselo a tu profesional.', 'Una rutina de noche y horarios regulares son un buen punto de partida. El ejercicio es saludable, aunque su efecto sobre el TDAH adulto está menos estudiado.', 'Las dificultades para regular emociones también son habituales. Mereces apoyo con ellas.']],
  ['Cuando el sistema se cae', ['Pasará. Dejar de usarlo unos días no es un fracaso.', 'Para volver: abre «Hoy», manda lo viejo a «Algún día» y elige una sola cosa. Por eso Ancla no tiene rachas que perder.']],
];

export function renderGuide() {
  return [
    h('h1', null, 'Guía sobre el TDAH'),
    h('p', { class: 'warn' }, 'Información general, no un diagnóstico ni consejo médico. Si piensas en hacerte daño o estás en peligro, llama ya al número de emergencias de tu país o acude a urgencias.'),
    CARDS.map(([title, lines]) => h('details', { class: 'card' }, h('summary', null, title), h('ul', null, lines.map((l) => h('li', null, l))))),
  ];
}
