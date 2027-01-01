# Quiniela Lab

Web local (sin dependencias, sin cuentas y sin servicios en la nube) para analizar quinielas ya jugadas,
detectar qué equipos fallan más y **mejorar tu probabilidad de acertar los 15**.

## Cómo abrirla

- Doble clic en `index.html`, o
- `npm start` y abre <http://localhost:5173>

Todo se calcula en tu navegador. Con `npm start`, las jornadas y quinielas se guardan además en
`datos/estado.json`, en tu propio equipo; así siguen ahí aunque reinicies el navegador o el servidor.
Sin servidor, queda la copia del `localStorage`.

## Dónde se guardan tus datos

- **Con `npm start`**: el servidor guarda el estado en `datos/estado.json` y lo recupera al arrancar.
  El archivo no se sirve por HTTP, no se sube a ninguna parte y puedes copiarlo como respaldo.
- **Abriendo `index.html` directamente**: solo se usa el `localStorage` de ese navegador.
- Si el servidor no responde, la app sigue funcionando con la copia del navegador y la vuelve a subir
  en el siguiente guardado o al volver a abrir. Al arrancar gana el estado más reciente.

## Qué hace

### 1 · Jornadas
Carga resultados ya jugados:

- **A mano**: botón «Añadir una jornada» (15 partidos). Si dejas el signo vacío, el partido queda
  pendiente: sirve para preparar la jornada de la semana que viene.
- **CSV** (columnas, con o sin cabecera, separador `,` o `;`):

  ```
  jornada,fecha,local,visitante,signo,goles_local,goles_visitante
  13,2026-11-08,Real Madrid,Getafe,1,3,0
  ```

  Los dos últimos campos son opcionales; si los pones, el modelo de fuerza de los equipos mejora.
- **JSON**: `{ "jornadas": [ { "numero": 13, "fecha": "2026-11-08", "partidos": [...] } ] }`
- **Datos de ejemplo**: 9 jornadas simuladas (8 jugadas + 1 pendiente, 30 equipos). Son datos
  **inventados** para que puedas probar la app: no son resultados reales.

### Sincronización automática

El botón «Sincronizar» de la pestaña Jornadas descarga las jornadas ya jugadas. Necesita el
servidor local (`npm start`), no vale abrir el archivo directamente. El rango no se escribe a mano:
sale siempre **de la jornada 1 a la próxima que se juega** (o la que se está jugando), que la app
deduce de tus jornadas —la primera con equipos y algún partido sin signo; si todas están completas,
la siguiente— y, si no tienes ninguna cargada, de la última copia sincronizada. La cadena es redundante
y cae sola al siguiente eslabón:

1. **Loterías API** (boleto oficial, JSON) si hay `LOTERIAS_API_KEY` en `.env`.
2. **quiniela15.com** — web pública sin clave: `https://www.quiniela15.com/resultados-quiniela/{jornada}`.
3. **Caché local** en `datos/cache/ultima-sincronizacion.json`: si las dos fuentes fallan, se
   recupera la última copia buena.

La clave nunca llega al navegador: la usa el servidor local. El informe indica qué fuente
respondió y por qué falló la otra.

Copia `.env.example` a `.env` para configurar la clave y la fuente web. Notas:

- SELAE responde **403** a las peticiones automáticas (protección Akamai), por eso la fuente web
  es quiniela15.
- quiniela15 no publica la fecha de la jornada: esas jornadas se guardan sin fecha y se ordenan
  por número.
- Una jornada con menos de 10 resultados reales **no se importa** (así no se cuelan pronósticos
  como si fueran resultados). Si tiene 10 o más, las casillas sin jugar quedan pendientes.
- Al sincronizar, una jornada con el mismo número se **sustituye** (así los datos reales mandan
  sobre los de ejemplo).

### 2 · Equipos
Tabla con la fuerza de cada equipo y dos métricas propias de quiniela:

- **Favorito**: el equipo al que el modelo da más probabilidad de ganar, cuando esa victoria es
  el signo más probable del partido.
- **% fallo como favorito**: cuántas veces, siendo favorito, no ganó. Los equipos con este
  porcentaje alto son malos fijos.
- **Rompequinielas**: victorias sin ser favorito. Estos son los que revientan las quinielas
  de todo el mundo.
- **Riesgo**: mezcla de las dos (0,7 × fallo como favorito + 0,3 × rompequinielas).

### 3 · Mis quinielas
Rellenas la jornada tal como la jugaste (puedes marcar varios signos por casilla: doble o triple).
La app compara con el resultado real y te dice:

- aciertos, fallos, columnas jugadas y coste (0,75 € por columna; sin Elige 8, mínimo de dos apuestas: 1,50 €),
- **tu mayor debilidad**: empate infravalorado, falta de cobertura de sorpresas, exceso de
  confianza en los fijos, sesgo hacia el 1, o una posición donde fallas siempre,
- cobertura por signo: qué porcentaje de tus casillas son 1, X y 2 frente a lo que pasa de verdad
  en los resultados.

### 4 · Métodos y optimizador
- **Optimizador**: eliges una jornada futura y un presupuesto: un máximo en euros o, si lo dejas
  vacío, un número de columnas. Con un máximo en euros el optimizador elige cuántas columnas caben
  y se queda con la opción de más P(15) que no pase del total; si empatan, la de más P(8), y si
  también empatan, la más barata. Decide qué casillas doblar o triplicar para maximizar P(15)
  exactamente (programación dinámica, no a ojo) y te muestra P(15), P(14+), P(13+) y P(12+).
- **Presupuesto máximo con Elige 8 y empates**: con un máximo en euros, el Elige 8 (0,50 € por
  combinación de los 8, con la estrategia «más probabilidad», «lo más barato» o «lo mejor que
  quepa») entra en el mismo máximo y «Ajustar empates» se aplica a cada opción antes de comparar
  su P(15); el ajuste no cambia el coste. «Lo mejor que quepa» elige los 8 partidos que dan más
  P(8) con las combinaciones que deja el presupuesto después de las columnas (por ejemplo, un
  doble dentro del 8 y otro fuera). Sin máximo en euros, el campo Columnas y los presets funcionan
  como antes, el Elige 8 se muestra aparte y «Lo mejor que quepa» actúa como «más probabilidad».
- **Dobles y triples**: el desplegable «Dobles y triples» permite «Todo», «Sin dobles» (solo fijos
  y triples) o «Sin triples» (solo fijos y dobles). Se aplica en los dos modos (presupuesto en
  euros o Columnas) y también a los signos del Elige 8.
- **Guardar pronóstico y revisarlo después**: cuando una jornada futura tiene la Fase 2 preparada
  con al menos una respuesta válida, el botón «Guardar pronóstico» de la tarjeta de Fase 2 guarda
  en este navegador (`quinielaLab.pronosticos`) una foto fija: el signo más probable de los 14
  partidos y el marcador del pleno, con Fase 2 y sin ella (Elo base), sin dobles ni ajuste de
  empates, y el detalle de fichas y contexto aplicados. En «Métodos», la tarjeta «Pronósticos guardados y Fase 2» muestra cada
  pronóstico: pendiente mientras la jornada no tiene resultados y, cuando la jornada acaba (o se
  cargan sus resultados), los aciertos del signo más probable con Fase 2 y sin Fase 2, si acertó el
  pleno, cuántos partidos ajustó la Fase 2 y, partido a partido, si las fichas y el contexto
  ayudaron (acertó con Fase 2 y fallaba sin ella) o perjudicaron (al revés), con los futbolistas,
  estados y motivos de contexto que se aplicaron. Cada pronóstico se puede borrar y no entra en
  `datos/estado.json`.
- **Guardar en PDF**: el botón «Guardar en PDF» de la tarjeta del optimizador abre una vista previa
  con el resultado (signos, probabilidades, coste, Elige 8 y ajuste de empates, sin el plan de
  mitigación) y una sección
  «Partidos · detalle Fase 2 («ver más»)» con cada partido (del 1 al 14 y el pleno al 15): su
  resultado (signos 1X2 o marcador del pleno), si entra o no en el Elige 8 y el detalle de Fase 2
  (lo mismo que el «ver más»: Elo base, fichas, contexto con sus motivos, Elo en el partido,
  probabilidades antes → después y fuentes con su URL; en el pleno, goles esperados). Desde la vista
  previa, «Imprimir / Guardar en PDF» abre el diálogo del navegador para guardarlo como PDF o
  imprimirlo. No usa dependencias: el PDF lo genera el navegador.
- **Ajuste de empates (opcional)**: con «Ajustar empates al X %» el optimizador calcula igual que
  siempre y después cambia casillas simples por la X más cercana al favorito hasta cubrir ese
  porcentaje sobre las 14 casillas. No toca dobles ni triples ni añade columnas, y la P(15) se
  recalcula con los signos realmente elegidos. Es una preferencia de cobertura, no una mejora de
  P(15): el boleto sin ajuste sigue siendo el más probable.
- **Métodos**: recomendaciones concretas con los números de tus datos.
- **Capa externa · Fase 2**: en «Métodos» puedes generar cuatro prompts para pegar en Claude, uno
  por bloque de 3 o 4 partidos. Los prompts sirven para equipos masculinos y femeninos y piden el
  nombre en el campo `futbolista`. La app valida el JSON que devuelve cada bloque (jornada, partido,
  equipo, estado, URL y fecha), muestra una tabla de fichas con filtro de verificadas y candidatas,
  y guarda prompts y respuestas solo en este navegador (clave `quinielaLab.fase2`). «Exportar
  Fase 2» descarga un JSON con la jornada, los prompts, tus respuestas y las fichas; «Importar
  Fase 2» lo vuelve a cargar en este navegador o en otro. Al importar, la jornada se busca por
  número si el id del archivo no existe en este navegador.

  Las fichas válidas ajustan el Elo del equipo en la jornada futura: una **baja** o una **sanción**
  restan 40 puntos, una **selección** 30 y una **duda** 15; «alta» no suma. Una ficha **verificada**
  cuenta entera y una **candidata** la mitad. El ajuste se limita a 120 puntos por equipo y partido.
  Se aplica al pulsar «Calcular», en «Analizar mi quiniela» y al pulsar «Guardar pronóstico». El pleno al 15 también recibe este
  ajuste: cada 40 puntos restan un 10 % a los goles esperados del equipo, y al rival le suman la
  mitad. Los cuatro bloques cubren los 15 partidos (4, 4, 4 y 3), así que el pleno también lleva
  fichas.

  Los prompts también piden el **contexto de cada equipo** (`equipos` en el JSON): el porcentaje de
  victorias en la condición de ese partido (en casa si es el local, fuera si es el visitante, con las
  cifras en que se basa: la liga del equipo, o partidos oficiales si es una selección) y las
  otras competiciones oficiales con la fecha del último partido jugado y del próximo ya programado:
  Champions League (masculina o femenina), Europa League, Conference League, Copa del Rey, Copa de
  la Reina y Supercopa. Si el partido de la jornada es europeo, también cuenta la liga nacional.
  El prompt pide que cada `fuente` sea la página de las estadísticas o el calendario de ese equipo
  (no previas, pronósticos ni cuotas) y que no se repita la URL de los dos equipos salvo que la
  página tenga los datos de los dos. Marca los nombres con «(F)» o «Femenino» y toma como
  referencia los 7 días alrededor del cierre. Ese contexto pesa unos pocos puntos de Elo en el
  pronóstico y en el pleno:
  - **% de victorias en la condición del partido:** +2 de Elo por cada 10 puntos por encima del 50 %
    y −2 por cada 10 por debajo; tope ±10 y solo desde 5 partidos.
  - **Otras competiciones:** −5 de Elo por cada competición con un partido a 7 días o menos de la
    fecha de cierre (o de hoy si no hay cierre); tope −10. La misma competición cuenta una vez.

  El contexto total de un equipo queda entre +10 y −15 de Elo. Se suma a las fichas en el mismo
  ajuste: sin fichas ni contexto, las probabilidades son las de antes.

  Debajo de los prompts hay una tarjeta por partido (bloque **Contexto y bajas por equipo**) con
  los dos equipos: en cada uno ves el porcentaje de victorias en casa o fuera, las otras
  competiciones con sus fechas, la fuente y los puntos de Elo del contexto; y debajo, sus bajas
  (nombre, estado, confianza y si está verificada) con los puntos de Elo que restan. El nombre de
  cada futbolista, el porcentaje de victorias y el enlace «ver fuente» llevan a la fuente
  correspondiente; si el calendario de otras competiciones tiene otra página, hay un enlace
  «calendario» aparte (`fuente_calendario`). El validador avisa si los dos equipos de un partido
  traen la misma URL. Los filtros Todas / Verificadas / Candidatas cambian la lista de bajas.

  La tabla del optimizador tiene una columna **Fase 2** que dice, partido a partido, qué equipo
  baja, cuántos puntos pierde y cómo cambia su probabilidad (por ejemplo «Levante −40 · 1 39 % →
  35 %»). Si el contexto cambia el Elo, la celda lo añade (por ejemplo «Málaga −40 · contexto +4 ·
  1 39 % → 36 %»). Si el signo más probable cambia, lo marca con «cambia el signo». Cada celda con
  ajuste tiene un botón **ver más** que abre un popup flotante (no cambia la tabla) con el cálculo:
  Elo base de cada equipo, lo que restan las
  fichas (con el futbolista, su estado y si es verificada o candidata), lo que suma o resta el
  contexto con sus motivos, el Elo con el que sale el equipo en el partido y las probabilidades
  1 · X · 2 de antes y después. El popup se cierra al pulsar fuera, con Escape o al pulsar otra vez el
  botón. El nombre de cada futbolista y cada motivo del contexto son enlaces a su fuente. El pleno
  muestra su propia línea con los goles esperados antes y después.

## El modelo

1. Cada equipo tiene una puntuación Elo que empieza en 1500 y se actualiza después de cada
   partido (`K = 26`, la diferencia de goles amplifica el cambio).
2. Jugar en casa suma 90 puntos de Elo.
3. La diferencia de Elo se convierte en probabilidades: victoria/empate/derrota. El empate se
   modela con una campana que es máxima (~30%) cuando los equipos están igualados y cae rápido
   cuando hay diferencia.
4. Las probabilidades de cada partido se calculan **antes** de conocer su resultado, así que el
   análisis de "sorpresas" no hace trampas.

## Límites (importante)

- Con pocas jornadas el Elo está frío: a partir de 5-6 jornadas empieza a ser útil.
- El modelo solo usa los datos que le das: no sabe de lesiones, sanciones, calendario europeo ni
  motivación. Si añades jornadas, se recalcula todo.
- Acertar 15 sigue siendo improbable: una columna perfecta suele estar entre 1 de 10.000 y
  1 de 100.000. La app te ayuda a elegir mejor, no a ganar seguro.
- El precio de 0,75 €/columna y el mínimo de dos apuestas sin Elige 8 (1,50 €) están en `js/analisis.js` (`CONFIG.PRECIO_COLUMNA` y `CONFIG.MINIMO_COLUMNAS`).
- La sincronización depende de una web de terceros: si cambian su HTML, habrá que ajustar
  `interpretarQuiniela15` en `sincronizacion/proveedores.js` (los tests avisan).

## Estructura

```
index.html                     interfaz
css/estilos.css                estilos
js/analisis.js                 motor: Elo, probabilidades, diagnóstico, optimizador
js/app.js                      interfaz, almacenamiento local y sincronización
js/ejemplo.js                  datos de ejemplo (generados)
datos/ejemplo.json             los mismos datos en JSON
sincronizacion/proveedores.js  fuentes de resultados, caché y cadena de respaldo
scripts/generar-ejemplo.mjs    regenera los datos de ejemplo
tests/analisis.test.js         tests del motor
tests/sincronizacion.test.js   tests de las fuentes (con servidores simulados)
servidor.js                    servidor local: app + /api/estado + /api/sincronizar
.env.example                   plantilla de configuración (copiar a .env)
```

## Tests

```
npm test
```

## El pleno al 15 (casilla 15)

Las casillas 1 a 14 se juegan con signos (1, X o 2) y admiten dobles y triples. La casilla 15 es el
**Pleno al 15**: hay que acertar el **marcador del boleto**, no el signo.

- En el boleto cada equipo solo admite **0, 1, 2 y M**, donde **M significa 3 o más goles**. La app
  acepta `M-1` al pegar el boleto y, si escribes `4-1`, lo guarda y lo muestra como `M-1`.
- En «Mis quinielas» la casilla 15 se rellena con dos campos de 0/1/2/M (local y visitante), no con botones 1X2.
- El pleno suma un acierto si el marcador del boleto coincide: `M-1` acierta un 3-1, un 4-1 o un 5-1.
  Si aciertas el signo pero no el marcador, la app lo marca como «signo sí» y no cuenta.
- El pleno **no multiplica columnas** (es un único marcador por boleto): el coste sigue siendo el de los
  dobles y triples de las casillas 1-14.
- El optimizador propone la casilla del boleto más probable con un Poisson (fuerza ofensiva y defensiva
  de cada equipo, suavizada hacia la media de la liga, más ventaja de campo). La probabilidad de esa
  casilla suma todos los marcadores que cubre la M (3, 4, 5 y 6 goles) y entra así en P(15).
- El diagnóstico analiza el pleno aparte: marcadores exactos frente a intentos y cuántas veces tenías
  el signo aunque fallara el resultado.

## Perfil por equipo y plan de mitigación

Además del diagnóstico por signos, la app juzga a cada equipo con sus propios números:

- **Veredicto por equipo**: con al menos 3 partidos como favorito, cada equipo es «problemático»
  (no ganó como favorito el 60% o más), «irregular» (40-60%) o «fiable» (menos del 40%). Debajo de
  3 partidos queda como «sin historial» y no se usa para aconsejar. Esto sale de los resultados de
  las jornadas cargadas, no de tus boletos.
- **Mitigación por equipo**: «no lo pongas fijo, ponle doble», «fijo solo si el modelo pasa del 60%»
  o «puede ir fijo con tranquilidad», siempre con el dato que lo justifica.
- **Plan de mitigación por partido**: al calcular la quiniela óptima, cada casilla lleva su motivo.
  Los dobles dicen a quién cubren («Valencia no ganó en 5 de 5 como favorito»), los fijos fiables se marcan
  como «fijo con respaldo» y los fijos en equipos que fallan salen como «fijo arriesgado», con el
  aviso de que ese es el siguiente doble si sobra presupuesto.
- **Ranking como favorito**: tabla completa ordenada de peor a mejor, con puesto, partidos como
  favorito, aciertos, fallos, % de fallo, % de acierto y etiqueta. Arriba queda el que más falla y
  abajo el que menos. Los extremos se destacan aparte: «Nunca falla» (ganó todos como favorito) y
  «Nunca acierta» (no ganó ninguno), con el número de equipos que cumplen cada caso.

## Revisar tu quiniela antes de jugarla

En «Métodos» puedes pegar el boleto de la próxima jornada (14 signos y, al final, el marcador del pleno)
y la app lo revisa casilla por casilla antes de que lo selles. En ese cuadro van solo los 14 signos y el
pleno; la jornada se elige en el selector de arriba. El consejo cruza tres fuentes:

- **El modelo**: si llevas el signo más probable, cuánta cobertura tiene tu elección y qué marcador es
  el más probable en el pleno.
- **El historial del equipo**: sale de los resultados de las jornadas cargadas. Cuando el modelo da
  favorito a un equipo se mira si suele ganar en ese papel («Málaga fue favorito 4 veces y no ganó
  ninguna»). Esto es de la liga, no tuyo: no dice dónde fallas tú.
- **Tu historial**: solo de tus quinielas ya jugadas. Por equipo favorito se cuenta cuántas veces
  acertaste cuando ese equipo era favorito («en tus quinielas: 0 de 2 con Osasuna»). Los boletos de
  ejemplo no cuentan.

Cada casilla sale como **bien**, **ojo** (vas cerca del modelo: la diferencia es pequeña), **riesgo**
(fijo en un equipo que no gana como favorito, dato de la liga, o con el que tú no aciertas, dato de
tus boletos) o **cambia** (no llevas el signo más probable
por un margen claro). Un fijo en un partido igualado no es un error: se marca como «partido abierto»
cuando el signo más probable no llega al 50%, y ahí es justo donde rinde el doble. Un doble sobre un
equipo problemático no se marca como riesgo: ya lo cubres.

Debajo tienes las correcciones ordenadas por impacto, los dobles que añadiría y el boleto corregido
con sus columnas, coste, aciertos esperados y probabilidad de 15. Cuando tu signo es el segundo del
partido y el partido está abierto (la X suele serlo), no te lo cambia: la lista de correcciones te
propone doblarlo con el favorito y el boleto corregido conserva ese signo en vez de borrarlo. El pleno se compara siempre contra la mejor
casilla del boleto (0/1/2/M); un marcador de 7% no se trata como error si está entre los probables. Si el
boleto es una simple sin Elige 8, se avisa de que no se puede sellar: el mínimo son 2 apuestas (1,50 €).

## Cargar varias quinielas de una vez

En «Mis quinielas» puedes pegar muchas jornadas propias a la vez, una por línea:

```
8 | 1 X 2 1 2 1 1 X 1 2 X 1 1 1 | 1-2
9 | 1 1 X 2 1 1 2 1 X 1 2 1 1 2 | 0-1
```

El primer campo es el número de jornada (o su id), después los 14 signos separados por espacios
(los dobles juntos, `1X`) y, si quieres, el pleno. Se saltan las jornadas que ya tengas guardadas para
no duplicar tu historial; las líneas con errores se explican y no se guardan. La app no inventa boletos:
solo guarda lo que pegues. En esa misma pestaña tienes el acceso directo a «Revisa tu quiniela», que
lleva al análisis de la próxima jornada sin guardarla como jugada.

## Cargar la próxima jornada

El optimizador necesita una jornada sin resultados. Si no tienes ninguna, en «Métodos» aparece
**Buscar la próxima jornada**: el servidor revisa las páginas de quiniela15 a partir de tu última
jornada, detecta la primera que ya tiene calendario pero aún no tiene marcadores (parser
`interpretarCalendario`, que exige local y visitante en celdas separadas) y la añade como pendiente.
Después calcula la quiniela directamente. Si la web cambia y no la reconoce, el mensaje lo dice y
puedes añadirla a mano en la pestaña «Jornadas».

## Elige 8

La casilla 15 es el pleno; el **Elige 8** es otra cosa: se marcan **8 de los 14 partidos** y se juega una
apuesta extra que da acceso a su propio premio (acertar los 8).

Coste exacto que aplica la app:

- **Quiniela**: 0,75 € por cada columna (los dobles y triples de las casillas 1-14).
- **Elige 8**: 0,50 € por cada combinación de los 8 partidos marcados. Un doble o triple **dentro** de
  esos 8 multiplica la apuesta extra; los que quedan fuera no la tocan.

| Combinación | Sin Elige 8 | Con Elige 8 |
|---|---|---|
| 1 simple (mínimo 2 apuestas) | 1,50 € | 1,25 € |
| 1 doble fuera de los 8 | 1,50 € | 2,00 € |
| 1 doble dentro de los 8 | 1,50 € | 2,50 € |
| 2 dobles fuera de los 8 | 3,00 € | 3,50 € |
| 2 dobles dentro de los 8 | 3,00 € | 5,00 € |
| 1 triple fuera de los 8 | 2,25 € | 2,75 € |
| 1 triple dentro de los 8 | 2,25 € | 3,75 € |
| 1 triple + 1 doble dentro | 4,50 € | 7,50 € |

Una simple sola no se puede sellar: sin Elige 8, el mínimo son **dos apuestas (1,50 €)**. Con Elige 8
ese mínimo no se aplica: **1 simple + 8 = 1,25 €** (0,75 € de la columna + 0,50 € del 8). Un doble
**fuera** de los 8 suma una columna de quiniela y deja el 8 igual: **2,00 €**. Un doble **dentro** de los
8 sube además el Elige 8 a 1,00 € y el total a **2,50 €**.

En el optimizador se activa con la casilla **Elige 8** y hay dos estrategias:

- **Más probabilidad**: los 8 partidos con mayor cobertura (maximiza P(8)). Suele incluir dobles, así que
  la extra se multiplica.
- **Lo más barato**: los 8 partidos más seguros **sin dobles dentro**, para que la extra se quede en
  0,50 €. Es el modo que recomiendo si el presupuesto aprieta.

La ficha muestra P(8), cuántas combinaciones de Elige 8 pagas y el coste total; en la tabla, los partidos
marcados llevan la etiqueta **E8**. En «Analizar mi quiniela», si escribes tus 8 casillas, primero te pregunto
si quieres mejorar sin gastar más o aumentar el presupuesto. El Elige 8 corregido se recalcula con las 8
casillas de mayor probabilidad. Sin aumentar, la selección se limita a las columnas que ya costaba tu 8:
puede cambiar de casillas, pero no subir el coste. Con aumento te pido un **presupuesto máximo total**; el 8 y
los dobles recomendados se eligen sin superarlo. Verás el total desglosado (quiniela + Elige 8), lo que sobra
del máximo y cuánto mejora la P(8). La comparación de las 8 se hace contra las de mayor cobertura del
**boleto corregido**; el cálculo usa solo la probabilidad del modelo, no tu historial personal.

## Qué viene de quiniela15 y qué es nuestro

- **Resultados** (`Resultado`, `Goles`): de quiniela15. Una jornada solo se importa si tiene al menos 10
  resultados reales, y una casilla sin marcador nunca se guarda como resultado.
- **Pronóstico de quiniela15** (`Q15`): su columna de pronóstico. Se guarda en la jornada pendiente como
  dato informativo y se muestra en el optimizador, pero **no** se usa para calcular probabilidades, ni
  para el plan de mitigación, ni cuenta como acierto.
- **Modelo propio** (`Elo propio`, probabilidades, plan de mitigación): Elo calculado solo con los
  resultados anteriores a cada partido. Es el único que decide los signos y los dobles.

Si una jornada se importó antes de este cambio, pulsa «Actualizar calendario» en Métodos para volver a
traerla con la columna Q15.
