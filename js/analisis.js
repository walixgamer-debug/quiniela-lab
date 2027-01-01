/* =====================================================================
   Quiniela Lab · Motor de análisis
   Sin dependencias. Se usa en el navegador (window.Analisis) y en Node
   para los tests (module.exports).
   ===================================================================== */
(function (global, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (global) global.Analisis = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const CONFIG = {
    RATING_INICIAL: 1500,   // Elo de partida para todo equipo
    VENTAJA_LOCAL: 90,      // puntos Elo que aporta jugar en casa
    K: 26,                  // sensibilidad de la actualización Elo
    PRECIO_COLUMNA: 0.75,   // € por columna (apuesta) de La Quiniela
    PRECIO_ELIGE8: 0.50,    // € por combinación de los 8 partidos del Elige 8
    MINIMO_BOLETO: 1.50,    // mínimo sellable de La Quiniela (dos apuestas)
    MINIMO_COLUMNAS: 2,     // una quiniela sencilla se cobra como dos apuestas
    MIN_FAVORITO: 3,        // partidos mínimos como favorito para fiarse del dato
    FASE2_ELO: {            // puntos de Elo que resta cada ficha de Fase 2
      baja: 40,
      sancionada: 40,
      seleccion: 30,
      duda: 15,
      alta: 0
    },
    FASE2_PESO_CANDIDATA: 0.5, // una ficha sin verificar resta la mitad
    FASE2_MAXIMO: 120,      // tope de ajuste por equipo y partido
    FASE2_GOLES_PROPIO: 400, // cada 40 puntos restan un 10 % a sus goles esperados
    FASE2_GOLES_RIVAL: 800,  // el rival suma la mitad de ese efecto
    FASE2_CONTEXTO_PCT: 2,             // Elo por cada 10 % por encima o debajo de 50
    FASE2_CONTEXTO_MIN_PARTIDOS: 5,    // partidos mínimos para fiarse del porcentaje
    FASE2_CONTEXTO_PCT_MAX: 10,        // tope del ajuste por porcentaje
    FASE2_CONTEXTO_COMPETICION: 5,     // Elo que resta cada otra competición con partido cerca
    FASE2_CONTEXTO_COMPETICION_MAX: 10, // tope del ajuste por competiciones
    FASE2_CONTEXTO_DIAS: 7,            // días alrededor de la fecha de referencia
    FASE2_CONTEXTO_MAX_SUBE: 10,       // tope de Elo que puede subir un equipo
    FASE2_CONTEXTO_MAX_BAJA: 15,       // tope de Elo que puede bajar un equipo
    MAX_COLUMNAS: 243       // tope del optimizador (3^5) para que la tabla sea legible
  };

  const ORDEN = ['1', 'X', '2'];

  /* ------------------------------------------------------------------ */
  /* Utilidades                                                          */
  /* ------------------------------------------------------------------ */

  function clamp(n, min, max) { return Math.min(max, Math.max(min, n)); }

  function redondear(n) { return Math.round(n * 100) / 100; }

  function aNumero(valor) {
    if (valor === null || valor === undefined || valor === '') return null;
    const n = Number(String(valor).replace(',', '.'));
    return Number.isFinite(n) ? n : null;
  }

  /** Deja cada posición con una cadena tipo "1", "1X", "X2", "1X2" (subconjunto de 1X2). */
  function normalizarSignos(signos) {
    const salida = [];
    for (let i = 0; i < 15; i++) {
      const bruto = String((signos && signos[i]) || '').toUpperCase().replace(/[^1X2]/g, '');
      salida.push(ORDEN.filter(c => bruto.includes(c)).join(''));
    }
    return salida;
  }

  function signosDe(valor) { return normalizarSignos([valor])[0]; }

  /* El pleno del boleto no lleva goles exactos: 0, 1, 2 y M (3 o más).
     Se guarda M como 3 para poder compararlo, pero siempre se muestra «M». */
  const GOLES_M = 3;

  function normalizarGolPleno(valor) {
    if (valor === null || valor === undefined || valor === '') return null;
    const texto = String(valor).trim().toUpperCase();
    if (texto === 'M' || texto === '3+' || texto === '+3') return GOLES_M;
    const n = aNumero(texto);
    if (n === null || n < 0) return null;
    return clamp(Math.round(n), 0, GOLES_M);
  }

  function etiquetaGoles(valor) {
    const n = normalizarGolPleno(valor);
    if (n === null) return '';
    return n >= GOLES_M ? 'M' : String(n);
  }

  function textoPleno(valor) {
    const pleno = normalizarPleno(valor);
    return pleno ? `${etiquetaGoles(pleno.local)}-${etiquetaGoles(pleno.visitante)}` : '';
  }

  /** Goles de la rejilla que cubre una casilla del pleno: M abarca 3, 4, 5 y 6. */
  function golesDePleno(valor) {
    const n = normalizarGolPleno(valor);
    if (n === null) return [];
    return n >= GOLES_M
      ? Array.from({ length: Math.max(0, MAX_GOLES - GOLES_M + 1) }, (_, i) => GOLES_M + i)
      : [n];
  }

  function normalizarPleno(valor) {
    if (!valor) return null;
    const local = normalizarGolPleno(valor.local);
    const visitante = normalizarGolPleno(valor.visitante);
    if (local === null || visitante === null) return null;
    return { local, visitante };
  }

  /** Probabilidad de un pleno de boleto: suma todos los marcadores que cubre la M. */
  function probabilidadPleno(marcador, prediccion) {
    const pleno = normalizarPleno(prediccion);
    if (!pleno || !marcador || !Array.isArray(marcador.matriz)) return 0;
    let total = 0;
    golesDePleno(pleno.local).forEach(gl => {
      const fila = marcador.matriz[gl];
      if (!fila) return;
      golesDePleno(pleno.visitante).forEach(gv => { total += fila[gv] || 0; });
    });
    return total;
  }

  /** Lee un boleto pegado: 14 signos (1, X, 2, 1X…) y, opcional, el pleno al final. */
  function leerBoletoTexto(texto) {
    let limpio = String(texto || '').trim();
    let jornada = null;
    // Acepta también la línea de la carga masiva: «8 | 1 X 2 … | 1-2».
    const prefijo = limpio.match(/^(?:jornada\s*)?(\d+)\s*[|;]\s*/i);
    if (prefijo) {
      jornada = Number(prefijo[1]);
      limpio = limpio.slice(prefijo[0].length);
    }
    limpio = limpio.replace(/[;,|]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!limpio) return { error: 'Pega tu quiniela: 14 signos y, si quieres, el marcador del pleno.' };
    const piezas = limpio.split(' ');
    let pleno = null;
    if (/^(?:\d+|M)-(?:\d+|M)$/i.test(piezas[piezas.length - 1])) {
      const [gl, gv] = piezas.pop().split('-').map(normalizarGolPleno);
      pleno = { local: gl, visitante: gv };
    }
    if (piezas.length !== 14) {
      return {
        error: `He leído ${piezas.length} ${piezas.length === 1 ? 'casilla' : 'casillas'} de signos y necesito 14` +
          ' (el pleno, si lo pones, va al final como 2-1; con 3 o más goles, M-1).'
      };
    }
    const invalidas = piezas.filter(s => !/^[1X2]{1,3}$/.test(s.toUpperCase()));
    if (invalidas.length) {
      return { error: `No entiendo ${invalidas.slice(0, 3).map(s => `«${s}»`).join(', ')}. Usa 1, X, 2 o una combinación como 1X.` };
    }
    return { signos: piezas.map(s => normalizarSignos([s])[0]), pleno, jornada };
  }

  /**
   * Lee varias quinielas pegadas, una por línea: «jornada | 14 signos | pleno | elige8».
   * No toca el estado: devuelve las filas válidas, las jornadas que ya existían
   * y los errores con su número de línea.
   */
  function interpretarQuinielas(texto, jornadas, existentes) {
    const filas = [];
    const errores = [];
    const saltadas = [];
    const ya = new Set((existentes || []).map(String));
    const lista = (jornadas || []).slice();

    String(texto || '').split(/\r?\n/).forEach((linea, i) => {
      const limpia = linea.trim();
      if (!limpia || limpia.startsWith('#') || /^jornada\s*\|/i.test(limpia)) return;

      const partes = limpia.split(/[|;]/).map(p => p.trim());
      if (partes.length < 2) {
        errores.push(`Línea ${i + 1}: usa «jornada | signos | pleno | elige8 (opcional)».`);
        return;
      }

      const ref = partes[0].replace(/^jornada\s*/i, '').trim();
      const jornada = lista.find(j => String(j.id) === ref || String(j.numero) === ref);
      if (!jornada) {
        errores.push(`Línea ${i + 1}: no encuentro la jornada «${partes[0]}».`);
        return;
      }
      if (jornada.jugada === false) {
        errores.push(`Línea ${i + 1}: la jornada ${jornada.numero || jornada.id} no tiene resultados.`);
        return;
      }
      if (ya.has(String(jornada.id))) {
        saltadas.push(jornada);
        return;
      }

      const leido = leerBoletoTexto(partes.slice(1, 3).join(' '));
      if (leido.error) {
        errores.push(`Línea ${i + 1} (jornada ${jornada.numero || jornada.id}): ${leido.error}`);
        return;
      }
      let elige8 = null;
      if (partes[3]) {
        const leidoE8 = normalizarElige8(partes[3]);
        if (!leidoE8 || leidoE8.error) {
          errores.push(`Línea ${i + 1} (jornada ${jornada.numero || jornada.id}): ${leidoE8 ? leidoE8.error : 'revisa el Elige 8.'}`);
          return;
        }
        elige8 = leidoE8.indices;
      }
      filas.push({ jornadaId: jornada.id, numero: jornada.numero, signos: leido.signos, pleno: leido.pleno, elige8 });
      ya.add(String(jornada.id));
    });

    return { filas, errores, saltadas };
  }

  function sumaProbabilidad(probs, signos) {
    let total = 0;
    if (signos.includes('1')) total += probs.p1;
    if (signos.includes('X')) total += probs.pX;
    if (signos.includes('2')) total += probs.p2;
    return total;
  }

  function entropia(probs) {
    return ORDEN.reduce((acc, signo) => {
      const p = probs['p' + signo];
      return p > 0 ? acc - p * Math.log2(p) : acc;
    }, 0);
  }

  /* ------------------------------------------------------------------ */
  /* Modelo de probabilidad (Elo + ventaja de campo + empate)            */
  /* ------------------------------------------------------------------ */

  /**
   * Convierte una diferencia de rating en probabilidades 1X2.
   * El empate se modela con una campana: máxima probabilidad cuando los
   * equipos están igualados y cae rápido cuando hay diferencia.
   */
  function probabilidades(ratingLocal, ratingVisitante) {
    const diff = (ratingLocal + CONFIG.VENTAJA_LOCAL) - ratingVisitante;
    const esperado = 1 / (1 + Math.pow(10, -diff / 400)); // 0..1 (1 = gana siempre)
    const pX = 0.30 * Math.exp(-Math.pow(diff / 220, 2));
    const resto = 1 - pX;
    const p1 = resto * esperado;
    const p2 = resto - p1;
    const recortado = {
      p1: clamp(p1, 0.005, 0.985),
      pX: clamp(pX, 0.005, 0.985),
      p2: clamp(p2, 0.005, 0.985)
    };
    const suma = recortado.p1 + recortado.pX + recortado.p2;
    return {
      p1: recortado.p1 / suma,
      pX: recortado.pX / suma,
      p2: recortado.p2 / suma
    };
  }

  function signoProbable(probs) {
    let signo = '1';
    let prob = probs.p1;
    if (probs.pX > prob) { signo = 'X'; prob = probs.pX; }
    if (probs.p2 > prob) { signo = '2'; prob = probs.p2; }
    return { signo, prob };
  }

  function signoDeMarcador(local, visitante) {
    if (local > visitante) return '1';
    if (local === visitante) return 'X';
    return '2';
  }

  /* ------------------------------------------------------------------ */
  /* Pleno al 15: la casilla 15 pide el marcador exacto, no un 1X2        */
  /* ------------------------------------------------------------------ */

  const MAX_GOLES = 6;

  function poisson(k, lambda) {
    if (lambda <= 0) return k === 0 ? 1 : 0;
    let p = Math.exp(-lambda);
    for (let i = 1; i <= k; i++) p *= lambda / i;
    return p;
  }

  function ratioConSuavizado(goles, partidos, media) {
    const referencia = media > 0 ? media : 1;
    return ((goles || 0) + 3 * referencia) / ((partidos || 0) + 3) / referencia;
  }

  /**
   * Probabilidad de cada marcador (Poisson): fuerza ofensiva y defensiva de
   * cada equipo suavizada hacia la media de la liga, más ventaja de campo.
   */
  function marcadorProbable(local, visitante, modelo, ajuste) {
    const liga = (modelo && modelo.resumen && modelo.resumen.liga) || { mediaCasa: 1.4, mediaFuera: 1.1, partidos: 0 };
    const eqL = modelo && modelo.equipos ? modelo.equipos[local] : null;
    const eqV = modelo && modelo.equipos ? modelo.equipos[visitante] : null;

    const ataqueCasa = eqL ? ratioConSuavizado(eqL.golesFavorCasa, eqL.comoLocal, liga.mediaCasa) : 1;
    const defensaCasa = eqL ? ratioConSuavizado(eqL.golesContraCasa, eqL.comoLocal, liga.mediaFuera) : 1;
    const ataqueFuera = eqV ? ratioConSuavizado(eqV.golesFavorFuera, eqV.comoVisitante, liga.mediaFuera) : 1;
    const defensaFuera = eqV ? ratioConSuavizado(eqV.golesContraFuera, eqV.comoVisitante, liga.mediaCasa) : 1;

    // Ajuste de Fase 2: el equipo con bajas marca menos y concede algo más.
    // Un contexto con Elo a favor llega como puntos negativos y hace lo contrario.
    const puntosLocal = ajuste && Number.isFinite(Number(ajuste.local)) ? Number(ajuste.local) : 0;
    const puntosVisitante = ajuste && Number.isFinite(Number(ajuste.visitante)) ? Number(ajuste.visitante) : 0;
    const ataqueAjustadoLocal = 1 - puntosLocal / CONFIG.FASE2_GOLES_PROPIO;
    const ataqueAjustadoVisitante = 1 - puntosVisitante / CONFIG.FASE2_GOLES_PROPIO;
    const rivalMejoraLocal = 1 + puntosVisitante / CONFIG.FASE2_GOLES_RIVAL;
    const rivalMejoraVisitante = 1 + puntosLocal / CONFIG.FASE2_GOLES_RIVAL;

    const lambdaLocal = clamp(liga.mediaCasa * ataqueCasa * defensaFuera * ataqueAjustadoLocal * rivalMejoraLocal, 0.15, 4.5);
    const lambdaVisitante = clamp(liga.mediaFuera * ataqueFuera * defensaCasa * ataqueAjustadoVisitante * rivalMejoraVisitante, 0.15, 4.5);

    const rejilla = [];
    let total = 0;
    for (let gl = 0; gl <= MAX_GOLES; gl++) {
      rejilla.push([]);
      for (let gv = 0; gv <= MAX_GOLES; gv++) {
        const p = poisson(gl, lambdaLocal) * poisson(gv, lambdaVisitante);
        rejilla[gl].push(p);
        total += p;
      }
    }
    const matriz = rejilla.map(fila => fila.map(p => p / total));
    const candidatos = [];
    for (let gl = 0; gl <= MAX_GOLES; gl++) {
      for (let gv = 0; gv <= MAX_GOLES; gv++) candidatos.push({ local: gl, visitante: gv, prob: matriz[gl][gv] });
    }
    candidatos.sort((a, b) => b.prob - a.prob);

    // El boleto no distingue 3, 4 o 5 goles: la mejor jugada es la casilla
    // (0/1/2/M) con más probabilidad, no el marcador exacto más probable.
    const casillasBoleto = [];
    [0, 1, 2, GOLES_M].forEach(gl => {
      [0, 1, 2, GOLES_M].forEach(gv => {
        casillasBoleto.push({
          local: gl,
          visitante: gv,
          prob: probabilidadPleno({ matriz }, { local: gl, visitante: gv })
        });
      });
    });
    casillasBoleto.sort((a, b) => b.prob - a.prob);

    return {
      local,
      visitante,
      lambdaLocal,
      lambdaVisitante,
      matriz,
      mejor: candidatos[0],
      alternativas: candidatos.slice(0, 5),
      mejorBoleto: casillasBoleto[0],
      alternativasBoleto: casillasBoleto.slice(0, 5)
    };
  }

  /* ------------------------------------------------------------------ */
  /* Construcción del modelo a partir de las jornadas                    */
  /* ------------------------------------------------------------------ */

  function crearEquipo(nombre) {
    return {
      nombre,
      pj: 0, victorias: 0, empates: 0, derrotas: 0,
      golesFavor: 0, golesContra: 0, puntos: 0,
      golesFavorCasa: 0, golesContraCasa: 0, golesFavorFuera: 0, golesContraFuera: 0,
      comoFavorito: 0, fallosComoFavorito: 0,
      victoriasSinFavoritismo: 0,
      comoLocal: 0, victoriasLocal: 0, comoVisitante: 0, victoriasVisitante: 0
    };
  }

  function anotarEquipo(equipo, puntos, golesFavor, golesContra, esLocal) {
    equipo.pj += 1;
    equipo.puntos += puntos * 2; // 1 = victoria, 0.5 = empate -> 2 / 1 puntos
    if (puntos === 1) equipo.victorias += 1;
    else if (puntos === 0.5) equipo.empates += 1;
    else equipo.derrotas += 1;
    if (golesFavor !== null && golesContra !== null) {
      equipo.golesFavor += golesFavor;
      equipo.golesContra += golesContra;
      if (esLocal) {
        equipo.golesFavorCasa += golesFavor;
        equipo.golesContraCasa += golesContra;
      } else {
        equipo.golesFavorFuera += golesFavor;
        equipo.golesContraFuera += golesContra;
      }
    }
    if (esLocal) {
      equipo.comoLocal += 1;
      if (puntos === 1) equipo.victoriasLocal += 1;
    } else {
      equipo.comoVisitante += 1;
      if (puntos === 1) equipo.victoriasVisitante += 1;
    }
  }

  /**
   * Valida una jornada de resultados antes de guardarla: 15 partidos,
   * equipos y signo en todos, y los dos goles o ninguno. Así una jornada
   * parcial o un CSV incompleto no contaminan el Elo ni el diagnóstico.
   */
  function validarJornadaResultados(jornada) {
    const partidos = jornada && Array.isArray(jornada.partidos) ? jornada.partidos : [];
    if (partidos.length !== 15) {
      return {
        error: `La jornada tiene ${partidos.length} ${partidos.length === 1 ? 'partido' : 'partidos'}; necesita 15.`
      };
    }

    const sinEquipos = [];
    const sinSigno = [];
    const golesIncompletos = [];
    const golesInvalidos = [];

    partidos.forEach((m, i) => {
      const local = String((m && m.local) || '').trim();
      const visitante = String((m && m.visitante) || '').trim();
      const signo = String((m && m.signo) || '').toUpperCase();
      if (!local || !visitante) sinEquipos.push(i + 1);
      if (!ORDEN.includes(signo)) sinSigno.push(i + 1);

      const gl = m ? m.golesLocal : '';
      const gv = m ? m.golesVisitante : '';
      const glVacio = gl === '' || gl === null || gl === undefined;
      const gvVacio = gv === '' || gv === null || gv === undefined;
      if (glVacio !== gvVacio) {
        golesIncompletos.push(i + 1);
      } else if (!glVacio) {
        const ngl = Number(gl);
        const ngv = Number(gv);
        if (!Number.isInteger(ngl) || !Number.isInteger(ngv) || ngl < 0 || ngv < 0 || ngl > 15 || ngv > 15) {
          golesInvalidos.push(i + 1);
        }
      }
    });

    const donde = lista => lista.slice(0, 8).join(', ') + (lista.length > 8 ? '…' : '');
    if (sinEquipos.length) return { error: `Completa local y visitante en las casillas ${donde(sinEquipos)}.` };
    if (sinSigno.length) return { error: `Elige 1, X o 2 en las casillas ${donde(sinSigno)}.` };
    if (golesIncompletos.length) return { error: `Pon los dos goles o ninguno en las casillas ${donde(golesIncompletos)}.` };
    if (golesInvalidos.length) return { error: `Revisa los goles de las casillas ${donde(golesInvalidos)} (0 a 15).` };
    return { ok: true };
  }

  /**
   * Qué jornadas hay que sincronizar: siempre desde la 1 hasta la próxima que
   * se juega (o la que se está jugando). Una jornada con equipos y algún
   * partido sin signo cuenta como pendiente; si todas están completas, la
   * siguiente. Las jornadas sin equipos se ignoran.
   */
  function rangoSincronizacion(jornadas) {
    const lista = (Array.isArray(jornadas) ? jornadas : [])
      .filter(j => j && Array.isArray(j.partidos) && j.partidos.length);

    const numeros = [];
    let pendiente = null;

    lista.forEach(jornada => {
      const numero = Math.round(Number(jornada.numero));
      if (!Number.isFinite(numero) || numero < 1) return;

      const conEquipos = jornada.partidos.filter(m => m
        && String(m.local || '').trim()
        && String(m.visitante || '').trim());
      if (!conEquipos.length) return;

      numeros.push(numero);
      const completa = conEquipos.every(m => ORDEN.includes(String(m.signo || '').toUpperCase()));
      if (!completa && (pendiente === null || numero < pendiente)) pendiente = numero;
    });

    if (!numeros.length) return { desde: 1, hasta: 1, proxima: null, motivo: 'sinDatos' };
    if (pendiente !== null) {
      return { desde: 1, hasta: pendiente, proxima: pendiente, motivo: 'pendiente' };
    }
    const siguiente = Math.max(...numeros) + 1;
    return { desde: 1, hasta: siguiente, proxima: siguiente, motivo: 'siguiente' };
  }

  /**
   * Recorre las jornadas en orden cronológico. Para cada partido guarda las
   * probabilidades calculadas ANTES de conocer el resultado (así no hay
   * trampa: el modelo no "ve" el resultado que tiene que explicar).
   */
  function construirModelo(jornadas) {
    const modelo = {
      jornadas: [],
      porJornada: {},
      pendientes: {},
      equipos: {},
      partidos: [],
      ratingsFinales: {},
      resumen: null
    };

    const lista = (Array.isArray(jornadas) ? jornadas : [])
      .filter(j => j && Array.isArray(j.partidos))
      .slice()
      .sort((a, b) => {
        const f = String(a.fecha || '').localeCompare(String(b.fecha || ''));
        return f !== 0 ? f : (Number(a.numero) || 0) - (Number(b.numero) || 0);
      });

    const ratings = {};
    const liga = { golesCasa: 0, golesFuera: 0, partidos: 0 };

    lista.forEach(jornada => {
      const id = String(jornada.id || ('j' + (jornada.numero || '')));
      const filas = jornada.partidos
        .map((m, i) => ({ ...m, indice: i + 1 }))
        .filter(m => m.local && m.visitante && ORDEN.includes(String(m.signo || '').toUpperCase()));

      modelo.porJornada[id] = [];

      if (filas.length === 0) {
        // Jornada futura / sin resultados: se guarda para el optimizador.
        modelo.pendientes[id] = jornada.partidos
          .map((m, i) => ({
            indice: i + 1,
            local: m.local,
            visitante: m.visitante,
            // El pronóstico del proveedor se guarda aparte: es información,
            // nunca un resultado ni una probabilidad del modelo.
            pronostico: String(m.pronostico || '').toUpperCase()
          }))
          .filter(m => m.local && m.visitante);
        modelo.jornadas.push({
          id, numero: jornada.numero, fecha: jornada.fecha,
          jugada: false, partidos: jornada.partidos.length, sorpresas: 0
        });
        return;
      }

      const registros = [];
      const conteoSignos = { '1': 0, 'X': 0, '2': 0 };
      let sorpresas = 0;

      filas.forEach(m => {
        const nombreLocal = String(m.local).trim();
        const nombreVisitante = String(m.visitante).trim();
        const signoReal = String(m.signo).toUpperCase();
        const golesLocal = aNumero(m.golesLocal);
        const golesVisitante = aNumero(m.golesVisitante);
        if (golesLocal !== null && golesVisitante !== null) {
          liga.golesCasa += golesLocal;
          liga.golesFuera += golesVisitante;
          liga.partidos += 1;
        }

        if (!modelo.equipos[nombreLocal]) modelo.equipos[nombreLocal] = crearEquipo(nombreLocal);
        if (!modelo.equipos[nombreVisitante]) modelo.equipos[nombreVisitante] = crearEquipo(nombreVisitante);
        const eqLocal = modelo.equipos[nombreLocal];
        const eqVisitante = modelo.equipos[nombreVisitante];

        const ratingLocal = ratings[nombreLocal] !== undefined ? ratings[nombreLocal] : CONFIG.RATING_INICIAL;
        const ratingVisitante = ratings[nombreVisitante] !== undefined ? ratings[nombreVisitante] : CONFIG.RATING_INICIAL;

        const probs = probabilidades(ratingLocal, ratingVisitante);
        const pred = signoProbable(probs);
        const esSorpresa = pred.signo !== signoReal;
        if (esSorpresa) sorpresas += 1;
        conteoSignos[signoReal] += 1;

        // Favorito = el equipo al que el modelo da más probabilidad de GANAR,
        // y solo si esa victoria es el signo más probable del partido.
        const favorito = pred.signo === '1' ? nombreLocal : (pred.signo === '2' ? nombreVisitante : null);

        const puntosLocal = signoReal === '1' ? 1 : (signoReal === 'X' ? 0.5 : 0);

        anotarEquipo(eqLocal, puntosLocal, golesLocal, golesVisitante, true);
        anotarEquipo(eqVisitante, 1 - puntosLocal, golesVisitante, golesLocal, false);

        if (favorito) {
          const equipoFavorito = favorito === nombreLocal ? eqLocal : eqVisitante;
          equipoFavorito.comoFavorito += 1;
          const ganoElFavorito =
            (favorito === nombreLocal && signoReal === '1') ||
            (favorito === nombreVisitante && signoReal === '2');
          if (!ganoElFavorito) equipoFavorito.fallosComoFavorito += 1;
        }

        if (signoReal === '1' && favorito !== nombreLocal) eqLocal.victoriasSinFavoritismo += 1;
        if (signoReal === '2' && favorito !== nombreVisitante) eqVisitante.victoriasSinFavoritismo += 1;

        // Actualización Elo (los goles amplifican el cambio).
        const diff = (ratingLocal + CONFIG.VENTAJA_LOCAL) - ratingVisitante;
        const esperadoLocal = 1 / (1 + Math.pow(10, -diff / 400));
        let k = CONFIG.K;
        if (golesLocal !== null && golesVisitante !== null) {
          k *= clamp(1 + 0.5 * (Math.abs(golesLocal - golesVisitante) - 1), 1, 1.75);
        }
        const delta = k * (puntosLocal - esperadoLocal);
        ratings[nombreLocal] = ratingLocal + delta;
        ratings[nombreVisitante] = ratingVisitante - delta;

        registros.push({
          jornadaId: id,
          numero: jornada.numero,
          fecha: jornada.fecha,
          indice: m.indice,
          local: nombreLocal,
          visitante: nombreVisitante,
          signo: signoReal,
          golesLocal,
          golesVisitante,
          probs,
          signoProbable: pred.signo,
          probSignoProbable: pred.prob,
          favorito,
          esSorpresa,
          ratingLocal,
          ratingVisitante
        });
      });

      modelo.porJornada[id] = registros;
      modelo.partidos = modelo.partidos.concat(registros);
      modelo.jornadas.push({
        id,
        numero: jornada.numero,
        fecha: jornada.fecha,
        jugada: true,
        partidos: registros.length,
        sorpresas
      });
    });

    const jugadas = modelo.jornadas.filter(j => j.jugada);
    const totalSignos = { '1': 0, 'X': 0, '2': 0 };
    modelo.partidos.forEach(p => { totalSignos[p.signo] += 1; });
    const totalPartidos = modelo.partidos.length;
    const totalSorpresas = modelo.partidos.filter(p => p.esSorpresa).length;

    modelo.resumen = {
      jornadas: jugadas.length,
      jornadasPendientes: modelo.jornadas.filter(j => !j.jugada).length,
      partidos: totalPartidos,
      equipos: Object.keys(modelo.equipos).length,
      sorpresas: totalSorpresas,
      tasaSorpresa: totalPartidos ? totalSorpresas / totalPartidos : 0,
      mediaSorpresasPorJornada: jugadas.length ? totalSorpresas / jugadas.length : 0,
      signos: ORDEN.reduce((acc, s) => {
        acc[s] = { n: totalSignos[s], pct: totalPartidos ? totalSignos[s] / totalPartidos : 0 };
        return acc;
      }, {}),
      liga: {
        partidos: liga.partidos,
        mediaCasa: liga.partidos ? liga.golesCasa / liga.partidos : 1.4,
        mediaFuera: liga.partidos ? liga.golesFuera / liga.partidos : 1.1
      }
    };
    modelo.ratingsFinales = ratings;
    return modelo;
  }

  /* ------------------------------------------------------------------ */
  /* Equipos: quién falla, quién rompe las quinielas                     */
  /* ------------------------------------------------------------------ */

  function diagnosticarEquipos(modelo) {
    const filas = Object.keys(modelo.equipos).map(nombre => {
      const e = modelo.equipos[nombre];
      const pj = e.pj || 1;
      const tieneMuestra = e.comoFavorito >= CONFIG.MIN_FAVORITO;
      const tasaFallo = tieneMuestra ? e.fallosComoFavorito / e.comoFavorito : null;
      const tasaImprevisible = e.victoriasSinFavoritismo / pj;
      const riesgo = 0.7 * (tasaFallo === null ? 0.45 : tasaFallo) + 0.3 * tasaImprevisible;
      return {
        nombre,
        pj: e.pj,
        victorias: e.victorias,
        empates: e.empates,
        derrotas: e.derrotas,
        puntos: e.puntos / 2,
        golesFavor: e.golesFavor,
        golesContra: e.golesContra,
        diferencia: e.golesFavor - e.golesContra,
        pctVictorias: e.victorias / pj,
        comoFavorito: e.comoFavorito,
        fallosComoFavorito: e.fallosComoFavorito,
        tasaFallo,
        victoriasSinFavoritismo: e.victoriasSinFavoritismo,
        tasaImprevisible,
        riesgo,
        rating: modelo.ratingsFinales[nombre] !== undefined ? modelo.ratingsFinales[nombre] : CONFIG.RATING_INICIAL
      };
    });
    filas.sort((a, b) => b.riesgo - a.riesgo);
    return filas;
  }

  /* ------------------------------------------------------------------ */
  /* Evaluación de una quiniela rellenada                                */
  /* ------------------------------------------------------------------ */

  function evaluarQuiniela(quiniela, modelo) {
    const jugados = modelo.porJornada[quiniela.jornadaId] || [];
    if (jugados.length === 0) return null;

    const signos = normalizarSignos(quiniela.signos);
    const detalle = jugados.map((p, i) => {
      const esPleno = i >= 14; // la casilla 15 es el Pleno al 15: marcador exacto
      const elegidos = esPleno ? '' : (signos[i] || '');
      const q = elegidos ? sumaProbabilidad(p.probs, elegidos) : 0;
      return {
        ...p,
        esPleno,
        elegidos,
        cubierto: !esPleno && elegidos.includes(p.signo),
        doble: elegidos.length > 1,
        q,
        entropia: entropia(p.probs)
      };
    });

    const deSignos = detalle.filter(d => !d.esPleno);
    const partidoPleno = detalle.find(d => d.esPleno) || null;
    const prediccion = normalizarPleno(quiniela.pleno);
    const pleno = partidoPleno ? {
      partido: partidoPleno,
      prediccion,
      resultado: (partidoPleno.golesLocal !== null && partidoPleno.golesVisitante !== null)
        ? { local: partidoPleno.golesLocal, visitante: partidoPleno.golesVisitante }
        : null,
      texto: textoPleno(prediccion),
      exacto: Boolean(
        prediccion && partidoPleno.golesLocal !== null && partidoPleno.golesVisitante !== null &&
        etiquetaGoles(prediccion.local) === etiquetaGoles(partidoPleno.golesLocal) &&
        etiquetaGoles(prediccion.visitante) === etiquetaGoles(partidoPleno.golesVisitante)
      ),
      aciertoSigno: Boolean(
        prediccion && partidoPleno.signo &&
        signoDeMarcador(prediccion.local, prediccion.visitante) === partidoPleno.signo
      )
    } : null;

    const aciertosSignos = deSignos.filter(d => d.cubierto).length;
    const aciertos = aciertosSignos + (pleno && pleno.exacto ? 1 : 0);
    const columnas = deSignos.reduce((acc, d) => acc * Math.max(1, d.elegidos.length), 1);
    const coberturaProb = deSignos.reduce((acc, d) => acc * (d.elegidos.length ? d.q : 0), 1);
    const sinRellenar = deSignos.filter(d => d.elegidos.length === 0).length
      + (pleno && !pleno.prediccion ? 1 : 0);

    const seleccionE8 = normalizarElige8(quiniela.elige8);
    const elige8 = seleccionE8 && !seleccionE8.error
      ? (() => {
        const partidosE8 = seleccionE8.indices.map(indice => detalle[indice - 1]).filter(Boolean);
        const aciertosE8 = partidosE8.filter(d => d.cubierto).length;
        const columnasE8 = partidosE8.reduce((acc, d) => acc * Math.max(1, d.elegidos.length), 1);
        return {
          indices: seleccionE8.indices,
          aciertos: aciertosE8,
          total: partidosE8.length,
          completo: partidosE8.length === seleccionE8.indices.length && aciertosE8 === partidosE8.length,
          columnas: columnasE8,
          coste: redondear(columnasE8 * CONFIG.PRECIO_ELIGE8)
        };
      })()
      : null;

    const coste = costeBoleto(columnas, elige8 ? elige8.columnas : 0);

    return {
      quinielaId: quiniela.id,
      jornadaId: quiniela.jornadaId,
      nombre: quiniela.nombre || 'Quiniela',
      aciertos,
      aciertosSignos,
      fallos: detalle.length - aciertos,
      total: detalle.length,
      sinRellenar,
      columnas,
      coste: coste.quiniela,
      coberturaProb,
      pleno,
      elige8,
      costeTotal: coste.total,
      detalle
    };
  }

  /* ------------------------------------------------------------------ */
  /* Diagnóstico global: la mayor debilidad de tus quinielas             */
  /* ------------------------------------------------------------------ */

  function diagnosticoGlobal(evaluaciones) {
    const filas = [];
    (evaluaciones || []).forEach(ev => {
      // El pleno al 15 se analiza aparte: no es un signo 1X2.
      if (ev && Array.isArray(ev.detalle)) filas.push(...ev.detalle.filter(d => !d.esPleno));
    });
    if (filas.length === 0) return null;

    const plenos = (evaluaciones || [])
      .map(ev => ev && ev.pleno)
      .filter(p => p && p.prediccion && p.resultado);
    const exactosPleno = plenos.filter(p => p.exacto).length;
    const signosPleno = plenos.filter(p => p.aciertoSigno).length;

    // Las casillas vacías también son fallos: cuentan en el total y en la
    // frecuencia real, no se descartan (el editor ya las presenta como fallo).
    const total = filas.length;
    const cubiertos = filas.filter(f => f.cubierto).length;
    const cobertura = total ? cubiertos / total : 0;

    const porResultado = ORDEN.reduce((acc, s) => {
      const grupo = filas.filter(f => f.signo === s);
      acc[s] = {
        n: grupo.length,
        cubiertos: grupo.filter(f => f.cubierto).length,
        tasa: grupo.length ? grupo.filter(f => f.cubierto).length / grupo.length : null
      };
      return acc;
    }, {});

    const elecciones = { '1': 0, 'X': 0, '2': 0 };
    filas.forEach(f => {
      const elegidos = f.elegidos || '';
      ORDEN.forEach(s => { if (elegidos.includes(s)) elecciones[s] += 1; });
    });

    const sorpresas = filas.filter(f => f.esSorpresa);
    const normales = filas.filter(f => !f.esSorpresa);
    const tasaSorpresa = sorpresas.length ? sorpresas.filter(f => f.cubierto).length / sorpresas.length : null;
    const tasaNormal = normales.length ? normales.filter(f => f.cubierto).length / normales.length : null;

    const fijos = filas.filter(f => f.elegidos && f.elegidos.length === 1 && f.probSignoProbable >= 0.55);
    const tasaFijos = fijos.length ? fijos.filter(f => f.cubierto).length / fijos.length : null;

    const porPosicion = [];
    for (let i = 1; i <= 15; i++) {
      const grupo = filas.filter(f => f.indice === i);
      if (grupo.length) {
        porPosicion.push({
          indice: i,
          n: grupo.length,
          fallos: grupo.filter(f => !f.cubierto).length,
          tasa: grupo.filter(f => !f.cubierto).length / grupo.length
        });
      }
    }

    const debilidades = [];
    const frecuenciaX = porResultado.X.n / (total || 1);
    const coberturaX = elecciones.X / (total || 1);

    if (porResultado.X.n >= 4 && coberturaX < frecuenciaX - 0.03) {
      const perdidos = porResultado.X.n - porResultado.X.cubiertos;
      debilidades.push({
        id: 'empates',
        titulo: 'Infravaloras el empate',
        detalle: `El empate salió en ${porResultado.X.n} de ${total} partidos (${pct(frecuenciaX)}), pero solo lo llevabas en el ${pct(coberturaX)} de tus casillas. Dejaste ${perdidos} empates sin cubrir. Es un patrón global: en partidos igualados la X es una opción real, pero no significa mantener una X en un partido con favorito claro.`,
        fuerza: (frecuenciaX - coberturaX) / Math.max(frecuenciaX, 0.01) * (0.6 + 0.4 * Math.min(1, porResultado.X.n / 12))
      });
    }

    if (tasaSorpresa !== null && tasaNormal !== null && sorpresas.length >= 4 && tasaSorpresa < tasaNormal - 0.05) {
      debilidades.push({
        id: 'sorpresas',
        titulo: 'No cubres las sorpresas',
        detalle: `Aciertas el ${pct(tasaNormal)} de los partidos "de manual" pero solo el ${pct(tasaSorpresa)} de los ${sorpresas.length} partidos en los que no ganó el favorito. Ahí se pierden las quinielas.`,
        fuerza: (tasaNormal - tasaSorpresa) * (0.7 + 0.3 * Math.min(1, sorpresas.length / 10))
      });
    }

    if (fijos.length >= 4 && tasaFijos !== null && tasaFijos < cobertura - 0.03) {
      debilidades.push({
        id: 'fijos',
        titulo: 'Demasiada confianza en tus fijos',
        detalle: `En ${fijos.length} casillas pusiste un único signo en un partido "claro" y solo acertaste el ${pct(tasaFijos)}, por debajo de tu media (${pct(cobertura)}). Tus fijos no son tan seguros como crees.`,
        fuerza: (cobertura - tasaFijos) * (0.6 + 0.4 * Math.min(1, fijos.length / 12))
      });
    }

    const sesgo1 = elecciones['1'] / (total || 1) - porResultado['1'].n / (total || 1);
    if (sesgo1 > 0.08) {
      debilidades.push({
        id: 'sesgo-local',
        titulo: 'Sesgo hacia el local',
        detalle: `El ${pct(elecciones['1'] / (total || 1))} de tus casillas son un "1", pero el local solo ganó el ${pct(porResultado['1'].n / (total || 1))} de las veces. Estás regalando partidos por apostar de más a los de casa.`,
        fuerza: sesgo1
      });
    }

    const peorPosicion = porPosicion
      .filter(p => p.n >= 3 && p.tasa > Math.max(0.55, (1 - cobertura) + 0.15))
      .sort((a, b) => b.tasa - a.tasa)[0];
    if (peorPosicion) {
      debilidades.push({
        id: 'posicion',
        titulo: `Fallas siempre en el partido ${peorPosicion.indice}`,
        detalle: `En esa posición fallas el ${pct(peorPosicion.tasa)} de las veces (${peorPosicion.fallos} de ${peorPosicion.n}). Si es una racha y no una razón, al menos cámbialo: lo que repites no funciona.`,
        fuerza: 0.35 * peorPosicion.tasa
      });
    }

    if (plenos.length >= 3 && exactosPleno / plenos.length < 0.15) {
      debilidades.push({
        id: 'pleno',
        titulo: 'El pleno al 15 se te escapa',
        detalle: `Has clavado el marcador exacto ${exactosPleno} de ${plenos.length} veces (${pct(exactosPleno / plenos.length)})` +
          (signosPleno > exactosPleno
            ? `, aunque el signo lo tenías en ${signosPleno}. El pleno no pide el 1X2: pide el marcador.`
            : '. Prueba marcadores cortos (1-0, 1-1, 0-0) en vez de goleadas: son los más probables.'),
        fuerza: 0.45 * (1 - exactosPleno / plenos.length) * Math.min(1, plenos.length / 8)
      });
    }

    debilidades.sort((a, b) => b.fuerza - a.fuerza);

    return {
      total,
      cubiertos,
      cobertura,
      porResultado,
      elecciones: {
        '1': elecciones['1'] / (total || 1),
        'X': elecciones['X'] / (total || 1),
        '2': elecciones['2'] / (total || 1)
      },
      frecuencia: {
        '1': porResultado['1'].n / (total || 1),
        'X': porResultado.X.n / (total || 1),
        '2': porResultado['2'].n / (total || 1)
      },
      sorpresas: { n: sorpresas.length, tasa: tasaSorpresa },
      normales: { n: normales.length, tasa: tasaNormal },
      fijos: { n: fijos.length, tasa: tasaFijos },
      pleno: {
        intentos: plenos.length,
        exactos: exactosPleno,
        signos: signosPleno,
        tasaExactos: plenos.length ? exactosPleno / plenos.length : null
      },
      porPosicion,
      debilidades,
      titular: debilidades.length ? debilidades[0] : null
    };
  }

  function pct(valor, decimales) {
    if (valor === null || valor === undefined || Number.isNaN(valor)) return '—';
    return (valor * 100).toFixed(decimales === undefined ? 0 : decimales) + '%';
  }

  /* ------------------------------------------------------------------ */
  /* Distribución de aciertos y optimizador de quiniela                  */
  /* ------------------------------------------------------------------ */

  /** Poisson-binomial: probabilidad de acertar exactamente k de los partidos. */
  function distribucionAciertos(qs) {
    let dist = [1];
    qs.forEach(q => {
      const bloque = clamp(q, 0, 1);
      const siguiente = new Array(dist.length + 1).fill(0);
      for (let k = 0; k < dist.length; k++) {
        siguiente[k] += dist[k] * (1 - bloque);
        siguiente[k + 1] += dist[k] * bloque;
      }
      dist = siguiente;
    });
    return dist;
  }

  function alMenos(dist, k) {
    let total = 0;
    for (let i = Math.max(0, k); i < dist.length; i++) total += dist[i];
    return total;
  }

  /**
   * Decide qué signos cubrir en cada partido de una jornada futura para
   * maximizar P(acertar los 15) con un presupuesto de columnas.
   * Programación dinámica exacta (15 partidos, costes 1/2/3 por casilla).
   */
  /**
   * La quiniela cuesta 0,75 € por columna. Sin Elige 8, una simple sola no
   * se puede sellar: el mínimo son 2 apuestas (1,50 €). Con Elige 8 ese
   * mínimo no se aplica: 1 simple + 8 = 1,25 €. El 8 se cobra a 0,50 € por
   * combinación y los dobles/triples dentro de esas 8 lo multiplican.
   */
  function costeBoleto(columnas, columnasElige8) {
    const n = Math.max(0, Math.round(Number(columnas) || 0));
    const m = Math.max(0, Math.round(Number(columnasElige8) || 0));
    const conElige8 = m > 0;
    const columnasCobradas = n > 0
      ? (conElige8 ? n : Math.max(CONFIG.MINIMO_COLUMNAS, n))
      : 0;
    const quiniela = columnasCobradas * CONFIG.PRECIO_COLUMNA;
    const elige8 = m * CONFIG.PRECIO_ELIGE8;
    const minimoAplicado = n > 0 && !conElige8 && n < CONFIG.MINIMO_COLUMNAS;
    return {
      quiniela: redondear(quiniela),
      elige8: redondear(elige8),
      total: redondear(quiniela + elige8),
      columnasCobradas,
      minimoAplicado,
      bajoMinimo: minimoAplicado
    };
  }

  /**
   * Elige 8: se marcan 8 de los 14 partidos y se juega una apuesta extra.
   * La mejor selección es la de los 8 con más probabilidad de acierto; el
   * modo «barato» evita meter dobles dentro para que la extra no multiplique.
   */
  /**
   * Elige 8 «lo mejor que quepa»: elige los 8 partidos que dan más P(8)
   * sin pasar de `maxCombos` combinaciones (el producto de signos de esos
   * 8). Así el Elige 8 aprovecha lo que sobra del presupuesto sin pasarse.
   * Devuelve la misma estructura que `elegirOcho`.
   */
  function elegirOchoQueQuede(detalle, maxCombos) {
    const filas = (detalle || [])
      .filter(d => d && !d.esPleno && d.indice !== 15)
      .map(d => ({
        indice: d.indice,
        q: d.q,
        signos: d.elegidos || '',
        doble: (d.elegidos || '').length > 1,
        entropia: d.entropia || 0
      }));
    if (filas.length < 8) return null;
    const limite = Math.floor(Number(maxCombos) + 1e-9);
    if (!Number.isFinite(limite) || limite < 1) return null;

    const n = filas.length;
    let mejor = null;
    for (let mask = 0; mask < (1 << n); mask++) {
      let bits = 0;
      for (let m = mask; m; m &= m - 1) bits++;
      if (bits !== 8) continue;
      let combos = 1;
      let p8 = 1;
      const elegidas = [];
      let cabe = true;
      for (let i = 0; i < n; i++) {
        if (!(mask & (1 << i))) continue;
        combos *= Math.max(1, filas[i].signos.length);
        if (combos > limite) { cabe = false; break; }
        p8 *= filas[i].q;
        elegidas.push(filas[i]);
      }
      if (!cabe) continue;
      if (!mejor || p8 > mejor.p8 + 1e-12
        || (Math.abs(p8 - mejor.p8) <= 1e-12 && combos < mejor.columnas)) {
        mejor = { p8, columnas: combos, elegidas };
      }
    }
    if (!mejor) return null;
    mejor.elegidas.sort((a, b) => a.indice - b.indice);
    return {
      modo: 'cabe',
      indices: mejor.elegidas.map(d => d.indice),
      partidos: mejor.elegidas.map(d => ({ indice: d.indice, signos: d.signos, q: d.q })),
      columnas: mejor.columnas,
      dobles: mejor.elegidas.filter(d => d.doble).length,
      p8: mejor.p8,
      coste: redondear(mejor.columnas * CONFIG.PRECIO_ELIGE8),
      maxCombinaciones: limite
    };
  }

  function elegirOcho(detalle, opciones) {
    if (opciones && opciones.modo === 'cabe'
      && opciones.maxCombinaciones !== undefined && opciones.maxCombinaciones !== null) {
      return elegirOchoQueQuede(detalle, opciones.maxCombinaciones);
    }
    const modo = (opciones && opciones.modo) === 'barato' ? 'barato' : 'probabilidad';
    const filas = (detalle || [])
      .filter(d => d && !d.esPleno && d.indice !== 15)
      .map(d => ({
        indice: d.indice,
        q: d.q,
        signos: d.elegidos || '',
        doble: (d.elegidos || '').length > 1,
        entropia: d.entropia || 0
      }));
    if (filas.length < 8) return null;

    const orden = filas.slice().sort((a, b) => b.q - a.q || a.entropia - b.entropia);
    let elegidas;
    if (modo === 'barato') {
      elegidas = orden.filter(d => !d.doble).slice(0, 8);
      if (elegidas.length < 8) {
        elegidas = elegidas.concat(orden.filter(d => d.doble).slice(0, 8 - elegidas.length));
      }
    } else {
      elegidas = orden.slice(0, 8);
    }
    elegidas.sort((a, b) => a.indice - b.indice);

    const columnas = elegidas.reduce((acc, d) => acc * Math.max(1, d.signos.length), 1);
    return {
      modo,
      indices: elegidas.map(d => d.indice),
      partidos: elegidas.map(d => ({ indice: d.indice, signos: d.signos, q: d.q })),
      columnas,
      dobles: elegidas.filter(d => d.doble).length,
      p8: elegidas.reduce((acc, d) => acc * d.q, 1),
      coste: redondear(columnas * CONFIG.PRECIO_ELIGE8)
    };
  }

  /**
   * Ajuste opcional de empates: cambia casillas simples por la X más
   * cercana al favorito hasta cubrir el porcentaje pedido sobre las 14
   * casillas. No toca dobles ni triples, así que no cambia el coste; la
   * probabilidad se recalcula después con los signos realmente elegidos.
   */
  function aplicarAjusteEmpates(detalle, opciones) {
    const config = opciones && opciones.ajustarEmpates;
    if (!config) return null;
    const activo = config === true || config.activo !== false;
    if (!activo) return null;

    let objetivo = 25;
    if (config && typeof config === 'object') {
      const solicitado = config.objetivo !== undefined ? config.objetivo : config.porcentaje;
      if (solicitado !== undefined) objetivo = Number(solicitado);
    }
    if (!Number.isFinite(objetivo)) objetivo = 25;
    objetivo = clamp(objetivo, 0, 100);

    const n = detalle.length;
    const objetivoPartidos = Math.round(n * objetivo / 100);
    const xAntes = detalle.filter(d => (d.elegidos || '').includes('X')).length;
    const faltan = Math.max(0, objetivoPartidos - xAntes);

    const candidatos = detalle
      .filter(d => (d.elegidos || '').length === 1 && d.elegidos !== 'X')
      .map(d => {
        const probs = d.probs || { p1: 0, pX: 0, p2: 0 };
        const favorito = Math.max(probs.p1, probs.pX, probs.p2);
        return { d, distancia: favorito - probs.pX };
      })
      .sort((a, b) => a.distancia - b.distancia
        || b.d.probs.pX - a.d.probs.pX
        || a.d.indice - b.d.indice);

    const elegidos = candidatos.slice(0, faltan);
    elegidos.forEach(({ d }) => {
      d.signoOptimizador = d.elegidos;
      d.elegidos = 'X';
      d.q = d.probs.pX;
      d.ajustadoX = true;
    });

    return {
      activo: true,
      porcentaje: objetivo,
      objetivoPartidos,
      xAntes,
      xDespues: xAntes + elegidos.length,
      aplicados: elegidos.length,
      faltan: Math.max(0, faltan - elegidos.length),
      partidos: elegidos.map(({ d }) => d.indice),
      alcanzado: xAntes + elegidos.length >= objetivoPartidos
    };
  }

  function optimizarQuiniela(partidos, opciones) {
    const maxColumnas = clamp(Math.round(Number(opciones && opciones.columnas) || 1), 1, CONFIG.MAX_COLUMNAS);
    // Solo las casillas 1-14 se juegan con 1X2: la 15 es el pleno.
    const filas = (partidos || []).slice(0, 14).map(p => {
      const probs = p.probs || { p1: 1 / 3, pX: 1 / 3, p2: 1 / 3 };
      const ordenadas = [
        { signos: '1', prob: probs.p1 },
        { signos: 'X', prob: probs.pX },
        { signos: '2', prob: probs.p2 }
      ].sort((a, b) => b.prob - a.prob);
      const cubre = [0, ordenadas[0].prob, ordenadas[0].prob + ordenadas[1].prob, 1];
      return { ...p, probs, ordenadas, cubre };
    });
    const n = filas.length;
    if (n === 0) return null;

    // Casillas permitidas: «sin» = 'dobles' (solo fijos y triples) o
    // 'triples' (solo fijos y dobles). Sin valor, se permiten las tres.
    const sin = opciones && (opciones.sin === 'dobles' || opciones.sin === 'triples')
      ? opciones.sin
      : null;
    const permitidos = sin === 'dobles' ? [1, 3] : (sin === 'triples' ? [1, 2] : [1, 2, 3]);

    // dp[i][c] = mejor probabilidad de cobertura usando los i primeros
    // partidos con exactamente c columnas.
    let dp = new Array(maxColumnas + 1).fill(-1);
    dp[1] = 1;
    const elecciones = [];
    for (let i = 0; i < n; i++) {
      const siguiente = new Array(maxColumnas + 1).fill(-1);
      const eleccion = new Int8Array(maxColumnas + 1);
      for (let c = 1; c <= maxColumnas; c++) {
        if (dp[c] < 0) continue;
        for (const k of permitidos) {
          const nc = c * k;
          if (nc > maxColumnas) continue;
          const valor = dp[c] * filas[i].cubre[k];
          if (valor > siguiente[nc]) {
            siguiente[nc] = valor;
            eleccion[nc] = k;
          }
        }
      }
      dp = siguiente;
      elecciones.push(eleccion);
    }

    let mejorC = 1;
    let mejor = -1;
    for (let c = 1; c <= maxColumnas; c++) {
      if (dp[c] > mejor) { mejor = dp[c]; mejorC = c; }
    }
    if (mejor < 0) return null;

    // Reconstrucción hacia atrás.
    const costes = new Array(n).fill(1);
    let c = mejorC;
    for (let i = n - 1; i >= 0; i--) {
      const k = elecciones[i][c];
      costes[i] = k;
      c = c / k;
    }

    const detalle = filas.map((f, i) => {
      const k = costes[i];
      const signos = ORDEN.filter(s => f.ordenadas.slice(0, k).some(o => o.signos === s)).join('');
      return {
        indice: f.indice !== undefined ? f.indice : i + 1,
        local: f.local,
        visitante: f.visitante,
        pronostico: String(f.pronostico || '').toUpperCase(),
        probs: f.probs,
        probsBase: f.probsBase || null,
        signoBase: f.probsBase ? signoProbable(f.probsBase).signo : null,
        ajuste: f.ajuste || null,
        ratingLocal: f.ratingLocal,
        ratingVisitante: f.ratingVisitante,
        ratingBaseLocal: f.ratingBaseLocal,
        ratingBaseVisitante: f.ratingBaseVisitante,
        entropia: entropia(f.probs),
        signoProbable: f.ordenadas[0].signos,
        elegidos: signos,
        q: f.cubre[k]
      };
    });

    // Ajuste opcional de empates: se aplica antes de calcular la
    // distribución para que P(15) refleje los signos que se juegan de verdad.
    const ajusteEmpates = aplicarAjusteEmpates(detalle, opciones);

    // El pleno al 15 no admite dobles ni multiplica columnas: se elige el
    // marcador exacto más probable y entra como un acierto más en P(15).
    const partidoPleno = (partidos || [])[14];
    const eleccionPleno = partidoPleno && partidoPleno.marcador
      ? (partidoPleno.marcador.mejorBoleto || partidoPleno.marcador.mejor)
      : null;
    const pleno = eleccionPleno
      ? {
        local: partidoPleno.local,
        visitante: partidoPleno.visitante,
        marcador: eleccionPleno,
        texto: textoPleno(eleccionPleno),
        alternativas: partidoPleno.marcador.alternativasBoleto || partidoPleno.marcador.alternativas,
        probabilidad: eleccionPleno.prob,
        ajuste: partidoPleno.ajuste || null,
        marcadorBase: partidoPleno.marcadorBase || null,
        lambdas: {
          local: partidoPleno.marcador.lambdaLocal,
          visitante: partidoPleno.marcador.lambdaVisitante
        }
      }
      : null;

    const qs = detalle.map(d => d.q);
    if (pleno) qs.push(pleno.probabilidad);
    const dist = distribucionAciertos(qs);
    const columnas = costes.reduce((acc, k) => acc * k, 1);

    const opcionesElige8 = (opciones && opciones.elige8) || null;
    const elige8 = opcionesElige8 ? elegirOcho(detalle, opcionesElige8 === true ? null : opcionesElige8) : null;
    const costeTotal = costeBoleto(columnas, elige8 ? elige8.columnas : 0);

    return {
      signos: detalle.map(d => d.elegidos),
      columnas,
      presupuesto: maxColumnas,
      sin,
      ajusteEmpates,
      coste: costeTotal.quiniela,
      costeTotal,
      elige8,
      p15: alMenos(dist, 15),
      p14: alMenos(dist, 14),
      p13: alMenos(dist, 13),
      p12: alMenos(dist, 12),
      pleno,
      distribucion: dist,
      detalle
    };
  }

  /**
   * Optimizador con presupuesto máximo en euros: prueba todas las columnas que
   * caben (con el Elige 8, si está activo, y el ajuste de empates dentro del
   * mismo máximo) y se queda con la opción de más P(15); si empatan, la de más
   * P(8); si también empatan, la más barata.
   * `opciones` = { maximo (€), elige8 (false o { modo }), ajustarEmpates, sin }.
   * `sin` = 'dobles' | 'triples' | null prohíbe esas casillas en todas las opciones.
   */
  function optimizarConPresupuesto(partidos, opciones) {
    const op = opciones || {};
    const limite = aNumero(op.maximo);
    if (limite === null || limite <= 0) {
      return { error: 'Escribe un presupuesto máximo en euros, por ejemplo 3 o 12,50.' };
    }
    const elige8 = op.elige8 || false;
    const ajustarEmpates = op.ajustarEmpates || false;
    const sin = op.sin === 'dobles' || op.sin === 'triples' ? op.sin : null;

    const esCabe = Boolean(elige8 && typeof elige8 === 'object' && elige8.modo === 'cabe');
    let mejor = null;
    let minimo = null;
    const vistos = new Set();
    for (let c = 1; c <= CONFIG.MAX_COLUMNAS; c++) {
      let r;
      if (esCabe) {
        // «Lo mejor que quepa»: primero las columnas y luego el Elige 8 que
        // más P(8) da con las combinaciones que deja el presupuesto.
        const base = optimizarQuiniela(partidos, { columnas: c, elige8: false, ajustarEmpates, sin });
        if (!base || vistos.has(base.columnas)) continue;
        vistos.add(base.columnas);
        const quiniela = base.columnas * CONFIG.PRECIO_COLUMNA;
        const maxCombos = Math.floor((limite - quiniela + 1e-9) / CONFIG.PRECIO_ELIGE8);
        if (maxCombos < 1) {
          const minimoPosible = redondear(quiniela + CONFIG.PRECIO_ELIGE8);
          if (minimo === null || minimoPosible < minimo - 1e-9) minimo = minimoPosible;
          continue;
        }
        r = optimizarQuiniela(partidos, {
          columnas: c,
          elige8: { modo: 'cabe', maxCombinaciones: maxCombos },
          ajustarEmpates,
          sin
        });
        if (!r || !r.elige8) continue;
      } else {
        r = optimizarQuiniela(partidos, { columnas: c, elige8, ajustarEmpates, sin });
        if (!r || vistos.has(r.columnas)) continue;
        vistos.add(r.columnas);
      }
      const coste = r.costeTotal.total;
      if (minimo === null || coste < minimo - 1e-9) minimo = coste;
      if (coste > limite + 1e-9) continue;

      let gana = false;
      if (!mejor) gana = true;
      else if (r.p15 > mejor.p15 + 1e-12) gana = true;
      else if (Math.abs(r.p15 - mejor.p15) <= 1e-12) {
        const p8 = r.elige8 ? r.elige8.p8 : null;
        const p8Mejor = mejor.elige8 ? mejor.elige8.p8 : null;
        const a = p8 === null ? -1 : p8;
        const b = p8Mejor === null ? -1 : p8Mejor;
        if (a > b + 1e-12) gana = true;
        else if (Math.abs(a - b) <= 1e-12 && coste < mejor.costeTotal.total - 1e-9) gana = true;
      }
      if (gana) mejor = r;
    }

    if (!mejor) {
      const texto = minimo === null ? '' : ` El boleto más barato cuesta ${minimo.toFixed(2).replace('.', ',')} €.`;
      return {
        error: `No cabe ninguna quiniela en ese presupuesto.${texto}`,
        minimo: minimo === null ? null : redondear(minimo)
      };
    }

    return {
      ...mejor,
      presupuesto: mejor.columnas,
      maximo: redondear(limite),
      sobra: redondear(Math.max(0, limite - mejor.costeTotal.total))
    };
  }

  /** Normaliza un nombre de equipo para comparar nombres. */
  function normalizarNombre(valor) {
    return String(valor || '')
      .trim()
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/\s+/g, ' ');
  }

  /**
   * Puntos de Elo que restan las fichas de Fase 2 a un equipo en un partido.
   * Solo mira las fichas de ese partido. Verificada cuenta entera; candidata, la mitad.
   */
  function ajusteFase2(fichas, partido, equipo) {
    const nombrePartido = normalizarNombre(partido);
    const nombreEquipo = normalizarNombre(equipo);
    let puntos = 0;
    const aplicadas = [];

    (fichas || []).forEach(f => {
      if (!f || normalizarNombre(f.partido) !== nombrePartido) return;
      if (normalizarNombre(f.equipo) !== nombreEquipo) return;
      const base = CONFIG.FASE2_ELO[String(f.estado || '').toLowerCase()] || 0;
      if (!base) return;
      const valor = base * (f.verificado ? 1 : CONFIG.FASE2_PESO_CANDIDATA);
      puntos += valor;
      aplicadas.push({
        futbolista: f.futbolista || '',
        estado: f.estado,
        verificado: Boolean(f.verificado),
        valor: redondear(valor),
        fuente: f.fuente || ''
      });
    });

    return { puntos: Math.min(redondear(puntos), CONFIG.FASE2_MAXIMO), aplicadas };
  }

  /** Días entre dos fechas ISO (YYYY-MM-DD); null si alguna no vale. */
  function diasEntreIso(a, b) {
    const ma = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(a || ''));
    const mb = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(b || ''));
    if (!ma || !mb) return null;
    const da = Date.UTC(Number(ma[1]), Number(ma[2]) - 1, Number(ma[3]));
    const db = Date.UTC(Number(mb[1]), Number(mb[2]) - 1, Number(mb[3]));
    return Math.round((da - db) / 86400000);
  }

  /**
   * Ajuste de Elo por el contexto de Fase 2 de un equipo en un partido.
   * - Porcentaje de victorias en la condición del partido: +2 Elo por cada 10 puntos
   *   por encima de 50 y −2 por cada 10 por debajo; tope ±10 y al menos 5 partidos.
   * - Otras competiciones: −5 Elo por cada competición con un partido a 7 días o menos
   *   de la fecha de referencia; tope −10.
   * `puntos` sigue la convención de las fichas (lo que se resta al Elo, puede ser
   * negativo) y `elo` es el efecto directo (+ sube, − baja). El total queda entre
   * +10 y −15 de Elo.
   */
  function ajusteContextoFase2(contexto, partido, equipo) {
    const vacio = { puntos: 0, elo: 0, motivos: [], fuente: '', fuenteCalendario: '' };
    if (!contexto || !partido || !equipo) return vacio;
    const lista = Array.isArray(contexto.equipos) ? contexto.equipos : [];
    const nombrePartido = normalizarNombre(partido);
    const nombreEquipo = normalizarNombre(equipo);
    const item = lista.find(e => e && normalizarNombre(e.partido) === nombrePartido
      && normalizarNombre(e.equipo) === nombreEquipo);
    if (!item) return vacio;

    const motivos = [];
    let elo = 0;

    // Porcentaje de victorias en la condición del partido (casa o fuera).
    const partidos = Number(item.partidos);
    const porcentaje = item.porcentaje_victoria === null || item.porcentaje_victoria === undefined
      ? NaN : Number(item.porcentaje_victoria);
    if (Number.isFinite(porcentaje) && Number.isFinite(partidos)
      && partidos >= CONFIG.FASE2_CONTEXTO_MIN_PARTIDOS) {
      const valor = clamp(
        Math.round((porcentaje - 50) / 10 * CONFIG.FASE2_CONTEXTO_PCT),
        -CONFIG.FASE2_CONTEXTO_PCT_MAX,
        CONFIG.FASE2_CONTEXTO_PCT_MAX
      );
      if (valor) {
        elo += valor;
        motivos.push({
          tipo: 'porcentaje',
          texto: `${Math.round(porcentaje)} % de victorias ${item.condicion === 'casa' ? 'en casa' : 'fuera'} (${Math.round(partidos)} partidos)`,
          elo: valor,
          fuente: String(item.fuente || '')
        });
      }
    }

    // Otras competiciones con un partido cerca de la fecha de referencia.
    const fechaRef = /^\d{4}-\d{2}-\d{2}$/.test(String(contexto.fecha || '')) ? String(contexto.fecha) : '';
    const cerca = [];
    if (fechaRef) {
      const vistas = new Set();
      (Array.isArray(item.otras_competiciones) ? item.otras_competiciones : []).forEach(c => {
        if (!c || !normalizarNombre(c.competicion)) return;
        const clave = normalizarNombre(c.competicion);
        if (vistas.has(clave)) return;
        const hay = [c.ultimo_partido, c.proximo_partido].some(f => {
          const d = diasEntreIso(f, fechaRef);
          return d !== null && Math.abs(d) <= CONFIG.FASE2_CONTEXTO_DIAS;
        });
        if (!hay) return;
        vistas.add(clave);
        cerca.push(String(c.competicion).trim());
      });
      if (cerca.length) {
        const valor = -Math.min(cerca.length * CONFIG.FASE2_CONTEXTO_COMPETICION, CONFIG.FASE2_CONTEXTO_COMPETICION_MAX);
        elo += valor;
        motivos.push({
          tipo: 'competicion',
          texto: cerca.join(' · '),
          elo: valor,
          fuente: String(item.fuente_calendario || item.fuente || '')
        });
      }
    }

    const eloFinal = clamp(elo, -CONFIG.FASE2_CONTEXTO_MAX_BAJA, CONFIG.FASE2_CONTEXTO_MAX_SUBE);
    return {
      puntos: -eloFinal,
      elo: eloFinal,
      motivos,
      fuente: String(item.fuente || ''),
      fuenteCalendario: String(item.fuente_calendario || '')
    };
  }

  /**
   * Calcula las probabilidades de una jornada sin resultados con los ratings actuales.
   * Las fichas de Fase 2 (opcionales) bajan el Elo del equipo afectado en ese partido.
   * El contexto de equipo (opcional) suma o resta unos pocos puntos de Elo y también
   * llega al pleno: `contexto` = { equipos: [...], fecha: 'YYYY-MM-DD' }.
   */
  function analizarJornadaPendiente(partidos, modelo, fichas, contexto) {
    const ratings = modelo.ratingsFinales || {};
    return (partidos || []).map((m, i) => {
      const partidoTexto = `${m.local} vs ${m.visitante}`;
      const ajusteLocal = ajusteFase2(fichas, partidoTexto, m.local);
      const ajusteVisitante = ajusteFase2(fichas, partidoTexto, m.visitante);
      const contextoLocal = ajusteContextoFase2(contexto, partidoTexto, m.local);
      const contextoVisitante = ajusteContextoFase2(contexto, partidoTexto, m.visitante);
      const totalLocal = redondear(ajusteLocal.puntos + contextoLocal.puntos);
      const totalVisitante = redondear(ajusteVisitante.puntos + contextoVisitante.puntos);
      const ratingBaseLocal = ratings[m.local] !== undefined ? ratings[m.local] : CONFIG.RATING_INICIAL;
      const ratingBaseVisitante = ratings[m.visitante] !== undefined ? ratings[m.visitante] : CONFIG.RATING_INICIAL;
      const ratingLocal = ratingBaseLocal - totalLocal;
      const ratingVisitante = ratingBaseVisitante - totalVisitante;
      const probsBase = probabilidades(ratingBaseLocal, ratingBaseVisitante);
      const probs = probabilidades(ratingLocal, ratingVisitante);
      const pred = signoProbable(probs);
      const esPleno = i >= 14;
      return {
        indice: i + 1,
        local: m.local,
        visitante: m.visitante,
        pronostico: String(m.pronostico || '').toUpperCase(),
        esPleno,
        probs,
        probsBase,
        signoProbable: pred.signo,
        probSignoProbable: pred.prob,
        entropia: entropia(probs),
        marcador: esPleno
          ? marcadorProbable(m.local, m.visitante, modelo, {
            local: totalLocal,
            visitante: totalVisitante
          })
          : null,
        marcadorBase: esPleno && (totalLocal || totalVisitante)
          ? marcadorProbable(m.local, m.visitante, modelo)
          : null,
        ratingLocal,
        ratingVisitante,
        ratingBaseLocal,
        ratingBaseVisitante,
        ajuste: {
          local: { ...ajusteLocal, contexto: contextoLocal, total: totalLocal },
          visitante: { ...ajusteVisitante, contexto: contextoVisitante, total: totalVisitante }
        }
      };
    });
  }

  /**
   * Guarda un pronóstico de una jornada futura con la Fase 2 aplicada:
   * signo más probable y marcador del pleno, con y sin Fase 2, y el detalle
   * de fichas y contexto. Es una foto fija: no cambia aunque después se
   * toque la Fase 2.
   */
  function crearPronostico(partidos, modelo, fichas, contexto, opciones) {
    const analisis = analizarJornadaPendiente(partidos, modelo, fichas, contexto);
    if (!analisis.length) return null;
    const op = opciones || {};
    const guardados = analisis.map(p => {
      const base = signoProbable(p.probsBase);
      const marcador = p.esPleno && p.marcador ? (p.marcador.mejorBoleto || p.marcador.mejor) : null;
      const marcadorBase = p.esPleno
        ? (() => {
          const m = p.marcadorBase || p.marcador;
          return m ? (m.mejorBoleto || m.mejor) : null;
        })()
        : null;
      return {
        indice: p.indice,
        local: p.local,
        visitante: p.visitante,
        esPleno: p.esPleno,
        signo: p.signoProbable,
        probSigno: p.probSignoProbable,
        signoBase: base.signo,
        probSignoBase: base.prob,
        probs: { p1: p.probs.p1, pX: p.probs.pX, p2: p.probs.p2 },
        probsBase: { p1: p.probsBase.p1, pX: p.probsBase.pX, p2: p.probsBase.p2 },
        marcador: marcador ? { local: marcador.local, visitante: marcador.visitante, prob: marcador.prob } : null,
        marcadorBase: marcadorBase ? { local: marcadorBase.local, visitante: marcadorBase.visitante, prob: marcadorBase.prob } : null,
        ajuste: p.ajuste || null
      };
    });
    return {
      version: 1,
      jornadaId: op.jornadaId || '',
      jornadaNumero: op.jornadaNumero !== undefined && op.jornadaNumero !== null ? op.jornadaNumero : null,
      fechaGuardado: op.fechaGuardado || new Date().toISOString(),
      fechaCierre: contexto && contexto.fecha ? contexto.fecha : '',
      partidos: guardados
    };
  }

  /** Efecto de la Fase 2 en un partido ya jugado. */
  function efectoFase2(tieneFase2, acerto, acertoBase) {
    if (!tieneFase2) return 'sin-fase2';
    if (acerto === null || acerto === undefined) return 'sin-resultado';
    if (acerto && !acertoBase) return 'ayuda';
    if (!acerto && acertoBase) return 'perjuicio';
    if (acerto && acertoBase) return 'acierto-igual';
    return 'fallo-igual';
  }

  /**
   * Compara un pronóstico guardado con los resultados reales de su jornada:
   * aciertos del signo más probable con y sin Fase 2, pleno al 15 y efecto
   * de las fichas y el contexto partido a partido.
   */
  function evaluarPronostico(pronostico, jugados) {
    const guardados = pronostico && Array.isArray(pronostico.partidos) ? pronostico.partidos : [];
    const reales = {};
    (Array.isArray(jugados) ? jugados : []).forEach(j => {
      if (j && j.indice !== undefined && j.indice !== null) reales[Number(j.indice)] = j;
    });

    let totalSignos = 0;
    let aciertos = 0;
    let aciertosBase = 0;
    const fase2 = { partidos: 0, ayudas: 0, perjuicios: 0, aciertosIguales: 0, fallosIguales: 0 };
    const detalle = [];
    let pleno = null;

    guardados.forEach(g => {
      const indice = Number(g.indice);
      const real = reales[indice] || null;
      const local = (real && real.local) || g.local || '';
      const visitante = (real && real.visitante) || g.visitante || '';
      const ajuste = g.ajuste || null;
      const ajuLocal = ajuste && ajuste.local ? Number(ajuste.local.total) || 0 : 0;
      const ajuVisitante = ajuste && ajuste.visitante ? Number(ajuste.visitante.total) || 0 : 0;
      const tieneFase2 = Boolean(ajuLocal || ajuVisitante);
      const esPleno = Boolean(g.esPleno) || indice >= 15;

      if (esPleno) {
        const gl = real ? normalizarGolPleno(real.golesLocal) : null;
        const gv = real ? normalizarGolPleno(real.golesVisitante) : null;
        const disponible = gl !== null && gv !== null;
        const realMarcador = disponible ? { local: gl, visitante: gv } : null;
        const pred = normalizarPleno(g.marcador);
        const predBase = normalizarPleno(g.marcadorBase);
        const acertado = disponible && pred ? (pred.local === gl && pred.visitante === gv) : null;
        const acertadoBase = disponible && predBase ? (predBase.local === gl && predBase.visitante === gv) : null;
        pleno = {
          disponible,
          acertado,
          acertadoBase,
          real: realMarcador,
          pronosticado: pred,
          pronosticadoBase: predBase,
          prob: g.marcador && g.marcador.prob !== undefined ? g.marcador.prob : null,
          probBase: g.marcadorBase && g.marcadorBase.prob !== undefined ? g.marcadorBase.prob : null
        };
        detalle.push({
          indice,
          local,
          visitante,
          esPleno: true,
          signo: g.signo || '',
          signoBase: g.signoBase || '',
          probSigno: g.probSigno === undefined ? null : g.probSigno,
          probSignoBase: g.probSignoBase === undefined ? null : g.probSignoBase,
          probs: g.probs || null,
          probsBase: g.probsBase || null,
          marcador: pred,
          marcadorBase: predBase,
          probPleno: pleno.prob,
          probPlenoBase: pleno.probBase,
          realSigno: real ? (String(real.signo || '').toUpperCase() || null) : null,
          realMarcador,
          acerto: acertado,
          acertoBase: acertadoBase,
          tieneFase2,
          ajuste,
          efecto: efectoFase2(tieneFase2, acertado, acertadoBase)
        });
        return;
      }

      const signoReal = real ? String(real.signo || '').toUpperCase() : '';
      const conResultado = ORDEN.includes(signoReal);
      const acerto = conResultado ? g.signo === signoReal : null;
      const acertoBase = conResultado ? g.signoBase === signoReal : null;
      if (conResultado) {
        totalSignos += 1;
        if (acerto) aciertos += 1;
        if (acertoBase) aciertosBase += 1;
      }
      const efecto = efectoFase2(tieneFase2, acerto, acertoBase);
      if (tieneFase2 && conResultado) {
        fase2.partidos += 1;
        if (efecto === 'ayuda') fase2.ayudas += 1;
        else if (efecto === 'perjuicio') fase2.perjuicios += 1;
        else if (efecto === 'acierto-igual') fase2.aciertosIguales += 1;
        else if (efecto === 'fallo-igual') fase2.fallosIguales += 1;
      }
      detalle.push({
        indice,
        local,
        visitante,
        esPleno: false,
        signo: g.signo || '',
        signoBase: g.signoBase || '',
        probSigno: g.probSigno === undefined ? null : g.probSigno,
        probSignoBase: g.probSignoBase === undefined ? null : g.probSignoBase,
        probs: g.probs || null,
        probsBase: g.probsBase || null,
        marcador: null,
        marcadorBase: null,
        probPleno: null,
        probPlenoBase: null,
        realSigno: conResultado ? signoReal : null,
        realMarcador: null,
        acerto,
        acertoBase,
        tieneFase2,
        ajuste,
        efecto
      });
    });

    return {
      jornadaId: pronostico && pronostico.jornadaId ? pronostico.jornadaId : '',
      jornadaNumero: pronostico && pronostico.jornadaNumero !== undefined ? pronostico.jornadaNumero : null,
      totalSignos,
      aciertos,
      aciertosBase,
      tasaAciertos: totalSignos ? aciertos / totalSignos : null,
      tasaAciertosBase: totalSignos ? aciertosBase / totalSignos : null,
      pleno,
      fase2,
      detalle
    };
  }

  /* ------------------------------------------------------------------ */
  /* Métodos recomendados (con los números de tus datos)                 */
  /* ------------------------------------------------------------------ */

  function recomendaciones(modelo, diagnostico, equipos) {
    const resumen = modelo.resumen || { mediaSorpresasPorJornada: 0, signos: { '1': { pct: 0 }, 'X': { pct: 0 }, '2': { pct: 0 } } };
    const lista = [];

    lista.push({
      titulo: 'Ponle probabilidad a cada partido, no corazonadas',
      texto: 'Cada casilla debería tener un número: probabilidad de 1, de X y de 2. Este modelo la calcula con un Elo que se actualiza con cada resultado y con ventaja de campo. Sin ese número no puedes comparar un doble con otro: decides por sensación.'
    });

    lista.push({
      titulo: `Cubre las sorpresas: en tus datos hay ${resumen.mediaSorpresasPorJornada.toFixed(1)} por jornada`,
      texto: `Una "sorpresa" es un partido en el que no gana el favorito. Con ${resumen.mediaSorpresasPorJornada.toFixed(1)} de media, una quiniela de 15 con todos los favoritos falla casi siempre. Los dobles deben ir a los partidos más abiertos (mayor entropía), no a los que ya tienes claros.`
    });

    lista.push({
      titulo: 'No gastes dobles en los fijos',
      texto: 'Un doble en un partido con 70% de favorito sube la cobertura poco (de 0,70 a ~0,90) y te cuesta el 100% más de presupuesto. Ese dinero rinde mucho más en un partido 45/30/25, donde pasar de 1 a 2 signos te sube la cobertura de 0,45 a 0,75.'
    });

    lista.push({
      titulo: 'El pleno al 15 pide el marcador, no el signo',
      texto: 'En la casilla 15 no hay 1X2 ni dobles: hay que clavar el resultado exacto. El optimizador te da el marcador más probable con un Poisson (fuerza ofensiva y defensiva de cada equipo), que suele rondar el 10-13%. Juega siempre ese marcador corto y no una goleada.'
    });

    if (diagnostico && diagnostico.titular) {
      lista.push({
        titulo: 'Tu mayor debilidad ahora mismo: ' + diagnostico.titular.titulo.toLowerCase(),
        texto: diagnostico.titular.detalle + ' Prioridad número uno: revisa ese patrón antes de aumentar el presupuesto; en partidos igualados no descartes la X, pero no fuerces una X que va claramente contra el favorito.'
      });
    }

    if (equipos && equipos.length) {
      const fiables = equipos
        .filter(e => e.comoFavorito >= CONFIG.MIN_FAVORITO && e.tasaFallo !== null)
        .sort((a, b) => b.tasaFallo - a.tasaFallo)
        .slice(0, 3)
        .map(e => `${e.nombre} (${pct(e.tasaFallo)})`);
      if (fiables.length) {
        lista.push({
          titulo: 'Cuidado con estos fijos',
          texto: `Según los resultados de las jornadas cargadas (esto no es tu historial), los equipos que más veces no ganaron siendo favoritos son: ${fiables.join(', ')}. Antes de ponerlos como fijo, comprueba su racha y su calendario; un fijo malo hunde la quiniela entera.`
        });
      }
    }

    lista.push({
      titulo: 'Usa sistemas cuando el presupuesto crece',
      texto: 'Con 4 columnas puedes cubrir 2 dobles; con 8, 3 dobles. El optimizador de esta app elige exactamente qué casillas doblar para maximizar P(15) con tu presupuesto, en lugar de repartir dobles a ojo. Y si juegas reducidas, hazlo sabiendo que renuncias al 15 a cambio de asegurar el 13/12.'
    });

    lista.push({
      titulo: 'El empate es el signo que más se infravalora',
      texto: `En tus datos el empate es el ${pct(resumen.signos.X.pct)} de los resultados, pero se rellena mucho menos. En partidos igualados (entropía alta y sin favorito claro) la X es la jugada de valor.`
    });

    return lista;
  }

  /* ------------------------------------------------------------------ */
  /* Perfil por equipo: quién falla como favorito (según resultados)     */
  /* ------------------------------------------------------------------ */

  function veredictoEquipo(equipo) {
    if (!equipo || equipo.comoFavorito < CONFIG.MIN_FAVORITO || equipo.tasaFallo === null) return 'sin-datos';
    if (equipo.tasaFallo >= 0.6) return 'problematico';
    if (equipo.tasaFallo >= 0.4) return 'irregular';
    return 'fiable';
  }

  function textoMitigacion(veredicto, equipo) {
    if (veredicto === 'problematico') {
      return `No lo pongas fijo cuando sea favorito: no ganó en ${equipo.fallosComoFavorito} de ${equipo.comoFavorito} partidos como favorito. Ponle doble (o triple) en su casilla y quita ese dinero de un fijo que sí aciertas.`;
    }
    if (veredicto === 'irregular') {
      return `Ni fijo seguro ni desastre (no ganó en ${equipo.fallosComoFavorito} de ${equipo.comoFavorito} como favorito): fijo solo si el modelo le da más de un 60%; si no, dóblalo.`;
    }
    if (veredicto === 'fiable') {
      return `Puede ir fijo con tranquilidad: ganó en ${equipo.comoFavorito - equipo.fallosComoFavorito} de ${equipo.comoFavorito} partidos como favorito. Es donde conviene ahorrar columnas.`;
    }
    return `Sin historial suficiente (${equipo.comoFavorito || 0} de ${CONFIG.MIN_FAVORITO} partidos como favorito): decide el modelo, no la racha.`;
  }

  function perfilEquipos(equipos) {
    const todos = (equipos || []).map(e => {
      const veredicto = veredictoEquipo(e);
      const fallos = e.fallosComoFavorito;
      const aciertos = e.comoFavorito - fallos;
      let etiqueta;
      if (veredicto === 'sin-datos') etiqueta = 'Sin historial';
      else if (fallos === 0) etiqueta = 'Nunca falla';
      else if (aciertos === 0) etiqueta = 'Nunca acierta';
      else if (veredicto === 'problematico') etiqueta = 'Problemático';
      else if (veredicto === 'irregular') etiqueta = 'Irregular';
      else etiqueta = 'Fiable';
      return {
        nombre: e.nombre,
        comoFavorito: e.comoFavorito,
        fallos,
        aciertos,
        tasaFallo: e.tasaFallo,
        tasaAcierto: e.comoFavorito ? aciertos / e.comoFavorito : null,
        veredicto,
        etiqueta,
        mitigacion: textoMitigacion(veredicto, e)
      };
    });

    const conDatos = todos.filter(e => e.veredicto !== 'sin-datos');
    const peores = conDatos
      .slice()
      .sort((a, b) => b.tasaFallo - a.tasaFallo || b.comoFavorito - a.comoFavorito || a.nombre.localeCompare(b.nombre, 'es'));
    peores.forEach((equipo, i) => { equipo.puesto = i + 1; });
    const mejores = conDatos
      .slice()
      .sort((a, b) => a.tasaFallo - b.tasaFallo || b.comoFavorito - a.comoFavorito || a.nombre.localeCompare(b.nombre, 'es'));

    const nuncaFalla = conDatos.filter(e => e.fallos === 0).sort((a, b) => b.comoFavorito - a.comoFavorito);
    const nuncaAcierta = conDatos.filter(e => e.aciertos === 0).sort((a, b) => b.comoFavorito - a.comoFavorito);

    return {
      todos,
      ranking: peores,
      problematicos: peores.filter(e => e.veredicto === 'problematico' || e.veredicto === 'irregular'),
      fiables: mejores.filter(e => e.veredicto === 'fiable'),
      extremos: {
        masFalla: peores[0] || null,
        menosFalla: mejores[0] || null,
        nuncaFalla,
        nuncaAcierta
      },
      sinDatos: todos.length - conDatos.length
    };
  }

  /* ------------------------------------------------------------------ */
  /* Plan de mitigación: qué doblar y por qué, partido a partido         */
  /* ------------------------------------------------------------------ */

  function planMitigacion(optima, equipos) {
    if (!optima || !Array.isArray(optima.detalle)) return null;
    const porNombre = {};
    (equipos || []).forEach(e => { porNombre[e.nombre] = e; });

    const partidos = optima.detalle.map(d => {
      const signoFavorito = d.signoProbable;
      const equipo = signoFavorito === '1' ? d.local : (signoFavorito === '2' ? d.visitante : null);
      const hist = equipo ? porNombre[equipo] : null;
      const veredicto = hist ? veredictoEquipo(hist) : 'sin-datos';
      const muestra = hist ? hist.comoFavorito : 0;
      const tasa = hist ? hist.tasaFallo : null;
      const doble = d.elegidos.length > 1;
      const riesgo = veredicto === 'problematico' && muestra >= CONFIG.MIN_FAVORITO;

      let motivo;
      if (doble && riesgo) {
        motivo = `${equipo} no ganó en ${hist.fallosComoFavorito} de ${muestra} como favorito: el doble es para cubrirlo.`;
      } else if (doble && veredicto === 'irregular') {
        motivo = `Riesgo medio (${equipo} no gana en el ${pct(tasa)} de sus partidos como favorito) y entropía ${d.entropia.toFixed(2)}.`;
      } else if (doble) {
        motivo = `Partido abierto (entropía ${d.entropia.toFixed(2)}): aquí el doble rinde más que en un fijo.`;
      } else if (riesgo) {
        motivo = `Vas con fijo y ${equipo} no ganó en ${hist.fallosComoFavorito} de ${muestra} como favorito. Si te sobra una columna, este es el siguiente doble.`;
      } else if (veredicto === 'fiable') {
        motivo = `${equipo} ganó en ${hist.comoFavorito - hist.fallosComoFavorito} de ${muestra} como favorito: fijo con respaldo.`;
      } else if (signoFavorito === 'X') {
        motivo = 'Sin favorito claro: la X es el signo más probable y el que más se infravalora.';
      } else {
        motivo = 'Favorito sin historial: decide el modelo, no la racha.';
      }

      return {
        indice: d.indice,
        local: d.local,
        visitante: d.visitante,
        signos: d.elegidos,
        doble,
        equipo,
        signoFavorito,
        muestra,
        tasaFallo: tasa,
        veredicto,
        motivo,
        aviso: !doble && riesgo
      };
    });

    return {
      partidos,
      dobles: partidos.filter(p => p.doble),
      avisos: partidos.filter(p => p.aviso),
      respaldos: partidos.filter(p => !p.doble && p.veredicto === 'fiable'),
      conDatos: partidos.filter(p => p.veredicto !== 'sin-datos').length
    };
  }

  /* ------------------------------------------------------------------ */
  /* Consejo sobre una quiniela de la próxima jornada (sin jugar)        */
  /* ------------------------------------------------------------------ */

  /**
   * Lee las 8 casillas del Elige 8 que marca el usuario. Acepta "1,2,..."
   * o una lista. Devuelve null si no juega Elige 8.
   */
  function normalizarElige8(valor) {
    if (valor === null || valor === undefined) return null;
    if (Array.isArray(valor) && valor.length === 0) return null;
    if (!Array.isArray(valor) && !String(valor).trim()) return null;
    const bruto = Array.isArray(valor) ? valor : String(valor).split(/[,\s]+/);
    const indices = bruto.map(Number).filter(Number.isInteger);
    const unicos = Array.from(new Set(indices));
    if (unicos.length !== 8) {
      return { error: 'El Elige 8 necesita exactamente 8 casillas distintas, de la 1 a la 14.' };
    }
    if (unicos.some(i => i < 1 || i > 14)) {
      return { error: 'El Elige 8 solo admite casillas de la 1 a la 14; el pleno no entra.' };
    }
    return { indices: unicos.sort((a, b) => a - b) };
  }

  /**
   * Revisa un boleto ANTES de jugarlo. Cruza tres cosas:
   *  1. El modelo (probabilidad de cada signo y marcador más probable).
   *  2. El historial de cada equipo como favorito, sacado de los resultados
   *     de las jornadas cargadas (no de tus boletos).
   *  3. Tu historial personal con ese equipo, sacado SOLO de tus quinielas
   *     anteriores ya evaluadas (cuántas veces acertaste cuando era favorito).
   * Devuelve un veredicto por casilla, las correcciones que más mejoran el
   * boleto y una versión corregida con su probabilidad de 15.
   */
  function aconsejarQuiniela(partidos, signos, pleno, opciones) {
    const op = opciones || {};
    const presupuesto = op.presupuesto === 'sin-aumentar' ? 'sin-aumentar' : 'aumentar';
    const sinAumentar = presupuesto === 'sin-aumentar';
    const bloquearE8 = Boolean(op.bloquearE8);
    if (!Array.isArray(partidos) || partidos.length === 0) return null;

    const normalizados = normalizarSignos(signos);
    const porEquipo = {};
    (op.equipos || []).forEach(e => { porEquipo[e.nombre] = e; });
    const historial = op.historial || {};
    const posiciones = {};
    ((op.diagnostico && op.diagnostico.porPosicion) || []).forEach(p => { posiciones[p.indice] = p; });
    const prediccion = normalizarPleno(pleno);

    const casillas = partidos.slice(0, 15).map((p, i) => {
      const indice = i + 1;
      const esPleno = i >= 14;
      const pos = posiciones[indice];

      if (esPleno) {
        const marcador = p.marcador || null;
        // La jugada del boleto: 0, 1, 2 o M (3 o más), con su probabilidad agregada.
        const mejor = marcador ? (marcador.mejorBoleto || marcador.mejor) : null;
        const mejorTexto = mejor ? textoPleno(mejor) : '';
        const probMejor = mejor ? probabilidadPleno(marcador, mejor) : 0;
        const prob = (prediccion && marcador) ? probabilidadPleno(marcador, prediccion) : null;
        const motivos = [];
        let nivel = 'bien';
        let sugerencia;

        if (!prediccion) {
          nivel = 'mal';
          motivos.push('Casilla 15 vacía: el pleno pide el marcador del boleto (0, 1, 2 o M) y no se cubre con un doble.');
          sugerencia = mejor ? `Juega el ${mejorTexto}, el marcador más probable (${pct(probMejor)}).` : 'Escribe un marcador.';
        } else if (!marcador || !mejor) {
          nivel = 'aviso';
          motivos.push('No hay datos suficientes de este partido para estimar el marcador del pleno.');
          sugerencia = 'Revisa que los dos equipos tengan historial en las jornadas cargadas.';
        } else if (textoPleno(prediccion) === mejorTexto) {
          motivos.push(`Es el marcador más probable del boleto (${pct(probMejor)}).`);
          sugerencia = 'Déjalo: no hay marcador mejor.';
        } else {
          const cerca = prob >= 0.05;
          nivel = cerca ? 'bien' : (prob >= 0.03 ? 'arriesgado' : 'mal');
          motivos.push(`Ese marcador tiene un ${pct(prob, 1)}; el más probable es el ${mejorTexto} (${pct(probMejor, 1)}).`);
          sugerencia = cerca
            ? 'Déjalo: está entre los marcadores probables.'
            : `Cambia al ${mejorTexto}: es el que más veces sale en el modelo.`;
        }

        return {
          indice, local: p.local, visitante: p.visitante, esPleno,
          elegidos: prediccion ? textoPleno(prediccion) : '',
          q: prob || 0,
          probMejor,
          nivel, motivos, sugerencia,
          mejor: mejor ? { local: mejor.local, visitante: mejor.visitante, prob: probMejor, texto: mejorTexto } : null
        };
      }

      const probs = p.probs || { p1: 1 / 3, pX: 1 / 3, p2: 1 / 3 };
      const ordenadas = [['1', probs.p1], ['X', probs.pX], ['2', probs.p2]]
        .sort((a, b) => b[1] - a[1]);
      const mejorSigno = ordenadas[0][0];
      const mejorProb = ordenadas[0][1];
      const esAbierto = mejorProb < 0.5;
      const segundoSigno = ordenadas[1][0];
      const segundaProb = ordenadas[1][1];
      const elegidos = normalizados[i] || '';
      const q = elegidos ? sumaProbabilidad(probs, elegidos) : 0;
      const cubierto = Boolean(elegidos && elegidos.includes(mejorSigno));
      const esSegundoSigno = Boolean(elegidos && elegidos.length === 1 && elegidos === segundoSigno);
      // La X también vale cuando es el tercer signo pero está a tiro del
      // segundo: en un partido abierto es una alternativa, no un error.
      const xCompetitiva = elegidos === 'X' && probs.pX >= segundaProb - 0.05;
      const xSegundo = (esSegundoSigno || xCompetitiva) && elegidos === 'X';
      const favorito = mejorSigno === '1' ? p.local : (mejorSigno === '2' ? p.visitante : null);
      const perfil = favorito ? (porEquipo[favorito] || null) : null;
      const conMuestra = Boolean(perfil && perfil.comoFavorito >= CONFIG.MIN_FAVORITO);
      const fallosEquipo = perfil
        ? (perfil.fallosComoFavorito !== undefined ? perfil.fallosComoFavorito : perfil.fallos)
        : 0;
      const mio = favorito ? (historial[favorito] || null) : null;

      const motivos = [];
      let nivel = 'bien';

      if (!elegidos) {
        nivel = 'mal';
        motivos.push('Casilla vacía: se cuenta como fallo.');
      } else if (!cubierto) {
        const cerca = q >= 0.28 && (mejorProb - q) <= 0.08;
        // En un partido abierto el segundo signo no es un error: es la
        // alternativa que el doble debe cubrir. La X es la que más se tira.
        const segundoEnAbierto = (esSegundoSigno || xCompetitiva) && esAbierto;
        nivel = cerca ? 'aviso' : (segundoEnAbierto ? 'arriesgado' : 'mal');
        if (esSegundoSigno && esAbierto) {
          motivos.push(xSegundo
            ? `El modelo prefiere el ${mejorSigno} (${pct(mejorProb)}), pero tu X es el segundo signo (${pct(q)}) y el partido está abierto: el empate no es un error de bulto.`
            : `El modelo prefiere el ${mejorSigno} (${pct(mejorProb)}), pero tu ${elegidos} es el segundo signo (${pct(q)}) y el partido está abierto.`);
        } else if (esSegundoSigno) {
          motivos.push(`El modelo prefiere el ${mejorSigno} (${pct(mejorProb)}); tu ${elegidos} es el segundo signo (${pct(q)}), pero el partido tiene favorito claro: aquí el ${elegidos} queda lejos.`);
        } else if (xCompetitiva && esAbierto) {
          motivos.push(`El modelo prefiere el ${mejorSigno} (${pct(mejorProb)}), pero tu X (${pct(q)}) está a menos de cinco puntos del segundo signo (${pct(segundaProb)}) y el partido está abierto: el empate es una alternativa real, no un error.`);
        } else if (xCompetitiva) {
          motivos.push(`El modelo prefiere el ${mejorSigno} (${pct(mejorProb)}); tu X (${pct(q)}) está cerca del segundo signo (${pct(segundaProb)}), pero el partido tiene favorito claro.`);
        } else {
          motivos.push(cerca
            ? `El modelo prefiere el ${mejorSigno} (${pct(mejorProb)}), pero tu ${elegidos} está cerca (${pct(q)}).`
            : `No llevas el ${mejorSigno}, que es el signo más probable (${pct(mejorProb)}).`);
        }
      }

      const esDoble = elegidos.length > 1;
      const coberturaDoble = elegidos.length === 3 ? 'tu triple lo cubre' : 'tu doble lo cubre';
      if (conMuestra && fallosEquipo >= CONFIG.MIN_FAVORITO && fallosEquipo === perfil.comoFavorito) {
        motivos.push(`Datos de la liga: ${favorito} fue favorito en ${perfil.comoFavorito} partidos y no ganó ninguno${esDoble ? `; ${coberturaDoble}.` : '.'}`);
        if (nivel === 'bien' && !esDoble) nivel = 'arriesgado';
      } else if (conMuestra && perfil.tasaFallo !== null && perfil.tasaFallo >= 0.6) {
        motivos.push(`Datos de la liga: ${favorito} no ganó en ${fallosEquipo} de ${perfil.comoFavorito} partidos como favorito (${pct(perfil.tasaFallo)})${esDoble ? `; ${coberturaDoble}.` : '.'}`);
        if (nivel === 'bien' && !esDoble) nivel = 'arriesgado';
      } else if (conMuestra && fallosEquipo === 0) {
        motivos.push(`Datos de la liga: ${favorito} ganó en ${perfil.comoFavorito} de ${perfil.comoFavorito} partidos como favorito.`);
      }

      if (mio && mio.veces >= 2) {
        if (mio.aciertos === 0) {
          motivos.push(`En tus quinielas: 0 de ${mio.veces} cuando ${favorito} era favorito${esDoble ? `; ${coberturaDoble}` : ''}.`);
          if (nivel === 'bien' && !esDoble) nivel = 'arriesgado';
        } else if (mio.aciertos === mio.veces) {
          motivos.push(`En tus quinielas: acertaste ${mio.aciertos} de ${mio.veces} cuando ${favorito} era favorito.`);
        }
      }

      // Abierto = el modelo no ve un favorito claro (el signo más probable no llega al 50%).
      // No es un fallo: es donde el doble rinde. Se mide por el partido, no por el signo que lleves.
      const abierto = Boolean(elegidos && elegidos.length === 1 && esAbierto);
      if (abierto) {
        motivos.push(`Partido abierto: el signo más probable solo llega al ${pct(mejorProb)}.`);
      }
      if (elegidos.length === 3) {
        motivos.push(`Triple: cuesta 3 columnas y cubre el ${pct(q)}.`);
      }
      if (pos && pos.n >= 3 && pos.tasa >= 0.6) {
        motivos.push(`En tus quinielas: en la casilla ${indice} has fallado ${pos.fallos} de ${pos.n} veces (${pct(pos.tasa)}).`);
      }

      let sugerencia;
      let dobleSugerido = null;
      if (!elegidos) {
        sugerencia = `Ponle ${mejorSigno}: es el más probable (${pct(mejorProb)}).`;
      } else if (!cubierto) {
        if ((esSegundoSigno || xCompetitiva) && (esAbierto || nivel !== 'mal')) {
          const doble = [mejorSigno, elegidos]
            .sort((a, b) => ORDEN.indexOf(a) - ORDEN.indexOf(b)).join('');
          const dobleModelo = [mejorSigno, segundoSigno]
            .sort((a, b) => ORDEN.indexOf(a) - ORDEN.indexOf(b)).join('');
          const comparativa = segundoSigno !== elegidos
            ? ` El doble ${dobleModelo} te daría ${pct(mejorProb + segundaProb)}, pero se lleva el ${elegidos}.`
            : '';
          sugerencia = nivel === 'aviso'
            ? `Está igualado: el ${mejorSigno} tiene un ${pct(mejorProb)} y tu ${elegidos} un ${pct(q)}. No es un error; si quieres cubrir los dos, dóblalo a ${doble} (${pct(q + mejorProb)} con una columna más).${comparativa}`
            : `Tu ${elegidos} es ${esSegundoSigno ? 'el segundo signo' : 'una alternativa real'}: puedes mantenerlo. Si quieres cubrir también al modelo, dóblalo a ${doble} y pasarías del ${pct(q)} al ${pct(q + mejorProb)} con una columna más${xSegundo ? ', sin renunciar al empate' : ''}.${comparativa}`;
          dobleSugerido = {
            signos: doble,
            q: q + mejorProb,
            ganancia: mejorProb,
            opcional: nivel === 'aviso',
            motivo: 'cubrir el favorito'
          };
        } else {
          sugerencia = nivel === 'aviso'
            ? `Está igualado: el ${mejorSigno} tiene un ${pct(mejorProb)} y tu ${elegidos} un ${pct(q)}. No es un error; si quieres seguir al modelo, mete el ${mejorSigno}.`
            : `Mételo en ${mejorSigno} (${pct(mejorProb)})${elegidos.length > 1 ? ' o, al menos, añádelo al doble' : ''}.`;
        }
      } else if (nivel === 'arriesgado' && elegidos.length === 1) {
        const doble = [mejorSigno, segundoSigno]
          .sort((a, b) => ORDEN.indexOf(a) - ORDEN.indexOf(b)).join('');
        sugerencia = `Dóblalo a ${doble}: pasarías del ${pct(q)} al ${pct(q + segundaProb)} con una columna más.`;
        dobleSugerido = {
          signos: doble,
          q: q + segundaProb,
          ganancia: segundaProb,
          opcional: false,
          motivo: 'fijo de riesgo'
        };
      } else if (elegidos.length > 1) {
        sugerencia = `Bien cubierto (${pct(q)}).`;
      } else if (abierto) {
        const doble = [mejorSigno, segundoSigno]
          .sort((a, b) => ORDEN.indexOf(a) - ORDEN.indexOf(b)).join('');
        sugerencia = `Déjalo fijo (o dóblalo si te sobra presupuesto): ${pct(q)} de cobertura.`;
        dobleSugerido = {
          signos: doble,
          q: q + segundaProb,
          ganancia: segundaProb,
          opcional: true,
          motivo: 'partido abierto'
        };
      } else {
        sugerencia = `Déjalo fijo: ${pct(q)} de cobertura.`;
      }

      // Si el usuario no quiere gastar más, no le proponemos doblar: el
      // doble cuesta una columna. Le dejamos la alternativa gratuita y, si
      // la hay, le explicamos qué ganaría doblando para que decida después.
      if (sinAumentar && dobleSugerido) {
        if (nivel === 'mal') {
          sugerencia = `Mételo en ${mejorSigno} (${pct(mejorProb)}) sin añadir columnas.`;
        } else if (cubierto) {
          sugerencia = `Mantén tu ${elegidos} (${pct(q)}); doblarlo a ${dobleSugerido.signos} subiría a ${pct(dobleSugerido.q)}, pero añade una columna.`;
        } else {
          sugerencia = `Mantén tu ${elegidos} (${pct(q)}) o cámbialo al ${mejorSigno} (${pct(mejorProb)}) sin añadir columnas; doblar a ${dobleSugerido.signos} llega al ${pct(dobleSugerido.q)} y cuesta una columna.`;
        }
      }

      return {
        indice, local: p.local, visitante: p.visitante, esPleno,
        elegidos, probs, q, cubierto, abierto, nivel, motivos, sugerencia,
        mejorSigno, mejorProb, segundoSigno, segundaProb, esSegundoSigno, xCompetitiva,
        favorito, perfil, conMuestra, esAbierto, historialPersonal: mio,
        dobleSugerido
      };
    });

    const deSignos = casillas.filter(c => !c.esPleno);
    const plenoCasilla = casillas.find(c => c.esPleno) || null;
    const probPleno = plenoCasilla ? plenoCasilla.q : 0;
    // El pleno solo se corrige si va claramente contra el modelo; si el tuyo
    // está entre los probables, el boleto corregido lo respeta.
    const corregirPleno = Boolean(plenoCasilla && plenoCasilla.nivel === 'mal');
    const probPlenoAlt = plenoCasilla
      ? (corregirPleno ? Number(plenoCasilla.probMejor) || 0 : Number(probPleno) || 0)
      : 0;

    const elige8Leido = normalizarElige8(op.elige8);
    const indicesE8Leido = elige8Leido && !elige8Leido.error ? elige8Leido.indices : null;
    const indicesE8Fijos = bloquearE8 ? indicesE8Leido : null;
    if (indicesE8Fijos) {
      casillas.forEach(c => {
        if (indicesE8Fijos.includes(c.indice)) c.bloqueada = true;
      });
    }

    function resumenDe(listaSignos, probPlenoBoleto, indicesE8) {
      const columnas = listaSignos.reduce((acc, s) => acc * Math.max(1, String(s || '').length), 1);
      const esperados = listaSignos.reduce((acc, s, i) =>
        acc + (s ? sumaProbabilidad(deSignos[i].probs, s) : 0), 0);
      const p15 = listaSignos.reduce((acc, s, i) =>
        acc * (s ? sumaProbabilidad(deSignos[i].probs, s) : 0), 1) * probPlenoBoleto;
      const columnasE8 = Array.isArray(indicesE8) && indicesE8.length
        ? indicesE8.reduce((acc, i) => acc * Math.max(1, String(listaSignos[i - 1] || '').length), 1)
        : 0;
      const coste = costeBoleto(columnas, columnasE8);
      return {
        signos: listaSignos.slice(),
        columnas,
        coste: coste.quiniela,
        costeElige8: coste.elige8,
        costeTotal: coste.total,
        aciertosEsperados: esperados,
        prob15: p15
      };
    }

    const actual = resumenDe(deSignos.map(c => c.elegidos), probPleno, indicesE8Leido);
    // Solo cambia lo que va claramente contra el modelo: un segundo signo o
    // una X competitiva en partido abierto se quedan como los jugaste.
    const signoCorregido = c => {
      if (c.bloqueada) return c.elegidos;
      if (c.cubierto) return c.elegidos;
      if ((c.esSegundoSigno || c.xCompetitiva) && c.esAbierto) return c.elegidos;
      return c.mejorSigno;
    };
    const alternativa = resumenDe(deSignos.map(signoCorregido), probPlenoAlt, indicesE8Leido);
    alternativa.pleno = plenoCasilla
      ? (corregirPleno
        ? (plenoCasilla.mejor ? textoPleno(plenoCasilla.mejor) : null)
        : plenoCasilla.elegidos || (plenoCasilla.mejor ? textoPleno(plenoCasilla.mejor) : null))
      : null;
    alternativa.probPleno = probPlenoAlt;

    let elige8 = null;

    // Analiza un Elige 8 sobre un conjunto de 14 casillas. Se usa dos veces:
    // con los signos actuales y con el boleto corregido que propone la app.
    function analizarElige8(base, indices) {
      const seleccion = indices.map(i => base[i - 1]).filter(Boolean);
      const columnas = seleccion.reduce((acc, c) => acc * Math.max(1, c.elegidos.length), 1);
      const p8 = seleccion.reduce((acc, c) => acc * c.q, 1);
      const sinSigno = seleccion.filter(c => !c.elegidos).length;
      const resumenPartido = c => ({
        indice: c.indice,
        local: c.local,
        visitante: c.visitante,
        signos: c.elegidos,
        q: c.q
      });

      const conSigno = base.filter(c => !c.esPleno && c.elegidos);
      let mejores = null;
      if (conSigno.length < 8) {
        mejores = { faltanSignos: 8 - conSigno.length };
      } else {
        const ordenados = conSigno.slice().sort((a, b) =>
          b.q - a.q || a.elegidos.length - b.elegidos.length || a.indice - b.indice);
        const elegidosMejor = ordenados.slice(0, 8);
        const indicesMejor = elegidosMejor.map(c => c.indice).sort((a, b) => a - b);
        const p8Mejor = elegidosMejor.reduce((acc, c) => acc * c.q, 1);
        const columnasMejor = elegidosMejor.reduce((acc, c) => acc * Math.max(1, c.elegidos.length), 1);
        const actuales = new Set(indices);
        const mejoresSet = new Set(indicesMejor);
        const salen = seleccion
          .filter(c => !mejoresSet.has(c.indice))
          .sort((a, b) => a.q - b.q || a.indice - b.indice);
        const entran = elegidosMejor
          .filter(c => !actuales.has(c.indice))
          .sort((a, b) => b.q - a.q || a.indice - b.indice);
        const cambios = salen.slice(0, entran.length).map((sale, i) => {
          const entra = entran[i];
          return {
            sale: resumenPartido(sale),
            entra: resumenPartido(entra),
            ganancia: entra.q - sale.q
          };
        });
        mejores = {
          indices: indicesMejor,
          p8: p8Mejor,
          columnas: columnasMejor,
          dobles: elegidosMejor.filter(c => c.elegidos.length > 1).length,
          coste: redondear(columnasMejor * CONFIG.PRECIO_ELIGE8),
          coinciden: 8 - salen.length,
          mejora: p8Mejor - p8,
          cambios
        };
      }

      return {
        indices,
        partidos: seleccion.map(c => ({
          indice: c.indice,
          local: c.local,
          visitante: c.visitante,
          signos: c.elegidos,
          q: c.q
        })),
        columnas,
        dobles: seleccion.filter(c => c.elegidos.length > 1).length,
        p8,
        aciertosEsperados: seleccion.reduce((acc, c) => acc + c.q, 0),
        coste: redondear(columnas * CONFIG.PRECIO_ELIGE8),
        sinSigno,
        mejores
      };
    }

    if (elige8Leido) {
      if (elige8Leido.error) {
        elige8 = elige8Leido;
      } else {
        const indices = elige8Leido.indices;
        const actualE8 = analizarElige8(deSignos, indices);
        const signosPlan = alternativa.signos;
        const casillasPlan = deSignos.map((c, i) => {
          const signos = signosPlan[i] || '';
          return {
            ...c,
            elegidos: signos,
            q: signos ? sumaProbabilidad(c.probs, signos) : 0
          };
        });

        // Busca las 8 casillas con mayor probabilidad. Si no se permite gastar
        // más, se limita a las columnas que ya costaba el Elige 8 actual.
        function mejorElige8ConLimite(base, limiteColumnas) {
          const candidatos = base.filter(c =>
            !c.esPleno && c.indice >= 1 && c.indice <= 14 && c.elegidos);
          if (candidatos.length < 8) return null;

          let mejor = null;
          const elegidos = [];
          const explorar = desde => {
            if (elegidos.length === 8) {
              const columnas = elegidos.reduce((acc, i) =>
                acc * Math.max(1, candidatos[i].elegidos.length), 1);
              if (limiteColumnas !== null && limiteColumnas !== undefined
                && columnas > limiteColumnas) return;
              const p8 = elegidos.reduce((acc, i) => acc * candidatos[i].q, 1);
              const indices = elegidos.map(i => candidatos[i].indice).sort((a, b) => a - b);
              let gana = !mejor || p8 > mejor.p8 + 1e-12;
              if (!gana && Math.abs(p8 - mejor.p8) <= 1e-12) {
                if (columnas < mejor.columnas) {
                  gana = true;
                } else if (columnas === mejor.columnas) {
                  // A igual probabilidad y coste, prefiere la lista menor.
                  gana = indices.some((n, k) => n !== mejor.indices[k]
                    && indices.slice(0, k).every((m, j) => m === mejor.indices[j])
                    && n < mejor.indices[k]);
                }
              }
              if (gana) mejor = { indices, p8, columnas };
              return;
            }
            for (let i = desde; i <= candidatos.length - (8 - elegidos.length); i++) {
              elegidos.push(i);
              explorar(i + 1);
              elegidos.pop();
            }
          };
          explorar(0);
          return mejor ? mejor.indices : null;
        }

        const maximoTotal = Number(op.maximoTotal);
        const limiteColumnas = sinAumentar
          ? actualE8.columnas
          : (Number.isFinite(maximoTotal) && maximoTotal > 0
            ? Math.floor((maximoTotal - alternativa.coste) / CONFIG.PRECIO_ELIGE8 + 1e-9)
            : null);
        const indicesCorregidos = mejorElige8ConLimite(casillasPlan, limiteColumnas) || indices;
        const corregidoE8 = analizarElige8(casillasPlan, indicesCorregidos);
        const cambiaSeleccion = indicesCorregidos.some((ind, i) => ind !== indices[i]);
        const cambiaSignos = indices.some(i =>
          (casillasPlan[i - 1].elegidos || '') !== (deSignos[i - 1].elegidos || ''));
        elige8 = {
          ...actualE8,
          corregido: corregidoE8,
          cambiaPlan: cambiaSeleccion || cambiaSignos,
          cambiaSeleccion,
          mejoraP8: corregidoE8.p8 - actualE8.p8,
          costeSube: corregidoE8.coste > actualE8.coste + 1e-9
        };
        if (indicesE8Fijos) {
          elige8 = {
            ...actualE8,
            corregido: actualE8,
            cambiaPlan: false,
            cambiaSeleccion: false,
            mejoraP8: 0,
            costeSube: false,
            fijado: true
          };
        }
      }
    }

    const correcciones = deSignos
      .filter(c => c.nivel === 'mal' || (c.nivel === 'arriesgado' && c.elegidos.length === 1))
      .map(c => {
        const corregir = !c.cubierto;
        const sumarDoble = corregir && (c.esSegundoSigno || c.xCompetitiva) && c.esAbierto;
        // Si el signo ya cubre al favorito (fijo arriesgado), el doble se hace
        // con el segundo signo; si no lo cubre, se añade el favorito.
        const doble = [c.mejorSigno, corregir ? c.elegidos : c.segundoSigno]
          .sort((a, b) => ORDEN.indexOf(a) - ORDEN.indexOf(b)).join('');
        const dobleModelo = [c.mejorSigno, c.segundoSigno]
          .sort((a, b) => ORDEN.indexOf(a) - ORDEN.indexOf(b)).join('');
        const comparativa = sumarDoble && c.segundoSigno !== c.elegidos
          ? ` El doble ${dobleModelo} te daría ${pct(c.mejorProb + c.segundaProb)}, pero se lleva el ${c.elegidos}.`
          : '';
        return {
          indice: c.indice,
          local: c.local,
          visitante: c.visitante,
          de: c.elegidos || '—',
          a: corregir ? (sumarDoble ? doble : c.mejorSigno) : doble,
          motivo: corregir
            ? (sumarDoble
              ? `Añade el ${c.mejorSigno} a tu ${c.elegidos} (${doble}): ${pct(c.q + c.mejorProb)} con una columna más y conservas el ${c.elegidos === 'X' ? 'empate' : 'segundo signo'}.${comparativa}`
              : (c.elegidos
                ? `Cambia ${c.elegidos} por ${c.mejorSigno}: el modelo le da ${pct(c.mejorProb)}.`
                : `Rellena con ${c.mejorSigno}: el modelo le da ${pct(c.mejorProb)}.`))
            : `Dobla a ${doble}: sube del ${pct(c.q)} al ${pct(c.q + c.segundaProb)}.`,
          ganancia: corregir ? (sumarDoble ? c.mejorProb : c.mejorProb - c.q) : c.segundaProb,
          columnasExtra: corregir ? (sumarDoble ? 1 : 0) : 1,
          bloqueada: Boolean(c.bloqueada)
        };
      })
      // En el Elige 8 bloqueado se permite añadir un doble, pero nunca
      // cambiar el signo base por otro: los cambios gratuitos no entran.
      .filter(c => !c.bloqueada || c.columnasExtra > 0)
      .sort((a, b) => b.ganancia - a.ganancia)
      .filter(c => !sinAumentar || c.columnasExtra === 0)
      .slice(0, 5);

    const yaRecomendadas = new Set(correcciones.map(c => c.indice));
    const doblesRecomendados = sinAumentar ? [] : deSignos
      .filter(c => c.dobleSugerido)
      .map(c => ({
        indice: c.indice,
        local: c.local,
        visitante: c.visitante,
        signos: c.dobleSugerido.signos,
        q: c.q,
        qDoble: c.dobleSugerido.q,
        ganancia: c.dobleSugerido.ganancia,
        opcional: c.dobleSugerido.opcional,
        actual: c.elegidos
      }))
      .sort((a, b) => b.ganancia - a.ganancia || a.indice - b.indice);
    const dobles = doblesRecomendados
      .filter(d => !yaRecomendadas.has(d.indice))
      .slice(0, 3)
      .map(d => ({
        indice: d.indice,
        local: d.local,
        visitante: d.visitante,
        signos: d.signos,
        ganancia: d.ganancia
      }));

    const costeElige8 = elige8 && !elige8.error ? elige8.coste : 0;

    const malas = casillas.filter(c => c.nivel === 'mal');
    const arriesgadas = casillas.filter(c => c.nivel === 'arriesgado');
    let titular;
    if (malas.length) {
      const primera = malas[0];
      titular = {
        titulo: malas.length === 1
          ? 'Una casilla te puede costar el boleto'
          : `${malas.length} casillas te pueden costar el boleto`,
        detalle: primera.esPleno
          ? `El pleno: ${primera.motivos[0]} ${primera.sugerencia}`
          : `La más clara es la ${primera.indice} (${primera.local} vs ${primera.visitante}): ${primera.motivos[0]} ${primera.sugerencia}`
      };
    } else if (arriesgadas.length) {
      titular = {
        titulo: arriesgadas.length === 1
          ? 'Un fijo de riesgo'
          : `${arriesgadas.length} casillas de riesgo`,
        detalle: `No hay casillas que vayan claramente contra el modelo, pero ${arriesgadas.length === 1 ? 'hay un fijo' : 'hay fijos'} en equipos que fallan como favoritos (dato de la liga) o con los que tú no aciertas (tus quinielas). Revisa la columna «Consejo»: ahí está el motivo de cada uno.`
      };
    } else {
      titular = {
        titulo: 'Boleto coherente con el modelo',
        detalle: 'No hay fallos claros: donde te separas del modelo la diferencia es pequeña. Si quieres subir la probabilidad, usa el optimizador con más columnas.'
      };
    }

    return {
      casillas,
      resumen: {
        columnas: actual.columnas,
        coste: actual.coste,
        costeElige8,
        costeTotal: actual.costeTotal,
        aciertosEsperados: actual.aciertosEsperados,
        prob15: actual.prob15,
        bien: casillas.filter(c => c.nivel === 'bien').length,
        arriesgado: arriesgadas.length,
        mal: malas.length,
        avisos: casillas.filter(c => c.nivel === 'aviso').length,
        abiertos: deSignos.filter(c => c.esAbierto).length,
        sinRellenar: casillas.filter(c => !c.elegidos).length
      },
      elige8,
      presupuesto,
      doblesRecomendados,
      correcciones,
      dobles,
      alternativa,
      titular
    };
  }

  /**
   * Elige, entre los dobles recomendados, el conjunto que más cobertura añade
   * sin superar un presupuesto máximo total (quiniela + Elige 8 + dobles).
   * El coste se recalcula con las columnas reales de la quiniela y del 8:
   * un doble fuera del Elige 8 suma una columna de quiniela; uno dentro sube
   * además el 8.
   */
  function planDoblesConPresupuesto(resultado, maximo) {
    if (!resultado || !resultado.alternativa || !Array.isArray(resultado.alternativa.signos)) return null;
    const limite = aNumero(maximo);
    if (limite === null || limite < 0) return null;

    const baseSignos = resultado.alternativa.signos.slice(0, 14).map(s => String(s || ''));
    const e8 = resultado.elige8 && !resultado.elige8.error
      ? (resultado.elige8.corregido || resultado.elige8)
      : null;
    const e8Indices = e8 && Array.isArray(e8.indices) ? e8.indices.slice() : [];

    const costeDe = signos => {
      const columnas = signos.reduce((acc, s) => acc * Math.max(1, String(s || '').length), 1);
      const columnasE8 = e8Indices.length
        ? e8Indices.reduce((acc, i) => acc * Math.max(1, String(signos[i - 1] || '').length), 1)
        : 0;
      return costeBoleto(columnas, columnasE8);
    };

    const baseCoste = costeDe(baseSignos);
    const costeBase = redondear(baseCoste.total);
    const p8Base = e8 ? e8.p8 : null;
    const vacio = {
      maximo: redondear(limite),
      costeBase,
      costeTotal: costeBase,
      costeQuiniela: baseCoste.quiniela,
      costeElige8: baseCoste.elige8,
      margen: redondear(Math.max(0, limite - costeBase)),
      seleccionados: [],
      noCaben: [],
      p8Base,
      p8Plan: p8Base,
      p8Mejora: 0,
      imposible: limite + 1e-9 < costeBase
    };
    if (vacio.imposible) return vacio;

    // Candidatos: los dobles que la app ya recomienda (los tres adicionales y
    // las correcciones que cuestan una columna). No llenamos el plan con
    // dobles opcionales que antes no aparecían en la recomendación.
    const indices = new Set();
    (resultado.dobles || []).forEach(d => indices.add(Number(d && d.indice)));
    (resultado.correcciones || []).forEach(c => {
      if (Number(c && c.columnasExtra) > 0) indices.add(Number(c.indice));
    });
    const candidatos = [];
    const vistos = new Set();
    [...(resultado.doblesRecomendados || []), ...(resultado.dobles || [])].forEach(d => {
      const indice = Number(d && d.indice);
      if (!indices.has(indice) || !Number.isInteger(indice) || indice < 1 || indice > 14 || vistos.has(indice)) return;
      vistos.add(indice);
      candidatos.push({ ...d, indice });
    });

    let mejor = { mascara: 0, ganancia: 0, coste: baseCoste, p8: p8Base };
    const totalMascaras = Math.pow(2, candidatos.length);
    for (let mascara = 1; mascara < totalMascaras; mascara++) {
      const signos = baseSignos.slice();
      const elegidos = [];
      let ganancia = 0;
      for (let j = 0; j < candidatos.length; j++) {
        if (!(mascara & (1 << j))) continue;
        const d = candidatos[j];
        signos[d.indice - 1] = d.signos;
        elegidos.push(d);
        ganancia += Number(d.ganancia) || 0;
      }
      const coste = costeDe(signos);
      if (coste.total > limite + 1e-9) continue;

      // A igual cobertura, el plan que mejora el Elige 8 gana al que solo
      // añade dobles fuera del 8. Si no hay Elige 8, decide el coste.
      const p8 = e8
        ? e8Indices.reduce((acc, indice) => {
          const doble = elegidos.find(d => d.indice === indice);
          if (doble) return acc * (Number(doble.qDoble) || 0);
          const parte = (e8.partidos || []).find(p => p.indice === indice);
          return acc * (parte ? Number(parte.q) || 0 : 0);
        }, 1)
        : null;
      const mismaGanancia = Math.abs(ganancia - mejor.ganancia) <= 1e-12;
      const mismoP8 = p8 === null && mejor.p8 === null
        ? true
        : (p8 !== null && mejor.p8 !== null && Math.abs(p8 - mejor.p8) <= 1e-12);
      const mejoraP8 = p8 !== null && (mejor.p8 === null || p8 > mejor.p8 + 1e-12);
      const mejorCoste = coste.total < mejor.coste.total - 1e-9;
      if (ganancia > mejor.ganancia + 1e-12
        || (mismaGanancia && (mejoraP8 || (mismoP8 && mejorCoste)))) {
        mejor = { mascara, ganancia, coste, p8 };
      }
    }

    const seleccionadosBase = candidatos.filter((d, j) => mejor.mascara & (1 << j));
    const signosPlan = baseSignos.slice();
    seleccionadosBase.forEach(d => { signosPlan[d.indice - 1] = d.signos; });
    const costePlan = costeDe(signosPlan);

    const seleccionados = seleccionadosBase.map(d => {
      const signosUno = baseSignos.slice();
      signosUno[d.indice - 1] = d.signos;
      const costeUno = costeDe(signosUno);
      return {
        ...d,
        dentroE8: e8Indices.includes(d.indice),
        costeTotal: redondear(costeUno.total),
        costeQuiniela: costeUno.quiniela,
        costeElige8: costeUno.elige8
      };
    });

    let p8Plan = null;
    if (e8) {
      p8Plan = e8Indices.reduce((acc, indice) => {
        const doble = seleccionadosBase.find(d => d.indice === indice);
        if (doble) return acc * (Number(doble.qDoble) || 0);
        const parte = (e8.partidos || []).find(p => p.indice === indice);
        return acc * (parte ? Number(parte.q) || 0 : 0);
      }, 1);
    }

    const noCaben = candidatos
      .filter(d => !seleccionadosBase.includes(d))
      .map(d => {
        const signosUno = baseSignos.slice();
        signosUno[d.indice - 1] = d.signos;
        return { ...d, costeTotal: redondear(costeDe(signosUno).total) };
      })
      .filter(d => d.costeTotal > limite + 1e-9)
      .sort((a, b) => a.costeTotal - b.costeTotal)
      .slice(0, 3);

    return {
      maximo: redondear(limite),
      costeBase,
      costeTotal: redondear(costePlan.total),
      costeQuiniela: costePlan.quiniela,
      costeElige8: costePlan.elige8,
      margen: redondear(Math.max(0, limite - costePlan.total)),
      seleccionados,
      noCaben,
      p8Base,
      p8Plan,
      p8Mejora: p8Base === null || p8Plan === null ? 0 : p8Plan - p8Base,
      imposible: false
    };
  }

  /**
   * Mejora SOLO el Elige 8. Conserva los 14 signos y el pleno del boleto y
   * busca las 8 casillas con mayor P(8) cuyo total (quiniela + Elige 8)
   * quepa en el máximo. No añade dobles ni corrige signos.
   */
  function mejorarSoloElige8(partidos, signos, elige8, opciones) {
    const op = opciones || {};
    const limite = aNumero(op.maximoTotal);
    if (!Array.isArray(partidos) || partidos.length < 14) {
      return { error: 'Faltan partidos para calcular el Elige 8.' };
    }
    if (limite === null || limite <= 0) {
      return { error: 'Escribe un presupuesto máximo en euros.' };
    }

    const normalizados = normalizarSignos(signos);
    const filas = partidos.slice(0, 14).map((p, i) => {
      const signo = normalizados[i] || '';
      return {
        indice: i + 1,
        local: p.local,
        visitante: p.visitante,
        signos: signo,
        q: signo ? sumaProbabilidad(p.probs, signo) : 0,
        columnas: Math.max(1, signo.length)
      };
    });
    const conSigno = filas.filter(f => f.signos);
    if (conSigno.length < 8) {
      return { error: 'Necesito al menos 8 casillas con signo para optimizar el Elige 8.' };
    }

    const columnasBase = filas.reduce((acc, f) => acc * f.columnas, 1);
    const analizar = indices => {
      const elegidos = indices.map(i => filas[i - 1]);
      const columnas = elegidos.reduce((acc, f) => acc * f.columnas, 1);
      const p8 = elegidos.reduce((acc, f) => acc * f.q, 1);
      const coste = costeBoleto(columnasBase, columnas);
      return {
        indices: indices.slice(),
        partidos: elegidos.map(f => ({
          indice: f.indice,
          local: f.local,
          visitante: f.visitante,
          signos: f.signos,
          q: f.q
        })),
        p8,
        columnas,
        coste: coste.elige8,
        costeQuiniela: coste.quiniela,
        costeTotal: coste.total
      };
    };

    const actualLeido = normalizarElige8(elige8);
    const actual = actualLeido && !actualLeido.error ? analizar(actualLeido.indices) : null;

    let mejor = null;
    let minimo = null;
    const disponibles = conSigno.map(f => f.indice);
    const evaluar = indices => {
      const opcion = analizar(indices);
      if (!minimo || opcion.costeTotal < minimo.costeTotal - 1e-9) minimo = opcion;
      if (opcion.costeTotal > limite + 1e-9) return;
      if (!mejor
        || opcion.p8 > mejor.p8 + 1e-12
        || (Math.abs(opcion.p8 - mejor.p8) <= 1e-12 && opcion.costeTotal < mejor.costeTotal - 1e-9)) {
        mejor = opcion;
      }
    };
    const recorrer = (inicio, seleccion) => {
      if (seleccion.length === 8) { evaluar(seleccion); return; }
      const faltan = 8 - seleccion.length;
      for (let i = inicio; i <= disponibles.length - faltan; i++) {
        seleccion.push(disponibles[i]);
        recorrer(i + 1, seleccion);
        seleccion.pop();
      }
    };
    recorrer(0, []);

    if (!mejor) {
      return {
        error: `Con ${redondear(limite).toFixed(2).replace('.', ',')} € no cabe ningún Elige 8.`,
        maximo: redondear(limite),
        minimo: minimo ? redondear(minimo.costeTotal) : null
      };
    }

    return {
      maximo: redondear(limite),
      actual,
      indices: mejor.indices,
      partidos: mejor.partidos,
      p8: mejor.p8,
      columnas: mejor.columnas,
      coste: mejor.coste,
      costeQuiniela: mejor.costeQuiniela,
      costeElige8: mejor.coste,
      costeTotal: mejor.costeTotal,
      margen: redondear(Math.max(0, limite - mejor.costeTotal)),
      cambiaSeleccion: !actual || actual.indices.join(',') !== mejor.indices.join(','),
      mejoraP8: actual ? mejor.p8 - actual.p8 : null,
      costeSube: actual ? mejor.costeTotal > actual.costeTotal + 1e-9 : null,
      ahorro: actual ? redondear(Math.max(0, actual.costeTotal - mejor.costeTotal)) : 0,
      minimo: minimo ? redondear(minimo.costeTotal) : null
    };
  }

  return {
    CONFIG,
    normalizarSignos,
    signosDe,
    normalizarPleno,
    normalizarGolPleno,
    etiquetaGoles,
    textoPleno,
    probabilidadPleno,
    leerBoletoTexto,
    interpretarQuinielas,
    validarJornadaResultados,
    rangoSincronizacion,
    probabilidades,
    signoProbable,
    signoDeMarcador,
    marcadorProbable,
    entropia,
    sumaProbabilidad,
    construirModelo,
    diagnosticarEquipos,
    evaluarQuiniela,
    diagnosticoGlobal,
    distribucionAciertos,
    alMenos,
    optimizarQuiniela,
    optimizarConPresupuesto,
    costeBoleto,
    elegirOcho,
    analizarJornadaPendiente,
    ajusteFase2,
    ajusteContextoFase2,
    recomendaciones,
    perfilEquipos,
    planMitigacion,
    aconsejarQuiniela,
    planDoblesConPresupuesto,
    mejorarSoloElige8,
    crearPronostico,
    evaluarPronostico,
    pct
  };
});
