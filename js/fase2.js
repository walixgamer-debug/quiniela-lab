/* =====================================================================
   Quiniela Lab · Fase 2 (capa externa)
   Genera prompts para que el usuario los pegue en su LLM y valida el
   JSON que devuelve. No aplica todavía ningún ajuste al optimizador.
   ===================================================================== */
(function (global, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (global) global.Fase2 = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const ESTADOS = ['baja', 'duda', 'sancionada', 'seleccion', 'alta'];
  const CONFIANZAS = ['alta', 'media', 'baja'];
  const TIPOS_FUENTE = ['oficial', 'club', 'prensa', 'api'];
  const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
    'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

  function limpiar(value) {
    return String(value === null || value === undefined ? '' : value).trim();
  }

  function numeroEntero(value) {
    if (value === null || value === undefined || value === '') return null;
    const n = Number(value);
    return Number.isFinite(n) && n >= 0 ? Math.round(n) : null;
  }

  function normalizar(value) {
    return limpiar(value)
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/\s+/g, ' ');
  }

  function normalizarEstado(value) {
    return normalizar(value).replace(/[^a-z]/g, '');
  }

  // Los equipos pueden ser masculinos o femeninos: el estado llega con género.
  const ALIAS_ESTADOS = {
    baja: 'baja',
    lesion: 'baja',
    lesionado: 'baja',
    lesionada: 'baja',
    duda: 'duda',
    dudoso: 'duda',
    dudosa: 'duda',
    sancion: 'sancionada',
    sancionado: 'sancionada',
    sancionada: 'sancionada',
    suspendido: 'sancionada',
    suspendida: 'sancionada',
    seleccion: 'seleccion',
    convocado: 'seleccion',
    convocada: 'seleccion',
    convocatoria: 'seleccion',
    alta: 'alta',
    disponible: 'alta'
  };

  function estadoValido(value) {
    return ALIAS_ESTADOS[normalizarEstado(value)] || '';
  }

  /**
   * Busca los partidos por sus dos equipos, no por el texto exacto:
   * «Málaga - R. Santander» vale igual que «Málaga vs R. Santander».
   * Devuelve todos los que encajan, del más específico al menos.
   */
  function buscarPartido(texto, lista) {
    const buscado = normalizar(texto);
    if (!buscado) return [];

    return (lista || [])
      .filter(p =>
        buscado.includes(normalizar(p.local)) && buscado.includes(normalizar(p.visitante)))
      .sort((a, b) =>
        (b.local.length + b.visitante.length) - (a.local.length + a.visitante.length));
  }

  function esUrl(value) {
    return /^https?:\/\/\S+$/i.test(limpiar(value));
  }

  function fechaHoyLocal() {
    const hoy = new Date();
    const dos = n => String(n).padStart(2, '0');
    return `${hoy.getFullYear()}-${dos(hoy.getMonth() + 1)}-${dos(hoy.getDate())}`;
  }

  /**
   * Divide los 15 partidos en cuatro bloques de 4, 4, 4 y 3.
   * El partido 15 es el pleno: también lleva fichas, porque sus bajas
   * cambian el marcador esperado. Ignora cualquier partido extra.
   */
  function bloquesDe(partidos) {
    const lista = Array.isArray(partidos) ? partidos.slice(0, 15) : [];
    const tamanos = [4, 4, 4, 3];
    const salida = [];
    let cursor = 0;

    for (let i = 0; i < tamanos.length && cursor < lista.length; i++) {
      const tramo = lista.slice(cursor, cursor + tamanos[i]);
      if (!tramo.length) break;
      const desde = cursor + 1;
      const hasta = cursor + tramo.length;
      salida.push({
        id: i + 1,
        etiqueta: `${desde}-${hasta}`,
        desde,
        hasta,
        partidos: tramo.map((p, j) => ({
          indice: desde + j,
          local: limpiar(p && p.local),
          visitante: limpiar(p && p.visitante)
        }))
      });
      cursor += tramo.length;
    }

    return salida;
  }

  function construirPrompt(opciones) {
    const o = opciones || {};
    const jornada = o.jornada || {};
    const bloque = o.bloque || {};
    const numero = Number(jornada.numero);
    const numeroJson = Number.isFinite(numero) ? numero : 0;
    const fechaHoy = limpiar(o.fechaHoy) || fechaHoyLocal();
    // El año sale de la fecha real: la jornada puede caer en la temporada siguiente.
    const partesFecha = /^(\d{4})-(\d{2})/.exec(fechaHoy);
    const anio = partesFecha ? partesFecha[1] : String(new Date().getFullYear());
    const mes = partesFecha ? (MESES[Number(partesFecha[2]) - 1] || '') : '';
    const mesAnio = mes ? `${mes} ${anio}` : anio;
    const temporada = partesFecha
      ? (Number(partesFecha[2]) >= 7
        ? `${anio}-${Number(anio) + 1}`
        : `${Number(anio) - 1}-${anio}`)
      : anio;
    const cierre = limpiar(o.fechaCierre);
    const cierreTexto = cierre
      ? `Fecha y hora de cierre: ${cierre}.\nDala por buena; no gastes una búsqueda en verificarla.`
      : 'Fecha y hora de cierre: no indicada. No la inventes; si no puedes verificarla, deja "fecha_cierre" en null.';
    const cierreJson = cierre ? JSON.stringify(cierre) : 'null';
    const referencia = cierre
      ? `Los partidos se juegan entre la fecha de cierre (${cierre.slice(0, 10)}) y los tres días siguientes.\nPara "cerca de este partido", cuenta los partidos de otra competición jugados en los 7 días anteriores o programados en los 7 días posteriores a esa fecha.`
      : `No hay fecha de cierre: toma la fecha de hoy (${fechaHoy}) como referencia de los partidos.\nPara "cerca de este partido", cuenta los partidos de otra competición jugados en los 7 días anteriores o programados en los 7 días posteriores a esa fecha.`;
    const reglaFecha = cierre
      ? `Cada ficha debe tener una URL real y una fecha de noticia anterior al cierre (${cierre.slice(0, 10)}).`
      : `Cada ficha debe tener una URL real y una fecha de noticia anterior a hoy (${fechaHoy}).`;
    const lista = (bloque.partidos || [])
      .map(p => `${p.indice}. ${p.local} vs ${p.visitante}`)
      .join('\n');
    const ejemploPartido = (bloque.partidos && bloque.partidos[0])
      ? `${bloque.partidos[0].local} vs ${bloque.partidos[0].visitante}`
      : '';
    const ejemploEquipo = (bloque.partidos && bloque.partidos[0])
      ? bloque.partidos[0].local
      : '';
    const etiqueta = bloque.etiqueta || '';

    return `Vas a extraer información deportiva para una jornada concreta.
Esto es una tarea de extracción, no de predicción.

FECHA DE HOY: ${fechaHoy}.
TEMPORADA EN CURSO: ${temporada}.
JORNADA: ${numeroJson}.
BLOQUE: ${etiqueta}.
${cierreTexto}
${referencia}

PARTIDOS EXACTOS DE ESTE BLOQUE
${lista}

No analices ningún otro partido. No cambies los emparejamientos ni el orden
local/visitante. Si el bloque llega al partido 15, es el pleno: tráelo como
cualquier otro partido, con las fichas de sus dos equipos.

TAREA
Busca lesiones, sanciones, convocatorias de selecciones (absolutas o
inferiores: sub-21, sub-19...) y disponibilidad de jugadores y jugadoras para
estos partidos. Los equipos pueden ser masculinos o femeninos; no des por hecho
que un bloque es de un solo género. Si un nombre lleva «(F)» o «Femenino»
(por ejemplo, «Valencia (F)» o «Alavés Femenino»), es el equipo femenino de ese
club: no busques al masculino. Trabaja partido a partido y equipo a equipo.

Además, busca el contexto de los dos equipos de cada partido:
- Si han jugado o van a jugar partidos de otras competiciones cerca de este
  partido, con las fechas del último y del próximo. Cuentan todas: liga
  europea o continental (Champions League masculina o femenina, Europa League
  y Conference League masculinas), copa nacional (Copa del Rey o Copa de la
  Reina) y Supercopa.
- El porcentaje de partidos que gana en la condición de este partido: en casa si es el local y fuera si es el visitante.
  Para un club, cuenta los partidos de su liga (si el partido es de una
  competición europea, su liga nacional). Para una selección, cuenta sus partidos oficiales.

BÚSQUEDAS
Haz búsquedas con el equipo, el mes y la temporada. Por ejemplo:
- "${ejemploEquipo} lesiones ${mesAnio}"
- "${ejemploEquipo} parte médico ${mesAnio}"
- "${ejemploEquipo} sanciones jornada ${numeroJson} ${anio}"
- "${ejemploEquipo} convocatoria selección ${mesAnio}"
- "${ejemploEquipo} convocatoria ${mesAnio}" (lista de convocados del club)
- "${ejemploEquipo} rueda de prensa ${mesAnio}"
- "${ejemploEquipo} calendario ${temporada}"
- "${ejemploEquipo} resultados como local ${temporada}" (o "como visitante" si juega fuera)
- "${ejemploEquipo} Copa del Rey ${mesAnio}" (o "Copa de la Reina")
- "${ejemploEquipo} Champions League ${temporada}"
- "${ejemploEquipo} Europa League ${temporada}" (o "Conference League")
- "${ejemploEquipo} próximos partidos ${mesAnio}"

Abre las páginas que encuentres. No te quedes con el resumen del buscador.
Prioriza:
1. LaLiga (Primera y Segunda), Liga F, RFEF y Loterías y Apuestas del Estado.
2. Webs y cuentas oficiales de los clubes.
3. Prensa local y especializada.
4. APIs de datos, solo si la información es verificable.

No uses foros, rumores, cuentas no oficiales ni noticias de otras temporadas.
No uses resultados de partidos para deducir bajas.

QUÉ DEBES DEVOLVER
Solo futbolistas de los equipos de estos partidos.
Una ficha por futbolista. No hagas resúmenes por equipo.
No incluyas entrenadores, árbitros, fichajes ni futbolistas de otros equipos.

Estados permitidos:
- "baja": descartada para este partido.
- "duda": podría jugar, pero no está confirmada.
- "sancionada": no disponible por sanción para este partido.
- "seleccion": convocada y no disponible para este partido.
- "alta": disponible o vuelve, según una fuente explícita.

Reglas:
- No deduzcas una baja porque alguien no aparezca en una alineación probable.
- No deduzcas una sanción por tarjetas. Solo si la fuente dice que cumple
  sanción en este partido.
- No deduzcas una lesión por falta de noticias.
- Si hay duda, no uses "baja".
- Si vuelve de una lesión pero no está confirmado que juegue, usa "duda".
- Si está convocada por su selección pero vuelve antes del partido, no la
  incluyas como "seleccion".
- No incluyas a nadie solo por estar en una convocatoria.
- No incluyas futbolistas sin una noticia relacionada con este partido.
- No dupliques futbolistas: si varias fuentes hablan del mismo, devuelve una
  sola ficha y elige la fuente más fiable.

NIVEL DE EVIDENCIA
${reglaFecha}
No hace falta que la fuente sea oficial: si solo encuentras prensa fiable,
devuelve la ficha con "verificado": false y "evidencia": null. No la descartes
por no tener una fuente oficial y no inventes una.

- Si la fuente es oficial y la noticia es explícita:
  "verificado": true, "confianza": "alta", con cita literal.
- Si la fuente es prensa fiable y la noticia es explícita, pero no tienes una
  cita literal:
  "verificado": false, "confianza": "media", "evidencia": null.
- Si es prensa local, indirecta o ambigua:
  "verificado": false, "confianza": "baja", "evidencia": null.

No incluyas una ficha sin URL. No inventes URLs, futbolistas, lesiones,
sanciones ni fechas.

Si hay versiones contradictorias, prioriza la fuente oficial y la más
reciente. Si no se resuelve, usa confianza "baja" y explícalo en "avisos".

CONTEXTO DE LOS EQUIPOS
Para cada partido del bloque, busca datos de sus dos equipos. No es una ficha de
futbolista: es una entrada por equipo en la lista "equipos".
- "condicion": "casa" si el equipo es el local del partido y "fuera" si es el
  visitante. Si el partido se juega en campo neutral, indícalo en "avisos".
- "porcentaje_victoria": porcentaje entero (0 a 100) de partidos ganados en esa
condición: de liga para un club (su liga nacional si el partido es europeo) y
oficiales para una selección. Usa la temporada en curso; si hay menos de 5
partidos en esa condición, cuenta también los de la temporada anterior y dilo
en "avisos". Indica en "victorias" y "partidos" las cifras en que se basa.
- "otras_competiciones": lista de competiciones oficiales distintas de la
competición de este partido en las que el equipo ha jugado o va a jugar cerca
de este partido. Si el partido es europeo, incluye también la liga nacional
del equipo. Incluye las europeas o continentales (Champions League masculina
o femenina, Europa League y Conference League masculinas, con su nombre
exacto, por ejemplo "Champions League femenina" si toca), la copa nacional
(Copa del Rey o Copa de la Reina) y la Supercopa. Cada una con "competicion",
"ultimo_partido" (fecha ISO del último partido ya jugado en esa competición, o
null) y "proximo_partido" (fecha ISO del próximo partido ya programado en esa
competición, o null). Si no hay ninguna, devuelve [].
- "fuente": URL real de la página de ESE equipo donde encontraste su porcentaje
  de victorias y su calendario (estadísticas, resultados o calendario del equipo,
  o la clasificación de su liga). No valen previas del partido, pronósticos,
  cuotas ni crónicas de la jornada. Los dos equipos de un partido no deben llevar
  la misma URL, salvo que sea una página con los datos de los dos.
- "fuente_calendario": URL real de la página del calendario de otras
  competiciones si es distinta de "fuente"; si es la misma o no hay, null.
- Si no encuentras el porcentaje o el calendario con una fuente fiable, no los
  inventes: deja el porcentaje en null y otras_competiciones en [], y dilo en
  "avisos".
- El porcentaje de victorias es un dato histórico, no un pronóstico.

FORMATO DE SALIDA
Devuelve exclusivamente un objeto JSON válido, sin markdown, sin comentarios
y sin texto antes o después:

{
  "jornada": ${numeroJson},
  "bloque": ${JSON.stringify(etiqueta)},
  "fecha_cierre": ${cierreJson},
  "registros": [
    {
      "partido": ${JSON.stringify(ejemploPartido)},
      "equipo": ${JSON.stringify(ejemploEquipo)},
      "futbolista": "Nombre Apellido",
      "estado": "duda",
      "motivo": "lesión muscular",
      "regreso_estimado": null,
      "fuente": "https://url-real-de-la-noticia",
      "tipo_fuente": "prensa",
      "fecha_noticia": "${fechaHoy}",
      "evidencia": null,
      "verificado": false,
      "confianza": "media"
    }
  ],
  "equipos": [
    {
      "partido": ${JSON.stringify(ejemploPartido)},
      "equipo": ${JSON.stringify(ejemploEquipo)},
      "condicion": "casa",
      "porcentaje_victoria": 60,
      "victorias": 6,
      "partidos": 10,
      "otras_competiciones": [
        {
          "competicion": "Copa del Rey",
          "ultimo_partido": "${fechaHoy}",
          "proximo_partido": null
        }
      ],
      "fuente": "https://url-real-de-las-estadisticas",
      "fuente_calendario": "https://url-real-del-calendario",
      "tipo_fuente": "prensa",
      "fecha_noticia": "${fechaHoy}",
      "confianza": "media"
    }
  ],
  "avisos": []
}

El ejemplo solo muestra la forma. No copies sus datos si no son reales.

CAMPOS
- "partido": exactamente uno de los textos de este bloque.
- "equipo": exactamente uno de los dos equipos de ese partido.
- "futbolista": nombre completo tal como aparece en la fuente. Si solo hay un
  apellido, no inventes el nombre.
- "estado": baja, duda, sancionada, seleccion o alta.
- "motivo": explicación breve, sin diagnóstico propio.
- "regreso_estimado": fecha ISO o null.
- "fuente": URL directa y real. Sin URL, no incluyas la ficha.
- "tipo_fuente": oficial, club, prensa o api.
- "fecha_noticia": fecha de publicación ISO. Debe ser anterior ${cierre ? 'al cierre' : 'a hoy'}.
- "evidencia": cita literal breve si está verificada; null si es candidata.
- "verificado": true o false.
- "confianza": alta, media o baja.

En "equipos", una entrada por cada uno de los dos equipos de cada partido:
- "partido" y "equipo": igual que en las fichas.
- "condicion": casa o fuera, según el orden del partido.
- "porcentaje_victoria": entero de 0 a 100 en esa condición, o null.
- "victorias" y "partidos": cifras en esa condición en que se basa (de liga o,
en selecciones, oficiales).
- "otras_competiciones": lista de objetos con "competicion", "ultimo_partido"
  y "proximo_partido" (fechas ISO o null). Lista vacía si no hay.
- "fuente": URL real de la página de ESE equipo con el porcentaje de victorias y
  el calendario (estadísticas, resultados, calendario o clasificación); no valen
  previas, pronósticos, cuotas ni crónicas. No repitas la URL de los dos equipos
  salvo que sea una página con los datos de los dos. No la inventes.
- "fuente_calendario": URL real del calendario de otras competiciones si es
  distinta de "fuente"; si no, null.
- "tipo_fuente", "fecha_noticia" y "confianza": como en las fichas.

Si no encuentras nada verificable, devuelve:

{
  "jornada": ${numeroJson},
  "bloque": ${JSON.stringify(etiqueta)},
  "fecha_cierre": ${cierreJson},
  "registros": [],
  "equipos": [],
  "avisos": ["No se encontraron datos verificables para este bloque."]
}

Si no hay fichas de jugadores pero sí datos de equipo, devuelve
"registros": [] y rellena "equipos".

No devuelvas probabilidades, pronósticos, alineaciones probables ni
recomendaciones de quiniela.
No devuelvas texto fuera del JSON.`;
  }

  function leerJson(texto) {
    let limpio = limpiar(texto);
    if (!limpio) return { error: 'Pega la respuesta JSON de Claude.' };

    limpio = limpio
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();

    // A veces el modelo añade una frase antes o después del JSON: se queda lo de dentro.
    const inicio = limpio.indexOf('{');
    const fin = limpio.lastIndexOf('}');
    const entreLlaves = inicio >= 0 && fin > inicio ? limpio.slice(inicio, fin + 1) : '';
    const candidatos = entreLlaves && entreLlaves !== limpio ? [limpio, entreLlaves] : [limpio];
    let ultimoError = null;

    for (const base of candidatos) {
      const intentos = [[base, false]];
      const suave = base.replace(/[“”]/g, '"').replace(/[‘’]/g, "'");
      if (suave !== base) intentos.push([suave, true]);

      for (const [cuerpo, normalizado] of intentos) {
        try {
          const datos = JSON.parse(cuerpo);
          return normalizado ? { datos, normalizado: true } : { datos };
        } catch (error) {
          ultimoError = error;
        }
      }
    }

    return { error: 'JSON no válido: ' + (ultimoError ? ultimoError.message : 'formato desconocido') };
  }

  function resumenVacio(recibidos) {
    return {
      recibidos: recibidos || 0,
      validos: 0,
      verificados: 0,
      candidatos: 0,
      duplicados: 0,
      errores: 0,
      estados: { baja: 0, duda: 0, sancionada: 0, seleccion: 0, alta: 0 },
      equipos: 0,
      infoEquipos: 0
    };
  }

  function analizarRespuesta(texto, bloque, opciones) {
    const b = bloque || { partidos: [] };
    const o = opciones || {};
    const leido = leerJson(texto);

    if (leido.error) {
      return { ok: false, error: leido.error, errores: [], avisos: [], resumen: resumenVacio(0) };
    }

    const datos = leido.datos;
    if (!datos || typeof datos !== 'object' || Array.isArray(datos)) {
      return {
        ok: false,
        error: 'La respuesta debe ser un objeto JSON con "registros".',
        errores: [],
        avisos: [],
        resumen: resumenVacio(0)
      };
    }

    if (!Array.isArray(datos.registros)) {
      return {
        ok: false,
        error: 'La respuesta no tiene una lista "registros".',
        errores: [],
        avisos: [],
        resumen: resumenVacio(0)
      };
    }

    const esperadoJornada = o.jornada;
    if (esperadoJornada !== undefined && esperadoJornada !== null &&
        String(datos.jornada) !== String(esperadoJornada)) {
      return {
        ok: false,
        error: `La respuesta es de la jornada ${datos.jornada || 'desconocida'}; se esperaba la ${esperadoJornada}.`,
        errores: [],
        avisos: [],
        resumen: resumenVacio(datos.registros.length)
      };
    }

    const avisos = Array.isArray(datos.avisos)
      ? datos.avisos.map(a => limpiar(a)).filter(Boolean)
      : [];
    const errores = [];
    const recibidos = datos.registros.length;
    const validos = [];
    const vistos = new Set();
    const equipos = new Set();
    const estados = resumenVacio(recibidos).estados;
    let duplicados = 0;

    if (datos.bloque !== undefined && String(datos.bloque) !== String(b.etiqueta)) {
      avisos.push(`El bloque indicado (${datos.bloque}) no coincide con el esperado (${b.etiqueta}).`);
    }

    const listaPartidos = b.partidos || [];

    (datos.registros || []).forEach((registro, i) => {
      const numero = i + 1;
      if (!registro || typeof registro !== 'object' || Array.isArray(registro)) {
        errores.push(`Registro ${numero}: no es un objeto.`);
        return;
      }

      const candidatos = buscarPartido(registro.partido, listaPartidos);
      if (!candidatos.length) {
        errores.push(`Registro ${numero}: el partido "${limpiar(registro.partido) || '(vacío)'}" no está en este bloque.`);
        return;
      }
      const partido = candidatos[0];
      if (candidatos.length > 1) {
        const nombres = candidatos.map(p => `"${p.local} vs ${p.visitante}"`).join(', ');
        avisos.push(`Registro ${numero}: "${limpiar(registro.partido)}" encaja en varios partidos (${nombres}); se toma "${partido.local} vs ${partido.visitante}".`);
      }

      const equipo = limpiar(registro.equipo);
      if (normalizar(equipo) !== normalizar(partido.local) &&
          normalizar(equipo) !== normalizar(partido.visitante)) {
        errores.push(`Registro ${numero}: "${equipo || '(vacío)'}" no es uno de los equipos de "${partido.local} vs ${partido.visitante}".`);
        return;
      }

      // Acepta también respuestas antiguas con "jugadora" o "jugador".
      const futbolista = limpiar(registro.futbolista || registro.jugadora || registro.jugador);
      if (!futbolista) {
        errores.push(`Registro ${numero}: falta el nombre del futbolista.`);
        return;
      }

      const estado = estadoValido(registro.estado);
      if (!estado) {
        errores.push(`Registro ${numero}: estado no válido "${limpiar(registro.estado) || '(vacío)'}".`);
        return;
      }

      const fuente = limpiar(registro.fuente);
      if (!esUrl(fuente)) {
        errores.push(`Registro ${numero}: falta una URL real en "fuente".`);
        return;
      }

      // Clave canónica: «Betis - Rayo» y «Betis vs Rayo» son el mismo partido.
      const clave = `${normalizar(partido.local)}|${normalizar(partido.visitante)}|${normalizar(equipo)}|${normalizar(futbolista)}`;
      if (vistos.has(clave)) {
        duplicados += 1;
        avisos.push(`Registro ${numero}: "${futbolista}" está duplicado en "${partido.local} vs ${partido.visitante}".`);
        return;
      }
      vistos.add(clave);

      const confianza = CONFIANZAS.includes(normalizar(registro.confianza))
        ? normalizar(registro.confianza)
        : 'baja';
      if (!CONFIANZAS.includes(normalizar(registro.confianza))) {
        avisos.push(`Registro ${numero}: confianza no válida; se usa "baja".`);
      }

      const tipoFuente = TIPOS_FUENTE.includes(normalizar(registro.tipo_fuente))
        ? normalizar(registro.tipo_fuente)
        : 'prensa';
      if (!TIPOS_FUENTE.includes(normalizar(registro.tipo_fuente))) {
        avisos.push(`Registro ${numero}: tipo de fuente no válido; se usa "prensa".`);
      }

      const fechaNoticia = limpiar(registro.fecha_noticia) || null;
      if (!fechaNoticia) {
        avisos.push(`Registro ${numero}: falta la fecha de la noticia; no se puede comprobar contra el cierre.`);
      } else if (!/^\d{4}-\d{2}-\d{2}$/.test(fechaNoticia)) {
        avisos.push(`Registro ${numero}: la fecha de noticia no tiene formato ISO.`);
      }

      const cierre = limpiar(o.fechaCierre);
      if (fechaNoticia && cierre && fechaNoticia > cierre.slice(0, 10)) {
        avisos.push(`Registro ${numero}: la noticia es posterior al cierre (${fechaNoticia}).`);
      }

      // «Verificada» exige cita literal y fuente oficial o del club.
      const evidencia = limpiar(registro.evidencia) || null;
      let verificado = registro.verificado === true ||
        ['true', 'si'].includes(normalizar(registro.verificado));
      if (verificado && !evidencia) {
        verificado = false;
        avisos.push(`Registro ${numero}: marcada como verificada sin cita literal; queda como candidata.`);
      }
      if (verificado && tipoFuente !== 'oficial' && tipoFuente !== 'club') {
        verificado = false;
        avisos.push(`Registro ${numero}: solo una fuente oficial o del club puede verificar; queda como candidata.`);
      }

      const regreso = limpiar(registro.regreso_estimado) || null;
      if (regreso && !/^\d{4}-\d{2}-\d{2}$/.test(regreso)) {
        avisos.push(`Registro ${numero}: el regreso estimado no tiene formato ISO.`);
      }

      const limpio = {
        partido: `${partido.local} vs ${partido.visitante}`,
        equipo,
        futbolista,
        estado,
        motivo: limpiar(registro.motivo),
        regreso_estimado: regreso,
        fuente,
        tipo_fuente: tipoFuente,
        fecha_noticia: fechaNoticia,
        evidencia,
        verificado,
        confianza
      };

      validos.push(limpio);
      equipos.add(normalizar(equipo));
      estados[estado] += 1;
    });

    // Contexto de cada equipo: condición (casa o fuera), % de victorias y otras competiciones.
    const equiposInfo = [];
    const vistosEquipo = new Set();
    const listaEquipos = Array.isArray(datos.equipos) ? datos.equipos : [];
    listaEquipos.forEach((item, i) => {
      const numero = i + 1;
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        avisos.push(`Equipo ${numero}: no es un objeto.`);
        return;
      }
      const candidatos = buscarPartido(item.partido, listaPartidos);
      if (!candidatos.length) {
        avisos.push(`Equipo ${numero}: el partido "${limpiar(item.partido) || '(vacío)'}" no está en este bloque.`);
        return;
      }
      const partido = candidatos[0];
      const equipo = limpiar(item.equipo);
      // La condición sale del orden del partido, no de lo que diga el modelo.
      const condicion = normalizar(equipo) === normalizar(partido.local) ? 'casa'
        : normalizar(equipo) === normalizar(partido.visitante) ? 'fuera' : '';
      if (!condicion) {
        avisos.push(`Equipo ${numero}: "${equipo || '(vacío)'}" no es uno de los equipos de "${partido.local} vs ${partido.visitante}".`);
        return;
      }
      const clave = `${normalizar(partido.local)}|${normalizar(partido.visitante)}|${normalizar(equipo)}`;
      if (vistosEquipo.has(clave)) {
        avisos.push(`Equipo ${numero}: "${equipo}" está duplicado en "${partido.local} vs ${partido.visitante}".`);
        return;
      }
      vistosEquipo.add(clave);

      let victorias = numeroEntero(item.victorias);
      let partidosBase = numeroEntero(item.partidos);
      if (victorias !== null && partidosBase !== null && victorias > partidosBase) {
        avisos.push(`Equipo ${numero}: ${equipo} trae más victorias que partidos; se descartan las cifras.`);
        victorias = null;
        partidosBase = null;
      }
      let porcentaje = null;
      const brutoPct = limpiar(item.porcentaje_victoria);
      if (brutoPct) {
        const p = Number(brutoPct);
        if (Number.isFinite(p) && p >= 0 && p <= 100) porcentaje = Math.round(p);
        else avisos.push(`Equipo ${numero}: porcentaje de victoria no válido en ${equipo}; se descarta.`);
      }
      if (porcentaje === null && victorias !== null && partidosBase > 0) {
        porcentaje = Math.round((victorias / partidosBase) * 100);
      }
      if (porcentaje === null) {
        avisos.push(`Equipo ${numero}: ${equipo} queda sin porcentaje de victoria.`);
      }

      const fechaIso = valor => /^\d{4}-\d{2}-\d{2}$/.test(limpiar(valor)) ? limpiar(valor) : null;
      if (porcentaje !== null && victorias !== null && partidosBase > 0) {
        const calculado = Math.round((victorias / partidosBase) * 100);
        if (Math.abs(calculado - porcentaje) > 1) {
          avisos.push(`Equipo ${numero}: ${equipo}: el porcentaje (${porcentaje} %) no coincide con ${victorias} de ${partidosBase}; se usa ${calculado} %.`);
          porcentaje = calculado;
        }
      }
      const otras = [];
      (Array.isArray(item.otras_competiciones) ? item.otras_competiciones : []).forEach(c => {
        if (!c || typeof c !== 'object' || Array.isArray(c) || !limpiar(c.competicion)) return;
        const competicion = limpiar(c.competicion);
        const ultimo = fechaIso(c.ultimo_partido);
        const proximo = fechaIso(c.proximo_partido);
        if (limpiar(c.ultimo_partido) && !ultimo) {
          avisos.push(`Equipo ${numero}: ${equipo}: la fecha del último partido en ${competicion} no tiene formato ISO; se descarta.`);
        }
        if (limpiar(c.proximo_partido) && !proximo) {
          avisos.push(`Equipo ${numero}: ${equipo}: la fecha del próximo partido en ${competicion} no tiene formato ISO; se descarta.`);
        }
        otras.push({ competicion, ultimo_partido: ultimo, proximo_partido: proximo });
      });

      const fuente = limpiar(item.fuente);
      if (!esUrl(fuente)) {
        avisos.push(`Equipo ${numero}: ${equipo} no trae una URL real en "fuente".`);
      }
      const fuenteCalendarioBruta = limpiar(item.fuente_calendario);
      let fuenteCalendario = '';
      if (fuenteCalendarioBruta) {
        if (esUrl(fuenteCalendarioBruta)) fuenteCalendario = fuenteCalendarioBruta;
        else avisos.push(`Equipo ${numero}: ${equipo}: "fuente_calendario" no es una URL real; se descarta.`);
      }
      const confianza = CONFIANZAS.includes(normalizar(item.confianza))
        ? normalizar(item.confianza) : 'baja';
      const tipoFuente = TIPOS_FUENTE.includes(normalizar(item.tipo_fuente))
        ? normalizar(item.tipo_fuente) : 'prensa';
      const fechaNoticia = fechaIso(item.fecha_noticia);
      const cierreEquipo = limpiar(o.fechaCierre);
      if (fechaNoticia && cierreEquipo && fechaNoticia > cierreEquipo.slice(0, 10)) {
        avisos.push(`Equipo ${numero}: ${equipo}: la fecha de la noticia es posterior al cierre (${fechaNoticia}).`);
      }

      equiposInfo.push({
        partido: `${partido.local} vs ${partido.visitante}`,
        equipo,
        condicion,
        porcentaje_victoria: porcentaje,
        victorias,
        partidos: partidosBase,
        otras_competiciones: otras,
        fuente: esUrl(fuente) ? fuente : '',
        fuente_calendario: fuenteCalendario,
        tipo_fuente: tipoFuente,
        fecha_noticia: fechaNoticia,
        confianza
      });
    });

    // Si los dos equipos de un partido repiten la misma URL, se avisa: cada uno
    // debería enlazar a la página de sus datos.
    const fuentesPorPartido = new Map();
    equiposInfo.forEach(e => {
      if (!e.fuente) return;
      const clave = normalizar(e.partido);
      if (!fuentesPorPartido.has(clave)) fuentesPorPartido.set(clave, []);
      fuentesPorPartido.get(clave).push(e);
    });
    fuentesPorPartido.forEach(lista => {
      if (lista.length > 1 && lista.every(e => e.fuente === lista[0].fuente)) {
        avisos.push(`${lista[0].partido}: los dos equipos traen la misma URL en "fuente"; cada uno debería enlazar a la página de sus datos.`);
      }
    });

    const verificados = validos.filter(r => r.verificado).length;
    const resumen = {
      recibidos,
      validos: validos.length,
      verificados,
      candidatos: validos.length - verificados,
      duplicados,
      errores: errores.length,
      estados,
      equipos: equipos.size,
      infoEquipos: equiposInfo.length
    };

    return {
      ok: true,
      datos,
      registros: validos,
      equipos: equiposInfo,
      errores,
      avisos,
      resumen,
      normalizado: Boolean(leido.normalizado)
    };
  }

  return {
    ESTADOS,
    CONFIANZAS,
    TIPOS_FUENTE,
    bloquesDe,
    construirPrompt,
    analizarRespuesta,
    fechaHoyLocal,
    leerJson
  };
});
