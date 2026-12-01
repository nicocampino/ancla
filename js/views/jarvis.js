// Más → IA local (OpenJarvis): ajustes y prueba de conexión.
import { h, button, field, toast } from '../dom.js';
import { jarvisSettings, saveJarvisSettings, checkJarvis } from '../jarvis.js';

const back = () => h('p', null, h('a', { href: '#/mas' }, '← Más'));

export function renderJarvis() {
  const s = jarvisSettings();
  const enabled = h('input', { type: 'checkbox', checked: s.enabled });
  const url = h('input', { type: 'url', value: s.url, inputmode: 'url', autocomplete: 'off', spellcheck: 'false' });
  const model = h('input', { value: s.model, autocomplete: 'off', spellcheck: 'false' });
  const key = h('input', { type: 'password', value: s.key, autocomplete: 'off', spellcheck: 'false', placeholder: 'Pégala aquí' });
  const result = h('p', { class: 'hint', role: 'status' });
  const read = () => ({ enabled: enabled.checked, url: url.value, model: model.value, key: key.value });

  const save = () => {
    const saved = saveJarvisSettings(read());
    url.value = saved.url;
    model.value = saved.model;
    toast(saved.enabled ? 'Guardado. El asistente pedirá ayuda a OpenJarvis cuando no entienda algo.' : 'Guardado. OpenJarvis está desactivado.');
  };
  const test = async () => {
    result.textContent = 'Probando…';
    try {
      result.textContent = await checkJarvis(read());
    } catch (error) {
      result.textContent = error.message;
    }
  };

  return [
    back(),
    h('h1', null, 'IA local (OpenJarvis)'),
    h('p', null, 'Cuando el asistente no entiende una frase, puede pedir ayuda a OpenJarvis, una IA que funciona en tu propio ordenador. Antes de hacer nada, te enseña lo que entendió y te pregunta.'),
    h('div', { class: 'warn' },
      h('p', null, 'Solo funciona si abres KYRO en el mismo ordenador donde está OpenJarvis, y con él en marcha. Desde el iPhone todavía no llega.'),
      h('p', null, 'El modelo pequeño se equivoca a veces con días y horas: revisa siempre lo que propone.')),
    h('label', { class: 'chip-check feature' }, enabled, 'Usar OpenJarvis cuando el asistente no entienda algo'),
    field('Dirección', url, 'Normalmente http://127.0.0.1:8000.'),
    field('Modelo', model, 'El que tengas descargado en Ollama, por ejemplo qwen3.5:2b.'),
    field('Clave', key, 'Se guarda solo en este navegador. Al arrancar OpenJarvis con el script de KYRO se copia sola al portapapeles.'),
    h('div', { class: 'row actions' }, button('Guardar', save, 'primary'), button('Probar conexión', test)),
    result,
    h('details', null,
      h('summary', null, 'Cómo ponerlo en marcha'),
      h('ol', { class: 'steps-help' },
        h('li', null, 'En el Mac, abre Terminal y escribe: ', h('code', null, 'bash ~/m1/scripts/kyro-openjarvis.sh')),
        h('li', null, 'Deja esa ventana abierta mientras lo uses. Para pararlo, pulsa Ctrl+C.'),
        h('li', null, 'Vuelve aquí, pega la clave, marca la casilla y pulsa «Guardar» y «Probar conexión».'))),
    h('p', { class: 'hint' }, 'Tus frases van solo a tu ordenador: OpenJarvis funciona sin internet y sin enviar nada fuera. Está configurado sin herramientas, así que no puede ejecutar órdenes ni leer archivos.'),
  ];
}
