/* Servidor local: sirve la app y hace de puente con las fuentes de datos.
   La clave de la API vive en .env y nunca llega al navegador.

   Uso: node servidor.js  ->  http://localhost:5173                        */
const http = require('http');
const fs = require('fs');
const path = require('path');
const { sincronizar, estadoProveedores, proveedorCalendario } = require('./sincronizacion/proveedores');
const { crearAlmacen } = require('./sincronizacion/almacen');

const RAIZ = __dirname;
cargarEnv();
const PUERTO = Number(process.env.PORT) || 5173;
const RUTA_DATOS = process.env.QUINIELA_DATOS
  ? path.resolve(process.env.QUINIELA_DATOS)
  : path.join(RAIZ, 'datos', 'estado.json');
const almacen = crearAlmacen(RUTA_DATOS);
const MAX_ESTADO = 2 * 1024 * 1024;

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

const servidor = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', 'http://localhost');

  try {
    if (url.pathname === '/api/datos') {
      if (req.method === 'GET') {
        responderJson(res, 200, almacen.leer());
        return;
      }
      if (req.method !== 'POST') {
        responderJson(res, 405, { error: 'Método no permitido' });
        return;
      }

      const tipo = String(req.headers['content-type'] || '').toLowerCase();
      if (!tipo.includes('application/json')) {
        responderJson(res, 415, { error: 'Envía el estado como JSON.' });
        return;
      }
      const origen = req.headers.origin;
      if (origen && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origen)) {
        responderJson(res, 403, { error: 'Origen no permitido.' });
        return;
      }

      req.setEncoding('utf8');
      let cuerpo = '';
      let excedido = false;
      req.on('data', trozo => {
        if (excedido) return;
        cuerpo += trozo;
        if (cuerpo.length > MAX_ESTADO) {
          excedido = true;
          cuerpo = '';
        }
      });
      req.on('end', () => {
        if (excedido) {
          responderJson(res, 413, { error: 'El estado es demasiado grande.' });
          return;
        }
        try {
          const guardado = almacen.guardar(JSON.parse(cuerpo));
          responderJson(res, 200, {
            ok: true,
            actualizado: guardado.actualizado,
            jornadas: guardado.jornadas.length,
            quinielas: guardado.quinielas.length
          });
        } catch (error) {
          const validacion = error instanceof SyntaxError ||
            error instanceof TypeError || error instanceof RangeError;
          if (!validacion) console.error('No se pudo guardar el estado:', error);
          responderJson(res, validacion ? 400 : 500, {
            error: String((error && error.message) || error)
          });
        }
      });
      return;
    }

    if (url.pathname === '/api/estado') {
      responderJson(res, 200, estadoProveedores());
      return;
    }

    if (url.pathname === '/api/sincronizar') {
      const desde = Number(url.searchParams.get('desde')) || 1;
      const hasta = Number(url.searchParams.get('hasta')) || desde;
      const resultado = await sincronizar({ desdeJornada: desde, hastaJornada: hasta });
      responderJson(res, 200, resultado);
      return;
    }

    if (url.pathname === '/api/calendario') {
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

    if (url.pathname.startsWith('/api/')) {
      responderJson(res, 404, { error: 'Ruta no encontrada' });
      return;
    }

    servirArchivo(url.pathname, res);
  } catch (error) {
    responderJson(res, 500, { error: String((error && error.message) || error) });
  }
});

servidor.listen(PUERTO, '127.0.0.1', () => {
  console.log('Quiniela Lab en http://localhost:' + PUERTO);
  console.log('Jornadas y quinielas guardadas en ' + RUTA_DATOS);
});
