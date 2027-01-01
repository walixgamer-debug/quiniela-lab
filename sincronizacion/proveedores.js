/* =====================================================================
   Sincronización de resultados (solo servidor, nunca en el navegador).

   Cadena redundante:
     1. Loterías API (si hay LOTERIAS_API_KEY)  → boleto oficial exacto
     2. quiniela15.com                          → web pública, sin clave
     3. Caché local (datos/cache)               → última copia buena

   Si un proveedor falla, se pasa al siguiente sin romper nada.
   ===================================================================== */
'use strict';

const fs = require('fs');
const path = require('path');

const TIMEOUT_MS = 20000;
const PAUSA_MS = 350;
const MAX_JORNADAS = 40;
const URL_QUINIELA15 = 'https://www.quiniela15.com/resultados-quiniela/';
const RUTA_CACHE = path.join(__dirname, '..', 'datos', 'cache', 'ultima-sincronizacion.json');
const AGENTE = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

/* ------------------------------ configuración ----------------------- */
function configActual(extra) {
  return {
    claveLoterias: process.env.LOTERIAS_API_KEY || '',
    baseLoterias: (process.env.LOTERIAS_API_BASE || 'https://api.loteriasapi.com/api/v1').replace(/\/+$/, ''),
    urlQuiniela15: process.env.QUINIELA15_BASE || URL_QUINIELA15,
    rutaCache: RUTA_CACHE,
    pausa: PAUSA_MS,
    ...(extra || {})
  };
}

/* ------------------------------ utilidades -------------------------- */
function esperar(ms) {
  return new Promise(resolver => setTimeout(resolver, ms));
}

async function pedir(url, opciones) {
  const control = new AbortController();
  const temporizador = setTimeout(() => control.abort(), TIMEOUT_MS);
  try {
    const respuesta = await fetch(url, {
      ...(opciones || {}),
      signal: control.signal,
      redirect: 'follow'
    });
    const texto = await respuesta.text();
    if (!respuesta.ok) {
      const error = new Error('HTTP ' + respuesta.status);
      error.status = respuesta.status;
      throw error;
    }
    return texto;
  } finally {
    clearTimeout(temporizador);
  }
}

const ENTIDADES = {
  '&aacute;': 'á', '&eacute;': 'é', '&iacute;': 'í', '&oacute;': 'ó', '&uacute;': 'ú',
  '&Aacute;': 'Á', '&Eacute;': 'É', '&Iacute;': 'Í', '&Oacute;': 'Ó', '&Uacute;': 'Ú',
  '&ntilde;': 'ñ', '&Ntilde;': 'Ñ', '&uuml;': 'ü', '&nbsp;': ' ', '&amp;': '&',
  '&quot;': '"', '&#39;': "'", '&apos;': "'", '&lt;': '<', '&gt;': '>'
};

function limpiarTexto(valor) {
  let texto = String(valor || '');
  Object.keys(ENTIDADES).forEach(entidad => {
    texto = texto.split(entidad).join(ENTIDADES[entidad]);
  });
  return texto.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

function signoDesdeGoles(local, visitante) {
  if (local === null || visitante === null) return '';
  if (local > visitante) return '1';
  if (local === visitante) return 'X';
  return '2';
}

/** Texto de una celda: quita la etiqueta de apertura que queda al partir por "<td" y el HTML. */
function contenidoCelda(celda) {
  return limpiarTexto(String(celda || '').replace(/^[^>]*>/, ''));
}

function normalizarFecha(valor) {
  const texto = String(valor || '').trim();
  if (!texto) return '';
  let m = texto.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = texto.match(/(\d{1,2})[/-](\d{1,2})[/-](\d{4})/);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return '';
}

/* ------------------------------------------------------------------ */
/* Proveedor 2 · quiniela15.com                                        */
/* ------------------------------------------------------------------ */

/**
 * Interpreta una página /resultados-quiniela/{numero}.
 * Cada partido es una <tr> con: posición, dos equipos en span.text-slate-800,
 * marcador "3 - 0" y signo. La fila oculta "matchinfo" (detalle de eventos)
 * y las cabeceras se descartan.
 */
function interpretarQuiniela15(html, numero) {
  if (!html || typeof html !== 'string') return null;

  const partidos = [];
  const fragmentos = html.split(/<tr\b/i).slice(1);

  for (const fragmento of fragmentos) {
    const inicio = fragmento.slice(0, 500);
    if (/matchinfo/i.test(inicio)) continue;
    if (/<th[\s>]/i.test(inicio)) continue;

    const celdas = fragmento.split(/<td\b/i).slice(1);
    if (celdas.length < 4) continue;

    const equipos = [];
    const regexEquipo = /text-slate-800[^>]*>\s*([^<]+?)\s*</gi;
    let coincidencia;
    while (equipos.length < 2 && (coincidencia = regexEquipo.exec(celdas[1])) !== null) {
      const nombre = limpiarTexto(coincidencia[1]);
      if (nombre) equipos.push(nombre);
    }
    if (equipos.length < 2) continue;

    const marcador = contenidoCelda(celdas[2]).match(/(\d{1,2})\s*[-–]\s*(\d{1,2})/);
    const golesLocal = marcador ? Number(marcador[1]) : null;
    const golesVisitante = marcador ? Number(marcador[2]) : null;

    // Sin marcador no hay resultado: el partido se guarda como pendiente.
    // (En las jornadas a medias esa casilla muestra pronósticos, no resultados.)
    let signo = '';
    if (marcador) {
      // El signo oficial manda (puede venir como "X* * sorteado" en partidos
      // aplazados). Si la celda no trae un signo limpio -a veces muestra el
      // marcador, "1-1"- se deduce del resultado.
      const tokensSigno = contenidoCelda(celdas[3]).split(/[\s*]+/);
      signo = tokensSigno.find(token => /^[1X2]$/.test(token)) || '';
      if (!signo) signo = signoDesdeGoles(golesLocal, golesVisitante);
    }

    const posicion = Number(contenidoCelda(celdas[0]));
    partidos.push({
      posicion: Number.isFinite(posicion) && posicion > 0 ? posicion : partidos.length + 1,
      local: equipos[0],
      visitante: equipos[1],
      signo,
      golesLocal: golesLocal === null ? '' : golesLocal,
      golesVisitante: golesVisitante === null ? '' : golesVisitante
    });
  }

  // Hacen falta al menos 10 resultados reales: una jornada recién empezada se
  // rechaza en vez de importar pronósticos como si fueran resultados.
  if (partidos.filter(p => p.signo).length < 10) return null;
  partidos.sort((a, b) => a.posicion - b.posicion);

  return {
    id: 'q15-' + numero,
    numero: Number(numero),
    fecha: '',
    partidos: partidos.slice(0, 15).map(p => ({
      local: p.local,
      visitante: p.visitante,
      signo: p.signo,
      golesLocal: p.golesLocal,
      golesVisitante: p.golesVisitante
    }))
  };
}

/* ------------------------------------------------------------------ */
/* Calendario: la próxima jornada, todavía sin resultados               */
/* ------------------------------------------------------------------ */

function signoDeCelda(celda) {
  const texto = contenidoCelda(celda).toUpperCase();
  return /^[1X2]$/.test(texto) ? texto : '';
}

/** Pronóstico propio del calendario (columna de signo): informativo, no es un resultado. */
function pronosticoCalendario(celdas) {
  const directo = signoDeCelda(celdas[7]);
  if (directo) return directo;
  for (let i = 3; i < celdas.length; i++) {
    if (/font-bold[^"]*text-slate-800|text-slate-800[^"]*font-bold/i.test(celdas[i])) {
      const signo = signoDeCelda(celdas[i]);
      if (signo) return signo;
    }
  }
  return '';
}

function primerEquipo(celda) {
  const coincidencia = String(celda || '').match(/text-slate-800[^>]*>\s*([^<]+?)\s*</i);
  return coincidencia ? limpiarTexto(coincidencia[1]) : '';
}

/**
 * Interpreta una página de jornada aún no jugada: cada partido trae el local
 * y el visitante en celdas separadas y una celda de pronóstico, sin marcador.
 * Es justo lo que necesita el optimizador: equipos sí, resultados no.
 */
function interpretarCalendario(html, numero) {
  if (!html || typeof html !== 'string') return null;

  const partidos = [];
  const fragmentos = html.split(/<tr\b/i).slice(1);

  for (const fragmento of fragmentos) {
    const inicio = fragmento.slice(0, 600);
    if (/matchinfo/i.test(inicio)) continue;
    if (/<th[\s>]/i.test(inicio)) continue;

    const celdas = fragmento.split(/<td\b/i).slice(1);
    if (celdas.length < 3) continue;

    const local = primerEquipo(celdas[1]);
    const visitante = primerEquipo(celdas[2]);
    if (!local || !visitante) continue;

    const posicion = Number(contenidoCelda(celdas[0]));
    partidos.push({
      posicion: Number.isFinite(posicion) && posicion > 0 ? posicion : partidos.length + 1,
      local,
      visitante,
      pronostico: pronosticoCalendario(celdas)
    });
  }

  if (partidos.length < 10) return null;
  partidos.sort((a, b) => a.posicion - b.posicion);

  return {
    id: 'cal-' + numero,
    numero: Number(numero),
    fecha: '',
    partidos: partidos.slice(0, 15).map(p => ({
      local: p.local,
      visitante: p.visitante,
      signo: '',
      golesLocal: '',
      golesVisitante: '',
      pronostico: p.pronostico || ''
    }))
  };
}

/** Primera jornada de la horquilla que ya está publicada pero sin resultados. */
async function proveedorCalendario({ desdeJornada, hastaJornada, config }) {
  const ajustes = configActual(config);
  const desde = Math.max(1, Math.round(Number(desdeJornada) || 1));
  const hastaPedido = Math.max(desde, Math.round(Number(hastaJornada) || desde));
  const hasta = Math.min(hastaPedido, desde + MAX_JORNADAS - 1);

  for (let numero = desde; numero <= hasta; numero++) {
    let html;
    try {
      html = await pedir(ajustes.urlQuiniela15 + numero, {
        headers: { 'user-agent': AGENTE, accept: 'text/html,application/xhtml+xml' }
      });
    } catch (error) {
      if (error.status === 404 || error.status === 410) break;
      continue;
    }
    const jornada = interpretarCalendario(html, numero);
    if (jornada) return jornada;
    if (numero < hasta) await esperar(ajustes.pausa || 0);
  }

  throw new Error('no hay ninguna jornada futura publicada después de la ' + (desde - 1));
}

async function proveedorQuiniela15({ desdeJornada, hastaJornada, config }) {
  const desde = Math.max(1, Math.round(Number(desdeJornada) || 1));
  const hastaPedido = Math.max(desde, Math.round(Number(hastaJornada) || desde));
  const hasta = Math.min(hastaPedido, desde + MAX_JORNADAS - 1);

  const jornadas = [];
  let incompletas = 0;
  let ultimoError = null;

  for (let numero = desde; numero <= hasta; numero++) {
    try {
      const html = await pedir(config.urlQuiniela15 + numero, {
        headers: { 'user-agent': AGENTE, accept: 'text/html,application/xhtml+xml' }
      });
      const jornada = interpretarQuiniela15(html, numero);
      if (jornada) jornadas.push(jornada);
      else incompletas += 1;
    } catch (error) {
      // 404 = esa jornada aún no existe: dejamos de pedir
      if (error.status === 404 || error.status === 410) break;
      ultimoError = error;
      incompletas += 1;
      if (!jornadas.length && numero === desde) throw error;
    }
    if (numero < hasta) await esperar(config.pausa || 0);
  }

  if (!jornadas.length) {
    throw ultimoError || new Error('quiniela15 no devolvió ninguna jornada reconocible');
  }
  return { jornadas, parcial: incompletas > 0 };
}

/* ------------------------------------------------------------------ */
/* Proveedor 1 · Loterías API (JSON con clave)                         */
/* ------------------------------------------------------------------ */

function aGoles(marcador) {
  if (!marcador) return [null, null];
  const m = String(marcador).match(/(\d{1,2})\s*[-–:]\s*(\d{1,2})/);
  return m ? [Number(m[1]), Number(m[2])] : [null, null];
}

/** Busca en la respuesta cualquier objeto que parezca un sorteo con partidos. */
function extraerSorteos(payload, profundidad) {
  const nivel = profundidad || 0;
  const encontrados = [];
  if (!payload || nivel > 5 || typeof payload !== 'object') return encontrados;
  if (Array.isArray(payload)) {
    payload.forEach(item => encontrados.push(...extraerSorteos(item, nivel + 1)));
    return encontrados;
  }
  const tienePartidos =
    (payload.resultData && Array.isArray(payload.resultData.partidos)) ||
    (Array.isArray(payload.partidos) && payload.partidos.length > 0);
  if (tienePartidos) {
    encontrados.push(payload);
    return encontrados;
  }
  Object.values(payload).forEach(valor => encontrados.push(...extraerSorteos(valor, nivel + 1)));
  return encontrados;
}

function normalizarSorteo(sorteo) {
  const crudos = (sorteo.resultData && sorteo.resultData.partidos) || sorteo.partidos || [];
  const partidos = [];

  crudos.forEach((p, i) => {
    const [golesLocal, golesVisitante] = aGoles(p.marcador || p.score);
    let signo = String(p.signo || '').toUpperCase();
    if (!['1', 'X', '2'].includes(signo)) signo = signoDesdeGoles(golesLocal, golesVisitante);
    const local = limpiarTexto(p.local || p.localTeam || p.home);
    const visitante = limpiarTexto(p.visitante || p.awayTeam || p.away);
    if (!local || !visitante || !signo) return;
    partidos.push({
      posicion: Number(p.posicion) || i + 1,
      local,
      visitante,
      signo,
      golesLocal: golesLocal === null ? '' : golesLocal,
      golesVisitante: golesVisitante === null ? '' : golesVisitante
    });
  });

  if (partidos.length < 10) return null;
  partidos.sort((a, b) => a.posicion - b.posicion);

  const numero = sorteo.numero !== undefined ? sorteo.numero
    : sorteo.jornada !== undefined ? sorteo.jornada
      : sorteo.drawNumber !== undefined ? sorteo.drawNumber : '';
  const fecha = normalizarFecha(sorteo.drawDate || sorteo.fecha || (crudos[0] && crudos[0].fecha));

  return {
    id: 'api-' + (sorteo.drawId || fecha || numero || Math.random().toString(36).slice(2)),
    numero,
    fecha,
    partidos: partidos.slice(0, 15).map(p => ({
      local: p.local,
      visitante: p.visitante,
      signo: p.signo,
      golesLocal: p.golesLocal,
      golesVisitante: p.golesVisitante
    }))
  };
}

async function proveedorLoteriasApi({ desde, hasta, config }) {
  if (!config.claveLoterias) throw new Error('falta LOTERIAS_API_KEY');

  const url = new URL(config.baseLoterias + '/results/quiniela/range');
  const hoy = new Date().toISOString().slice(0, 10);
  const desdeFecha = normalizarFecha(desde) || '2004-01-01';
  url.searchParams.set('from', desdeFecha);
  url.searchParams.set('to', normalizarFecha(hasta) || hoy);

  const texto = await pedir(url.toString(), {
    headers: { 'x-api-key': config.claveLoterias, accept: 'application/json' }
  });

  const sorteos = extraerSorteos(JSON.parse(texto));
  const jornadas = sorteos.map(normalizarSorteo).filter(Boolean);
  if (!jornadas.length) throw new Error('la API no devolvió jornadas reconocibles');
  return { jornadas, parcial: false };
}

/* ------------------------------------------------------------------ */
/* Caché local                                                         */
/* ------------------------------------------------------------------ */

function leerCache(ruta) {
  try {
    const texto = fs.readFileSync(ruta || RUTA_CACHE, 'utf8');
    const datos = JSON.parse(texto);
    if (datos && Array.isArray(datos.jornadas)) return datos;
  } catch (error) {
    /* sin caché: no es un error */
  }
  return null;
}

function escribirCache(ruta, contenido) {
  try {
    const destino = ruta || RUTA_CACHE;
    fs.mkdirSync(path.dirname(destino), { recursive: true });
    fs.writeFileSync(destino, JSON.stringify(contenido, null, 2), 'utf8');
    return true;
  } catch (error) {
    console.warn('No se pudo guardar la caché de sincronización:', error.message);
    return false;
  }
}

/* ------------------------------------------------------------------ */
/* Cadena de sincronización                                            */
/* ------------------------------------------------------------------ */

async function sincronizar(opciones) {
  const elegidas = opciones || {};
  const config = configActual(elegidas.config);
  const desdeJornada = Number(elegidas.desdeJornada) || 1;
  const hastaJornada = Number(elegidas.hastaJornada) || desdeJornada;

  const informe = [];
  let jornadas = [];
  let origen = null;

  const cadena = [];
  if (config.claveLoterias) cadena.push('loterias-api');
  cadena.push('quiniela15');

  for (const proveedor of cadena) {
    if (jornadas.length) break;
    try {
      const resultado = proveedor === 'loterias-api'
        ? await proveedorLoteriasApi({ desde: elegidas.desdeFecha, hasta: elegidas.hastaFecha, config })
        : await proveedorQuiniela15({ desdeJornada, hastaJornada, config });
      jornadas = resultado.jornadas;
      origen = proveedor;
      informe.push({ proveedor, ok: true, jornadas: jornadas.length, parcial: Boolean(resultado.parcial) });
    } catch (error) {
      informe.push({ proveedor, ok: false, jornadas: 0, motivo: String((error && error.message) || error) });
    }
  }

  let desdeCache = false;
  if (!jornadas.length) {
    const cache = leerCache(config.rutaCache);
    if (cache) {
      jornadas = cache.jornadas;
      origen = 'cache';
      desdeCache = true;
      informe.push({
        proveedor: 'cache',
        ok: true,
        jornadas: jornadas.length,
        motivo: 'copia guardada el ' + (cache.guardado || '?')
      });
    }
  } else {
    escribirCache(config.rutaCache, {
      guardado: new Date().toISOString(),
      origen,
      jornadas
    });
  }

  return {
    ok: jornadas.length > 0,
    origen,
    desdeCache,
    jornadas,
    informe
  };
}

/** Estado para la interfaz. Nunca devuelve la clave. */
function estadoProveedores() {
  const config = configActual();
  const cache = leerCache(config.rutaCache);
  return {
    api: { configurado: Boolean(config.claveLoterias) },
    quiniela15: { url: config.urlQuiniela15 },
    cache: cache
      ? {
          jornadas: cache.jornadas.length,
          guardado: cache.guardado,
          origen: cache.origen || null,
          numeros: cache.jornadas
            .map(j => Math.round(Number(j && j.numero)))
            .filter(n => Number.isFinite(n) && n > 0)
        }
      : null
  };
}

module.exports = {
  interpretarQuiniela15,
  interpretarCalendario,
  proveedorCalendario,
  normalizarSorteo,
  extraerSorteos,
  proveedorQuiniela15,
  proveedorLoteriasApi,
  sincronizar,
  estadoProveedores,
  leerCache,
  escribirCache
};
