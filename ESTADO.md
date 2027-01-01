# Estado del proyecto · Quiniela Lab

Resumen para retomar el trabajo. Fecha: 9 de diciembre de 2026.

## Qué es

App web **local** para analizar quinielas de fútbol (La Quiniela): Elo propio, diagnóstico de
boletos, optimizador de P(15), Elige 8, pleno al 15 y sincronización de resultados desde la web.

- **Sin dependencias**: solo Node.js (servidor y tests) y HTML/CSS/JS en el navegador.
- **Sin cuentas ni nube**: todo se calcula en el equipo del usuario.
- **Idioma**: interfaz, comentarios, tests y README en español.

## Cómo se arranca

```
npm start          # node servidor.js → http://localhost:5173 (127.0.0.1)
npm test           # 69 tests, node --test, sin dependencias
```

- Servidor actual: arrancado, PID 36592, escuchando en 127.0.0.1:5173, log en `/tmp/quniela-servidor.log`.
- Abrir `index.html` directo también funciona, pero sin servidor no hay sincronización ni guardado
  en `datos/estado.json` (solo `localStorage`).
- **No hay repositorio git** en la carpeta: no existen commits; los cambios viven en el árbol de trabajo.

## Estructura

```
index.html                      interfaz (350 líneas)
css/estilos.css                 estilos (475)
js/analisis.js                  motor: Elo, probabilidades, diagnóstico, optimizador, Elige 8, pleno (2328)
js/app.js                       interfaz, almacenamiento local, sincronización, revisión de boleto (2683)
js/fase2.js                     capa externa Fase 2: prompts, validación de JSON (465)
js/ejemplo.js                   datos de ejemplo embebidos (generado)
datos/ejemplo.json              los mismos datos de ejemplo
datos/estado.json               datos reales del usuario (NO modificar sin pedirlo)
datos/cache/ultima-sincronizacion.json   última copia buena de quiniela15
sincronizacion/proveedores.js   API Loterías → quiniela15 → caché (526)
sincronizacion/almacen.js       guardado en disco del estado (66)
servidor.js                     servidor estático + API local (194)
scripts/generar-ejemplo.mjs     regenera los datos de ejemplo
tests/*.test.js                 analisis (1085), sincronizacion (458), fase2 (194), almacen (79)
.env.example                    plantilla; NO hay `.env` en el equipo
```

## Estado real de los datos

- `datos/estado.json`: jornadas **1 a 24 completas** (15 signos cada una, 360 partidos, 179 equipos),
  jornada **25 pendiente**. Sin fechas (quiniela15 no las publica).
- `datos/cache/ultima-sincronizacion.json`: copia del 28/11/2026, fuente `quiniela15`, 24 jornadas.
- **No hay `.env`**: la API oficial de Loterías no está configurada. La cadena de sincronización
  empieza directamente en la web pública quiniela15.

## Qué está hecho y funciona

1. **Jornadas**: carga manual, CSV, JSON, datos de ejemplo, exportación, vaciado. Guardado en el
   servidor (`datos/estado.json`) con respaldo en `localStorage`.
2. **Sincronización automática**: botón «Sincronizar» en la pestaña Jornadas. Cadena
   API Loterías (`LOTERIAS_API_KEY`) → quiniela15 → caché. Una jornada solo se importa con 10 o más
   resultados reales; una casilla sin marcador queda pendiente.
3. **Rango de sincronización automático** (último cambio, hecho): la app ya no pide escribir «desde»
   y «hasta». Calcula siempre **de la jornada 1 a la próxima que se juega** (o la que se está jugando).
   - Motor: `rangoSincronizacion(jornadas)` en `js/analisis.js` (línea ~429), exportada. Devuelve
     `{ desde, hasta, proxima, motivo }` con `motivo` ∈ `pendiente` | `siguiente` | `sinDatos`.
   - Interfaz: `rangoSync()` y `renderRangoSync()` en `js/app.js`; se llama en `render()` y al final
     de `cargarEstadoSync()`. Sin jornadas propias usa `estadoProveedores().cache.numeros` (máx + 1).
   - HTML: fuera los inputs `#sync-desde` / `#sync-hasta`; la nota `#sync-rango` explica el rango.
   - Test: prueba nueva en `tests/analisis.test.js` (casos: vacío, todas completas, pendiente,
     jornada a medio jugar, varias pendientes, orden distinto, jornada vacía ignorada).
   - Verificado en la página real: «Rango automático: de la jornada 1 a la 25…», 0 errores de consola.
4. **Equipos**: fuerza Elo, favorito, % de fallo como favorito, rompequinielas, riesgo, ranking.
5. **Mis quinielas**: comparación con resultados reales, aciertos, coste, debilidades, cobertura por
   signo, carga masiva de boletos (`8 | 1 X 2 … | 1-2`).
6. **Métodos**: optimizador exacto por programación dinámica, ajuste de empates configurable (25 % por
   defecto), mitigación por partido, revisión del boleto antes de jugarlo, Elige 8 (dos estrategias),
   pleno al 15 con Poisson, búsqueda de la próxima jornada (parser `interpretarCalendario`).
   - Presupuesto máximo en euros (`#input-presupuesto-optimizador` y `optimizarConPresupuesto` en
     `js/analisis.js`): si se rellena, el máximo es el total (quiniela + Elige 8) y el optimizador
     decide las columnas. Prueba todas las columnas alcanzables con el Elige 8 (si está marcado,
     con la estrategia elegida) y el ajuste de empates (aplicado dentro de cada opción, sin cambiar
     el coste), se queda con la que tiene más P(15), si empatan más P(8) y si también empatan la
     más barata. Si el máximo no llega al boleto más barato, avisa con el mínimo. Con el campo
     vacío, Columnas y los presets funcionan como antes; pulsar un preset vacía el máximo. La
     tarjeta muestra el máximo y lo que sobra.
   - Dobles y triples (`#modo-signos` y opción `sin` de `optimizarQuiniela` y
     `optimizarConPresupuesto`): «Todo», «Sin dobles» (k = 1 o 3) o «Sin triples» (k = 1 o 2). La
     restricción se aplica en el DP de columnas, en los dos modos (presupuesto en euros o Columnas)
     y en el Elige 8. La tarjeta lo indica en el subtítulo.
   - Elige 8 «Lo mejor que quepa» (`modo: 'cabe'` en el desplegable del 8 y `elegirOchoQueQuede`
     en `js/analisis.js`): solo con presupuesto máximo en euros. Para cada número de columnas
     calcula las combinaciones que deja el presupuesto (`suelo((máximo − columnas × 0,75) / 0,50)`)
     y elige los 8 partidos que dan más P(8) sin pasar de esas combinaciones (fuerza bruta sobre
     los 8 de 14). Así puede meter un doble dentro del 8 y dejar otro fuera. Compara las opciones
     por P(15), luego P(8) y luego coste. Si no cabe ni una combinación, descarta ese número de
     columnas; si no cabe nada, avisa con el mínimo (1,25 €). Sin presupuesto máximo actúa como
     «Más probabilidad».
   - Guardar en PDF (`abrirPdfOptimizador`, `documentoPdfOptimizador`, `equipoPdf`,
     `bloqueFase2Pdf` y `fuentePdf` en `js/app.js`; estilos `.pdf-*` y `@media print` en
     `css/estilos.css`): botón «Guardar en PDF» en la tarjeta del optimizador. Abre `#pdf-overlay`
     (hijo directo de `body`) con vista previa blanca y botones «Imprimir / Guardar en PDF»
     (`window.print()`) y «Cerrar». El documento incluye jornada, signos, resumen de probabilidades y
     coste, ajuste de empates y Elige 8 (sin el plan de mitigación) y la sección «Partidos · detalle
     Fase 2 («ver más»)»: una tarjeta por partido (1 a 14 y pleno al 15) con su resultado (signos 1X2 o
     marcador del pleno), si entra o no en el Elige 8 y el detalle de Fase 2 (Elo base, fichas,
     contexto, Elo en el partido, probabilidades antes → después y fuentes con URL visible; en el
     pleno, goles esperados). No hay sección aparte del pleno ni tabla de partidos. Al imprimir,
     `@media print` oculta todo lo que no es `#pdf-overlay`; el PDF lo genera el navegador (sin
     dependencias). Se cierra con Escape, con «Cerrar» o pulsando el fondo.
   - Pronóstico guardado con Fase 2 (`crearPronostico` y `evaluarPronostico` en `js/analisis.js`;
     `guardarPronostico`, `borrarPronostico`, `tarjetaPronostico` y `bloquePronosticos` en
     `js/app.js`; botón `#boton-guardar-pronostico` en la tarjeta de Fase 2 y tarjeta
     `#tarjeta-pronosticos` en «Métodos», que sustituye a la antigua tarjeta «Precisión del
     modelo»). El botón se activa cuando la jornada futura elegida tiene Fase 2 y al menos una
     respuesta válida. Guarda en `localStorage` (`quinielaLab.pronosticos`) el signo más probable
     de los 14 partidos y el marcador del pleno, con Fase 2 y sin ella (Elo base), más el detalle de
     fichas y contexto (`ajuste`). Cuando la jornada tiene resultados (se busca por número y, si no,
     por id), compara: aciertos con Fase 2 y sin Fase 2, pleno acertado (casilla M incluida),
     partidos ajustados y efecto de la Fase 2 partido a partido (`ayuda`, `perjuicio`,
     `acierto-igual`, `fallo-igual`), con una tabla de revisión (fichas, contexto, antes → después,
     resultado, efecto) y el detalle de los 15 pronósticos. Se puede borrar cada pronóstico; no se
     guarda en `datos/estado.json` ni en el servidor.
7. **Fase 2**: genera 4 prompts para pegar en un modelo externo, valida el JSON de respuesta y
   cuenta fichas verificadas y candidatas. Guarda prompts y respuestas solo en `localStorage`
   (`quinielaLab.fase2`) y permite exportar e importar la Fase 2 completa en JSON. Nada va al
   servidor ni a `datos/estado.json`. Los prompts usan el campo neutro `futbolista` (vale para equipos masculinos
   y femeninos).
   - Paso 1 hecho: año, mes y temporada salen de la fecha real; la regla de fecha depende del cierre.
   - Paso 2 hecho: alias de estado con género, partido por sus dos equipos (con aviso si encaja en
     varios), JSON entre texto, y «verificada» exige cita y fuente oficial o del club.
   - Paso 3 hecho: no se pierden las respuestas al volver a preparar, se guardan en el navegador y
     hay botón «Exportar Fase 2».
   - Exportación completa: `exportarFase2` guarda `tipo: quiniela-lab-fase2`, versión, número de
     jornada, `jornada_id`, cierre, resumen, los bloques con prompt y respuesta, y las fichas.
     `importarFase2` valida el archivo, acepta también el formato antiguo (`prompts`), restaura
     prompts y respuestas, busca la jornada por id o por número, guarda en `localStorage` y avisa en
     `#aviso-fase2` de los bloques, respuestas válidas y fichas cargadas. Si ya había una Fase 2,
     pide confirmación antes de sustituirla (botón «Importar Fase 2» lee `#input-fase2`).
   - Paso 4 hecho: tabla «Fichas válidas» bajo los prompts, ordenada por partido y equipo, con
     filtros Todas / Verificadas / Candidatas.
   - Paso 5 hecho: las fichas ajustan el Elo de la jornada futura (`ajusteFase2` en `js/analisis.js`).
     Baja o sanción restan 40 puntos, selección 30, duda 15 y alta 0; la candidata cuenta la mitad;
     tope de 120 por equipo y partido. Se aplica en el optimizador y en «Analizar mi quiniela».
   - El ajuste llega al pleno: `marcadorProbable` recibe los puntos y cada 40 restan un 10 % a los
     goles esperados del equipo (al rival le suman la mitad). Los bloques de Fase 2 cubren los 15
     partidos (4, 4, 4 y 3), así que el partido 15 también lleva fichas.
   - Bloque «Contexto y bajas por equipo» (`#fase2-equipos`): una tarjeta por partido con los dos
     equipos. Cada equipo muestra su contexto (% de victorias en casa o fuera, otras competiciones,
     fuente y puntos de Elo del contexto) y debajo sus fichas (nombre, estado, confianza,
     verificada o candidata) con los puntos de Elo que restan y el resumen de bajas. Sigue el filtro
     de la tabla de fichas y se ocultan los partidos sin contexto ni fichas. Antes eran dos bloques
     separados (`#fase2-contexto` y `#fase2-equipos`).
   - Contexto de equipo: el prompt pide también `equipos` (porcentaje de victorias en liga en la
     condición del partido, casa o fuera, con victorias y partidos; y `otras_competiciones` con
     último y próximo partido). `analizarRespuesta` lo valida (condición sacada del orden del
     partido, porcentaje calculado si faltan cifras, avisos si falta fuente) y lo devuelve en
     `equipos` y `resumen.infoEquipos`. La app lo muestra en la tarjeta de cada partido
     (`#fase2-equipos`) y lo incluye en la exportación como `contexto`.
   - Fuentes del contexto: el prompt pide que `fuente` sea la página de estadísticas o calendario
     de ese equipo (no previas, pronósticos ni cuotas) y que no se repita la URL de los dos
     equipos salvo que la página tenga los datos de los dos. `fuente_calendario` (opcional) guarda
     la página del calendario si es distinta; si no, las competiciones usan `fuente`. El validador
     descarta `fuente_calendario` si no es URL y avisa si los dos equipos de un partido comparten
     la misma URL en `fuente`.
   - El contexto pesa en el pronóstico: `ajusteContextoFase2(contexto, partido, equipo)` devuelve
     `puntos` (lo que se resta al Elo, como las fichas; puede ser negativo), `elo` (+ sube, − baja),
     `fuente`, `fuenteCalendario` y `motivos` (cada motivo con su `fuente`: la del % o la del
     calendario). El % de victorias da +2 de Elo por cada 10 puntos sobre 50 y −2 por cada 10 por
     debajo (tope ±10, desde 5 partidos); cada otra competición con un partido a 7 días o menos de
     la fecha de referencia (cierre, o hoy si no hay) resta 5 (tope −10; la misma competición cuenta
     una vez). El total queda entre +10 y −15 de Elo. `analizarJornadaPendiente(partidos, modelo,
     fichas, contexto)` recibe `contexto = { equipos, fecha }`, suma fichas y contexto en `total`
     (dentro de `ajuste.local` y `ajuste.visitante`) y el pleno usa el total para los goles
     esperados. La columna «Fase 2» del optimizador y la línea del pleno muestran el contexto.
   - Columna «Fase 2» con botón «ver más» y popup flotante (`calculoFase2`, `alternarPopupFase2` y
     `posicionarPopupFase2` en `js/app.js`): el panel vive oculto en la celda y se clona en un div
     `.fase2-popup` fijo en `body`, colocado junto al botón; se cierra al pulsar fuera, con Escape,
     al cambiar de vista o al volver a calcular. No cambia el alto ni el ancho de la tabla. Contiene,
     por equipo, Elo
     base, fichas que restan (una por una), contexto que suma o resta (con sus motivos) y Elo en
     el partido; al final, probabilidades 1 · X · 2 antes → después. Panel con cabecera de equipo,
     cambio total de Elo, filas con insignia por tipo y enlaces a la fuente: `ajusteFase2` guarda
     `fuente` en cada ficha aplicada y `ajusteContextoFase2` devuelve `fuente` del equipo. En la
     tarjeta del partido el nombre de cada futbolista, el % de victorias y «ver fuente» son enlaces
     (`enlaceFase2` en `js/app.js`).
   - El optimizador muestra una columna «Fase 2» por partido: equipo, puntos perdidos y probabilidad
     antes → después, con aviso si cambia el signo más probable. El pleno lleva su línea con los
     goles esperados antes y después. Datos en `probsBase`, `ajuste` y `marcadorBase`.

## Base de datos local (`datos/quiniela.db`)

- SQLite con `node:sqlite` (sin dependencias). Módulo: `sincronizacion/base.js`.
- Tablas: `meta`, `usuarios` (usuario fijo `local`), `jornadas` (comunes), `quinielas`, `fase2` y `pronosticos` (por usuario).
- Al arrancar, si la base está vacía y existe `datos/estado.json`, se migran jornadas y quinielas con copia previa `datos/estado.json.bak-AAAA-MM-DD`; el original no se borra.
- Fase 2 y pronósticos que solo estaban en `localStorage` se suben solos al abrir la app con `npm start`.
- `almacen.js` / `estado.json` quedan como sistema antiguo y respaldo.

## Cuentas, roles y sesiones

- Dos roles: `admin` (todas las funciones) y `usuario` (solo sus quinielas y el optimizador).
- Contraseñas con `scrypt` y sal aleatoria (`sincronizacion/auth.js`); sesión con cookie `HttpOnly` (`qlsesion`, 30 días) guardada como hash en la tabla `sesiones`.
- Primer arranque: `POST /api/registro-inicial` crea el administrador y hereda los datos del antiguo usuario `local`.
- Registro abierto de usuarios normales: `POST /api/registro`.
- El usuario normal lee la Fase 2 que prepara el administrador para calcular el optimizador, pero no puede verla ni editarla.
- El servidor comprueba el rol en cada petición; el cliente también oculta lo que no corresponde.
- Gestión de usuarios (solo administrador): listar, crear (rol usuario o admin), cambiar contraseña, cambiar rol y borrar cuenta con todos sus datos. No puede quitarse su propio rol ni borrarse a sí mismo; el último administrador no se puede borrar ni degradar.
- El administrador puede cerrar el registro público (`registro_abierto` en `meta`): la ventana de acceso oculta «Registrarse» y `POST /api/registro` responde 403.
- Ya no se usa `localStorage` para los datos de la app.

## Despliegue (Fly.io)

- `servidor.js` lee `HOST` (por defecto `127.0.0.1`; en Fly `0.0.0.0`), `PORT` (5173), `QUINIELA_BD` y `QUINIELA_DATOS`.
- `origenPermitido` acepta `localhost`/`127.0.0.1` y también el mismo dominio que atiende la petición (`Host` o `X-Forwarded-Host`), para funcionar en `*.fly.dev` o dominio propio.
- La cookie de sesión lleva `Secure` cuando la petición llega por HTTPS (`X-Forwarded-Proto: https`).
- Archivos: `Dockerfile` (Node 24), `.dockerignore` y `fly.toml` (volumen `quiniela_data` en `/data`, `QUINIELA_BD=/data/quiniela.db`, HTTPS forzado, máquina `shared-cpu-1x` de 512 MB).

## API del servidor local (`servidor.js`)

- `GET /api/sesion` · `POST /api/sesion` · `POST /api/salir` · `POST /api/registro` · `POST /api/registro-inicial` — acceso y cuentas. `GET /api/sesion` informa de `hayAdmin` y `registroAbierto`.
- `GET/POST /api/admin/usuarios` — lista cuentas o crea una (`{ usuario, contrasena, rol }`). Solo administrador.
- `PUT/DELETE /api/admin/usuarios/:id` — cambia contraseña o rol (`{ rol, contrasena }`) o borra la cuenta. Solo administrador.
- `PUT /api/admin/registro` — abre o cierra el registro público (`{ abierto }`). Solo administrador.
- `GET/PUT /api/jornadas` — jornadas comunes (`{ jornadas, actualizado }`). `PUT` solo administrador.
- `GET/PUT /api/quinielas` — quinielas del usuario de la sesión (`{ quinielas, actualizado }`).
- `GET/PUT /api/fase2` — Fase 2 del administrador (los usuarios la leen para el optimizador). `PUT` solo administrador.
- `GET/PUT /api/pronosticos` — pronósticos guardados del administrador (`{ pronosticos, actualizado }`).
- `GET /api/estado` — estado del guardado y de las fuentes.
- `GET /api/sincronizar?desde=&hasta=` — descargar jornadas (la clave nunca llega al navegador).
- `GET /api/calendario?desde=&hasta=` — próxima jornada sin resultados.
- El resto: archivos estáticos. `datos/` no se sirve por HTTP.

## Comprobaciones al día

- `npm test` → **127 tests, 127 pass, 0 fail** (última ejecución: 01/01/2027, con los tests de base, migración, contraseñas, usuarios, sesiones y gestión de cuentas).
- `node --check` correcto en `js/analisis.js`, `js/app.js`, `sincronizacion/proveedores.js`.
- Página: HTTP 200 en `/` y `/api/estado`; vista Jornadas muestra 24 jornadas, 360 partidos,
  179 equipos, copia del 28/11/2026 y el rango 1→25.

## Pendiente / decisiones abiertas

- **Sincronización real no probada** en esta ronda: no se pulsó «Sincronizar» para no gastar
  peticiones ni reescribir `datos/estado.json`. Si se prueba, hacer copia de respaldo antes.
- **Fase 2**: las fichas no se guardan en `datos/estado.json` ni en el servidor; viven en
  `localStorage` y en el JSON exportado.
- No hay `.env`: si se quiere usar la API oficial, copiar `.env.example` a `.env` y poner
  `LOTERIAS_API_KEY` (SELAE responde 403 a peticiones automáticas; por eso se usa quiniela15).
- Si quiniela15 cambia su HTML, hay que ajustar `interpretarQuiniela15` en
  `sincronizacion/proveedores.js` (los tests avisan).

## Reglas para el siguiente agente

- No añadir dependencias ni frameworks.
- No tocar `datos/estado.json` ni guardar datos reales sin permiso del usuario.
- Mantener intactos el optimizador, el ajuste de empates y los tests existentes.
- Escribir todo en español, con el mismo estilo del código actual.
- Comprobar con `npm test` (y `node --check` si se toca un archivo de JS).
