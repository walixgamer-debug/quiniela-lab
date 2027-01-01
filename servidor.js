/* Servidor local: sirve la app, guarda los datos en SQLite (datos/quiniela.db)
   y hace de puente con las fuentes de datos. La clave de la API vive en .env
   y nunca llega al navegador.

   Uso: node servidor.js  ->  http://localhost:5173                        */
const http = require('http');
const fs = require('fs');
const path = require('path');
const { sincronizar, estadoProveedores, proveedorCalendario } = require('./sincronizacion/proveedores');
const { crearBase, migrarEstadoJson, USUARIO_LOCAL } = require('./sincronizacion/base');

const RAIZ = __dirname;
cargarEnv();
const PUERTO = Number(process.env.PORT) || 5173;
const RUTA_BD = process.env.QUINIELA_BD
  ? path.resolve(process.env.QUINIELA_BD)
  : path.join(RAIZ, 'datos', 'quiniela.db');
const RUTA_ESTADO = process.env.QUINIELA_DATOS
  ? path.resolve(process.env.QUINIELA_DATOS)
  : path.join(RAIZ, 'datos', 'estado.json');
const base = crearBase(RUTA_BD);
const MAX_CUERPO = 4 * 1024 * 1024;

/* Migración única desde el guardado antiguo (datos/estado.json).
   Hace copia de respaldo y no borra el original. */
let migracion = null;
try {
  migracion = migrarEstadoJson(base, RUTA_ESTADO);
} catch (error) {
  console.error('No se pudo migrar estado.json a la base:', error);
  migracion = { migrado: false, motivo: 'error', error: String((error && error.message) || error) };
}

const TIPOS = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon'
};

function cargarEnv() {
  try {
    const texto = fs.readFileSync(path.join(RAIZ, '.env'), 'utf8');
    texto.split(/\r?\n/).forEach(linea => {
      const coincidencia = linea.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)\s*$/);
      if (!coincidencia) return;
      const clave = coincidencia[1];
      const valor = coincidencia[2].replace(/^["']|["']$/g, '');
      if (!process.env[clave]) process.env[clave] = valor;
    });
  } catch (error) {
    /* sin .env: la sincronización usa la fuente web pública */
  }
}

function responderJson(res, codigo, datos) {
  res.writeHead(codigo, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(JSON.stringify(datos));
}

function origenPermitido(req) {
  const origen = req.headers.origin;
  return !origen || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origen);
}

/** Lee el cuerpo JSON de una petición PUT. Lanza un error con `codigo` HTTP si falla. */
function leerCuerpoJson(req) {
  return new Promise((resolve, reject) => {
    const tipo = String(req.headers['content-type'] || '').toLowerCase();
    if (!tipo.includes('application/json')) {
      const error = new Error('Envía los datos como JSON.');
      error.codigo = 415;
      reject(error);
      return;
    }
    req.setEncoding('utf8');
    let cuerpo = '';
    let excedido = false;
    req.on('data', trozo => {
      if (excedido) return;
      cuerpo += trozo;
      if (cuerpo.length > MAX_CUERPO) {
        excedido = true;
        cuerpo = '';
      }
    });
    req.on('error', reject);
    req.on('end', () => {
      if (excedido) {
        const error = new Error('Los datos son demasiado grandes.');
        error.codigo = 413;
        reject(error);
        return;
      }
      try {
        resolve(cuerpo ? JSON.parse(cuerpo) : {});
      } catch (fallo) {
        const error = new Error('El cuerpo no es JSON válido.');
        error.codigo = 400;
        reject(error);
      }
    });
  });
}

/** Cuerpo debe ser un objeto (no lista ni null). */
function cuerpoObjeto(cuerpo) {
  if (!cuerpo || typeof cuerpo !== 'object' || Array.isArray(cuerpo)) {
    const error = new Error('El cuerpo debe ser un objeto JSON.');
    error.codigo = 400;
    throw error;
  }
  return cuerpo;
}

function codigoError(error) {
  if (error && Number.isInteger(error.codigo)) return error.codigo;
  if (error instanceof TypeError || error instanceof RangeError) return 400;
  return 500;
}

const PUBLICOS = new Set(['index.html', 'diagramas.html', 'datos/ejemplo.json']);

/** Solo se sirve lo que necesita el navegador; nunca .env, tests ni código de servidor. */
function esRutaPublica(relativa) {
  if (PUBLICOS.has(relativa)) return true;
  return /^(css|js)\/[A-Za-z0-9._-]+\.(css|js)$/.test(relativa);
}

function servirArchivo(ruta, res) {
  let relativa;
  try {
    relativa = decodeURIComponent(ruta === '/' ? 'index.html' : ruta.replace(/^\/+/, ''));
  } catch (error) {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Petición no válida');
    return;
  }

  if (!esRutaPublica(relativa) || relativa.includes('..') || relativa.includes('\\')) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('No encontrado');
    return;
  }
  const archivo = path.join(RAIZ, relativa);

  if (!archivo.startsWith(RAIZ)) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('No encontrado');
    return;
  }

  fs.readFile(archivo, (error, contenido) => {
    if (error) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('No encontrado');
      return;
    }
    res.writeHead(200, {
      'Content-Type': TIPOS[path.extname(archivo).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': 'no-store'
    });
    res.end(contenido);
  });
}

/* ------------------------------ API -------------------------------- */
/* Datos comunes: jornadas. Datos del usuario: quinielas, Fase 2 y
   pronósticos. Mientras no haya inicio de sesión todo va con «local». */

async function manejarApi(req, res, url) {
  const ruta = url.pathname;
  const metodo = req.method;

  if (ruta === '/api/estado') {
    responderJson(res, 200, estadoProveedores());
    return;
  }

  if (ruta === '/api/sincronizar') {
    const desde = Number(url.searchParams.get('desde')) || 1;
    const hasta = Number(url.searchParams.get('hasta')) || desde;
    const resultado = await sincronizar({ desdeJornada: desde, hastaJornada: hasta });
    responderJson(res, 200, resultado);
    return;
  }

  if (ruta === '/api/calendario') {
    const desde = Number(url.searchParams.get('desde')) || 1;
    const hasta = Number(url.searchParams.get('hasta')) || (desde + 7);
    try {
      const jornada = await proveedorCalendario({ desdeJornada: desde, hastaJornada: hasta });
      responderJson(res, 200, { ok: true, jornada });
    } catch (error) {
      responderJson(res, 502, { ok: false, error: String((error && error.message) || error) });
    }
    return;
  }

  if (ruta === '/api/jornadas') {
    if (metodo === 'GET') {
      responderJson(res, 200, base.leerJornadas());
      return;
    }
    if (metodo === 'PUT') {
      if (!origenPermitido(req)) {
        responderJson(res, 403, { error: 'Origen no permitido.' });
        return;
      }
      const cuerpo = cuerpoObjeto(await leerCuerpoJson(req));
      const guardado = base.guardarJornadas(cuerpo.jornadas, { actualizado: cuerpo.actualizado });
      responderJson(res, 200, { ok: true, jornadas: guardado.jornadas.length, actualizado: guardado.actualizado });
      return;
    }
    responderJson(res, 405, { error: 'Método no permitido' });
    return;
  }

  if (ruta === '/api/quinielas') {
    if (metodo === 'GET') {
      responderJson(res, 200, base.leerQuinielas(USUARIO_LOCAL));
      return;
    }
    if (metodo === 'PUT') {
      if (!origenPermitido(req)) {
        responderJson(res, 403, { error: 'Origen no permitido.' });
        return;
      }
      const cuerpo = cuerpoObjeto(await leerCuerpoJson(req));
      const guardado = base.guardarQuinielas(cuerpo.quinielas, USUARIO_LOCAL, { actualizado: cuerpo.actualizado });
      responderJson(res, 200, { ok: true, quinielas: guardado.quinielas.length, actualizado: guardado.actualizado });
      return;
    }
    responderJson(res, 405, { error: 'Método no permitido' });
    return;
  }

  if (ruta === '/api/fase2') {
    if (metodo === 'GET') {
      responderJson(res, 200, base.leerFase2(USUARIO_LOCAL));
      return;
    }
    if (metodo === 'PUT') {
      if (!origenPermitido(req)) {
        responderJson(res, 403, { error: 'Origen no permitido.' });
        return;
      }
      const cuerpo = cuerpoObjeto(await leerCuerpoJson(req));
      const guardado = base.guardarFase2(cuerpo.fase2 || null, USUARIO_LOCAL, { actualizado: cuerpo.actualizado });
      responderJson(res, 200, { ok: true, activa: Boolean(guardado.fase2), actualizado: guardado.actualizado });
      return;
    }
    responderJson(res, 405, { error: 'Método no permitido' });
    return;
  }

  if (ruta === '/api/pronosticos') {
    if (metodo === 'GET') {
      responderJson(res, 200, base.leerPronosticos(USUARIO_LOCAL));
      return;
    }
    if (metodo === 'PUT') {
      if (!origenPermitido(req)) {
        responderJson(res, 403, { error: 'Origen no permitido.' });
        return;
      }
      const cuerpo = cuerpoObjeto(await leerCuerpoJson(req));
      const guardado = base.guardarPronosticos(cuerpo.pronosticos, USUARIO_LOCAL, { actualizado: cuerpo.actualizado });
      responderJson(res, 200, { ok: true, pronosticos: guardado.pronosticos.length, actualizado: guardado.actualizado });
      return;
    }
    responderJson(res, 405, { error: 'Método no permitido' });
    return;
  }

  responderJson(res, 404, { error: 'Ruta no encontrada' });
}

const servidor = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', 'http://localhost');

  try {
    if (url.pathname.startsWith('/api/')) {
      await manejarApi(req, res, url);
      return;
    }
    servirArchivo(url.pathname, res);
  } catch (error) {
    const codigo = codigoError(error);
    if (codigo >= 500) console.error('Error en la API:', error);
    responderJson(res, codigo, { error: String((error && error.message) || error) });
  }
});

servidor.listen(PUERTO, '127.0.0.1', () => {
  console.log('Quiniela Lab en http://localhost:' + PUERTO);
  console.log('Base de datos: ' + RUTA_BD);
  if (migracion && migracion.migrado) {
    console.log(`Migración desde estado.json: ${migracion.jornadas} jornadas y ${migracion.quinielas} quinielas` +
      ` (copia de respaldo en ${migracion.copia})`);
  } else if (migracion && migracion.motivo === 'invalido') {
    console.warn('No se pudo migrar estado.json (no es un estado válido): ' + migracion.error);
  } else if (migracion && migracion.motivo === 'base-con-datos') {
    console.log('estado.json no se migra: la base ya tiene datos. Se conserva como respaldo.');
  }
});
