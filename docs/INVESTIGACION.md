# Investigación: TDAH, memoria y organización

Resumen de lo que dice la evidencia y de cómo se traduce en cada función de KYRO (antes Ancla).
**No es consejo médico.** Las fuentes están al final. Cuando la evidencia es débil, se indica.

## 1. Qué es el TDAH (lo esencial)

- Trastorno del neurodesarrollo con inatención y/o hiperactividad-impulsividad que **interfiere en la vida diaria**. Según el consenso internacional de la World Federation of ADHD (208 conclusiones basadas en metaanálisis y grandes registros), afecta a cerca del **5,9 % de los jóvenes y el 2,5 % de los adultos**. Lo causan sobre todo muchos factores genéticos y ambientales combinados. Sin tratamiento, se asocia a muchos resultados adversos.
- **Diagnóstico** (criterios DSM-5 resumidos por los CDC): en adultos (17+ años) hacen falta 5 o más síntomas de inatención y/o de hiperactividad-impulsividad, durante al menos 6 meses, en 2 o más ámbitos y con un deterioro claro del funcionamiento. Los síntomas deben venir de la infancia (DSM-5 fijó la edad de inicio antes de los 12 años). **Ninguna prueba aislada lo confirma.** Lo diagnostica un profesional tras descartar otras causas.
- En adultos la hiperactividad puede sentirse como **inquietud interna**. Los problemas más mencionados son los de **atención, organización y memoria**.
- **Comorbilidades frecuentes**: cerca del 70 % de los adultos con TDAH tiene otro trastorno. Los más comunes son la ansiedad y la depresión, seguidos del consumo de sustancias. Las mujeres suelen estar infradiagnosticadas: presentan más inatención y síntomas internos y compensan durante años.
- **Sueño**: son frecuentes el insomnio y el ritmo de sueño retrasado. La **desregulación emocional** también es un rasgo frecuente.

## 2. Las dificultades que la app intenta compensar

| Dificultad | Evidencia | Qué hace KYRO |
|---|---|---|
| **Memoria prospectiva** (acordarse de hacer algo después) | Fallos **consistentes** en lo que depende de la hora («a las 5 llamo»). Lo que depende de un suceso falla menos si exige poco control ejecutivo. En adultos el fallo parece venir sobre todo de la **planificación**. | Convierte cada intención en una **señal externa con hora**: alarma en pantalla, sonido, vibración y notificación. Añade **exportación al calendario del teléfono** para cuando la app esté cerrada. |
| **Percepción del tiempo** | Metaanálisis: déficits amplios de temporización en el TDAH. En adultos no se explican solo por la memoria de trabajo. | **Tiempo visible**: reloj grande, cuenta atrás a lo siguiente, disco que se vacía en Enfoque y avisos de **cuándo prepararse y cuándo salir** (trayecto + preparación). |
| **Estimar duraciones** | Relacionado con lo anterior. | Enfoque registra lo que **calculaste** frente a lo que **tardaste** y, con 3 o más registros, te dice cuánto sueles desviarte. |
| **Pasar de la intención a la acción** | Planes «si… entonces» (implementation intentions): metaanálisis general con d = 0,65 (94 estudios, más de 8000 personas). En niños con TDAH mejoran la inhibición, la flexibilidad y la espera. Son estudios **pequeños y de laboratorio**. | Pantalla de **planes «si… entonces»**. Cada tarea puede tener **pasos**, con el primero muy pequeño, y la app enseña solo el siguiente. |
| **Bloqueo al empezar** | La terapia cognitivo-conductual (TCC) incluye dividir tareas y empezar pequeño. | Botón **«Estoy bloqueado»**: elige una sola cosa, propone el primer gesto y lanza 5 minutos. |
| **Distracción** | Las interrupciones del móvil aumentan la inatención incluso en población general (Kushlev 2016, muestra no clínica). | **Aparcar** ideas sin salir de Enfoque. Avisos agrupados: uno por elemento, no varios a la vez. |
| **Sobrecarga** | Las personas adultas con TDAH piden apps sin densidad excesiva y con buena navegación. | Vista **Hoy** con solo **3 prioridades**. Lo atrasado y lo hecho se pliegan. Las rutinas avanzan paso a paso. |

## 3. Qué tratamientos tienen apoyo

- **NICE NG87** (Reino Unido): en adultos, implantar y revisar **modificaciones del entorno** de forma sistemática. Ofrecer medicación si persiste un deterioro importante. Considerar un tratamiento no farmacológico, como mínimo una intervención psicológica estructurada, si no se quiere medicación, si no funciona o como complemento. Subraya la importancia de la **estructura diaria**.
- **TCC para adultos**: los metaanálisis muestran mejoras moderadas o grandes frente a lista de espera y pequeñas o moderadas frente a controles activos. El ingrediente clave parece ser **aprender y practicar estrategias compensatorias concretas** (agenda, listas, dividir tareas). La «terapia metacognitiva» de Solanto se centra en la gestión del tiempo, la organización y la planificación, y su ensayo con 88 adultos fue positivo.
- **Medicación**: eficaz. La deciden y ajustan los profesionales. La app solo **registra la toma** para evitar dudas («¿ya la tomé?») y pide confirmación antes de borrar ese registro.

KYRO es **una modificación del entorno y una herramienta para practicar estrategias de TCC**. No es un tratamiento.

## 4. Decisiones de diseño (y por qué)

1. **Captura en un segundo**: la barra de abajo está en todas las pantallas y entiende español natural («mañana a las 10», «cada martes», «en 20 minutos»). Siempre **muestra lo que entendió antes de guardar** y permite desactivar la detección de fechas. Así no se pierde lo que se apunta en el momento.
2. **Sin rachas ni castigos**: lo que no se hizo pasa a «Quedó pendiente», con botones para moverlo a hoy, mañana o algún día. Las apps de salud mental con juegos no son más eficaces que las que no los tienen, y perder una racha puede causar abandono.
3. **Avisos que insisten pero no acosan**: la ventana de aviso no se cierra con Escape, suena hasta 5 veces y luego se queda en silencio, visible. Permite posponer 5 o 15 minutos.
4. **Honestidad técnica**: una app web **no puede garantizar avisos con la app cerrada**. Las «Notification Triggers» nunca se publicaron y en iOS hace falta un servidor de notificaciones. Por eso la app lo dice claramente y **exporta un .ics con alarmas** al calendario del teléfono.
5. **Privacidad**: sin cuenta, sin servidor y sin analítica. Los datos se quedan en el navegador. Hay copia de seguridad en JSON y la pantalla «¿Dónde lo dejé?» advierte de no anotar contraseñas.
6. **Revisión semanal**: un ritual guiado para vaciar la cabeza, ordenar lo que no tiene fecha y mirar la semana. Viene de los programas de TCC.

## 5. Lo que **no** está bien demostrado

- **Body doubling** (trabajar acompañado): no hay ensayos controlados en adultos y los pocos estudios dan resultados mixtos. Solo aparece como sugerencia opcional en «Estoy bloqueado».
- **Ejercicio**: es saludable, pero hay poca evidencia específica en adultos con TDAH.
- **Apps para el TDAH en general**: la calidad media es baja (2 de 6 rasgos de «tecnología positiva») y faltan ensayos de eficacia. Hay que evaluar KYRO con su uso real.

## Fuentes

- Faraone et al. (2021). *The World Federation of ADHD International Consensus Statement: 208 evidence-based conclusions.* https://pmc.ncbi.nlm.nih.gov/articles/8328933/
- NICE NG87, *ADHD: diagnosis and management* (página no accesible para lectura automática, se resume la guía rápida). https://www.nice.org.uk/guidance/ng87 · https://www.nursinginpractice.com/wp-content/uploads/2020/04/NG87_ADHD.pdf
- CDC, *Diagnosing ADHD*. https://www.cdc.gov/adhd/diagnosis/index.html · *ADHD in adults*. https://cdc.gov/adhd/es/about/adhd-in-adults.html
- Universidad Complutense, *Guía TDA-H en adultos*. https://www.ucm.es/data/cont/docs/1376-2020-11-11-Guía%20TDA-H%20en%20Adultos%20A5.pdf
- Memoria prospectiva y TDAH. https://link.springer.com/article/10.1007/s12402-018-0273-x · https://pubmed.ncbi.nlm.nih.gov/23484020/
- Percepción del tiempo en el TDAH adulto. https://www.ncbi.nlm.nih.gov/pmc/articles/PMC9962130/ · https://eprints.soton.ac.uk/456003
- Planes «si… entonces» (Gawrilow, Gollwitzer, Oettingen). https://www.socmot.uni-konstanz.de/publications/implementation-intentions-facilitate-response-inhibition-adhd-children
- TCC en el TDAH adulto, metaanálisis. https://pubmed.ncbi.nlm.nih.gov/28504540/ · https://pubmed.ncbi.nlm.nih.gov/29566425/ · Solanto 2010: https://pubmed.ncbi.nlm.nih.gov/20231319/
- Comorbilidades y sexo. https://eprints.soton.ac.uk/482003/ · https://pmc.ncbi.nlm.nih.gov/articles/PMC4195639
- Sueño y ritmo circadiano. https://pubmed.ncbi.nlm.nih.gov/24117273/ · https://www.ncbi.nlm.nih.gov/pmc/articles/PMC12728042/
- Apps para el TDAH: calidad y necesidades. https://pmc.ncbi.nlm.nih.gov/articles/PMC12854323/ · https://www.sciencedirect.com/science/article/pii/S2214782925000089
- Juegos en apps de salud mental (depresión). https://www.ncbi.nlm.nih.gov/pmc/articles/PMC8669581/
- Notificaciones y atención (Kushlev 2016). https://news.virginia.edu/node/213646
- Body doubling. https://arxiv.org/html/2509.12153v1 · https://www.npr.org/2024/07/25/nx-s1-4860330/come-study-with-me-how-virtual-buddy-might-help-you-get-things-done
- Límites de las notificaciones web. https://developer.apple.com/forums/thread/735402
