/* Servidor local: sirve la app, guarda los datos en SQLite (datos/quiniela.db)
   y hace de puente con las fuentes de datos. La clave de la API vive en .env
   y nunca llega al navegador.

   Uso: node servidor.js  ->  http://localhost:5173                        */
const http = require('http');
const fs = require('fs');
const path = require('path');
const { sincronizar, estadoProveedores, proveedorCalendario } = require('./sincronizacion/proveedores');
const { crearBase, migrarEstadoJson } = require('./sincronizacion/base');

const RAIZ = __dirname;
cargarEnv();
const PUERTO = Number(process.env.PORT) || 5173;
/* En local escucha solo en 127.0.0.1; en Fly se define HOST=0.0.0.0. */
const HOST = process.env.HOST || '127.0.0.1';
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
  if (!origen) return true;
  if (/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origen)) return true;
  // En producción se admite el mismo dominio que atiende la petición (Fly.io o dominio propio).
  try {
    const url = new URL(origen);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
    const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
    return Boolean(host) && url.host === host;
  } catch (error) {
    return false;
  }
}

/** Detrás del proxy de Fly la petición llega como HTTP con X-Forwarded-Proto: https. */
function peticionSegura(req) {
  if (!req) return false;
  if (req.socket && req.socket.encrypted) return true;
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  return proto === 'https';
}

const COOKIE_SESION = 'qlsesion';
const DIAS_SESION = 30;

function leerCookies(req) {
  const salida = {};
  String(req.headers.cookie || '').split(';').forEach(parte => {
    const i = parte.indexOf('=');
    if (i < 0) return;
    const nombre = parte.slice(0, i).trim();
    const valor = parte.slice(i + 1).trim();
    if (!nombre) return;
    try { salida[nombre] = decodeURIComponent(valor); } catch (error) { salida[nombre] = valor; }
  });
  return salida;
}

function cabeceraCookie(token, maxAge, req) {
  const seguro = peticionSegura(req) ? '; Secure' : '';
  return `${COOKIE_SESION}=${encodeURIComponent(token || '')}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${seguro}`;
}

function tokenDePeticion(req) {
  return leerCookies(req)[COOKIE_SESION] || '';
}

function errorHttp(codigo, mensaje) {
  const error = new Error(mensaje);
  error.codigo = codigo;
  return error;
}

/** Crea la sesión, pone la cookie y responde con el usuario. */
function responderConSesion(res, usuario, req) {
  const sesion = base.crearSesion(usuario.id, DIAS_SESION);
  res.setHeader('Set-Cookie', cabeceraCookie(sesion.token, DIAS_SESION * 24 * 60 * 60, req));
  responderJson(res, 200, { ok: true, usuario });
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
/* Datos comunes: jornadas. Datos de cada usuario: sus quinielas. Del
   administrador: Fase 2 (que comparten todos para el optimizador) y
   pronósticos guardados. Todo pasa por sesión con cookie. */

async function manejarApi(req, res, url) {
  const ruta = url.pathname;
  const metodo = req.method;

  /* ---------- sesión y registro (público) ---------- */

  if (ruta === '/api/sesion') {
    if (metodo === 'GET') {
      const usuario = base.usuarioDeSesion(tokenDePeticion(req));
      responderJson(res, 200, { usuario, hayAdmin: base.hayAdmin(), registroAbierto: base.registroAbierto() });
      return;
    }
    if (metodo === 'POST') {
      if (!origenPermitido(req)) {
        responderJson(res, 403, { error: 'Origen no permitido.' });
        return;
      }
      const cuerpo = cuerpoObjeto(await leerCuerpoJson(req));
      const usuario = base.verificarCredenciales(cuerpo.usuario, cuerpo.contrasena);
      if (!usuario) {
        responderJson(res, 401, { error: 'Usuario o contraseña incorrectos.' });
        return;
      }
      responderConSesion(res, usuario, req);
      return;
    }
    responderJson(res, 405, { error: 'Método no permitido' });
    return;
  }

  if (ruta === '/api/registro-inicial') {
    if (metodo !== 'POST') {
      responderJson(res, 405, { error: 'Método no permitido' });
      return;
    }
    if (!origenPermitido(req)) {
      responderJson(res, 403, { error: 'Origen no permitido.' });
      return;
    }
    const cuerpo = cuerpoObjeto(await leerCuerpoJson(req));
    const usuario = base.crearAdminInicial({ usuario: cuerpo.usuario, contrasena: cuerpo.contrasena });
    responderConSesion(res, usuario, req);
    return;
  }

  if (ruta === '/api/registro') {
    if (metodo !== 'POST') {
      responderJson(res, 405, { error: 'Método no permitido' });
      return;
    }
    if (!origenPermitido(req)) {
      responderJson(res, 403, { error: 'Origen no permitido.' });
      return;
    }
    const cuerpo = cuerpoObjeto(await leerCuerpoJson(req));
    if (!base.hayAdmin()) {
      responderJson(res, 409, { error: 'Primero hay que crear la cuenta de administrador.' });
      return;
    }
    if (!base.registroAbierto()) {
      responderJson(res, 403, { error: 'El registro de nuevos usuarios está cerrado. Pide una cuenta al administrador.' });
      return;
    }
    const usuario = base.registrarUsuario({ usuario: cuerpo.usuario, contrasena: cuerpo.contrasena });
    responderConSesion(res, usuario, req);
    return;
  }

  if (ruta === '/api/salir') {
    if (metodo !== 'POST') {
      responderJson(res, 405, { error: 'Método no permitido' });
      return;
    }
    if (!origenPermitido(req)) {
      responderJson(res, 403, { error: 'Origen no permitido.' });
      return;
    }
    base.borrarSesion(tokenDePeticion(req));
    res.setHeader('Set-Cookie', cabeceraCookie('', 0, req));
    responderJson(res, 200, { ok: true });
    return;
  }

  /* ---------- todo lo demás necesita sesión ---------- */

  const usuario = base.usuarioDeSesion(tokenDePeticion(req));
  if (!usuario) {
    responderJson(res, 401, { error: 'No has iniciado sesión.' });
    return;
  }
  const soloAdmin = () => {
    if (usuario.rol !== 'admin') throw errorHttp(403, 'Solo el administrador puede hacer esto.');
  };

  /* ---------- gestión de usuarios (solo administrador) ---------- */

  if (ruta === '/api/admin/usuarios') {
    soloAdmin();
    if (metodo === 'GET') {
      responderJson(res, 200, { usuarios: base.listarUsuarios(), registroAbierto: base.registroAbierto() });
      return;
    }
    if (metodo === 'POST') {
      if (!origenPermitido(req)) {
        responderJson(res, 403, { error: 'Origen no permitido.' });
        return;
      }
      const cuerpo = cuerpoObjeto(await leerCuerpoJson(req));
      const creado = base.crearUsuario({ usuario: cuerpo.usuario, contrasena: cuerpo.contrasena, rol: cuerpo.rol });
      responderJson(res, 200, { ok: true, usuario: creado });
      return;
    }
    responderJson(res, 405, { error: 'Método no permitido' });
    return;
  }

  if (ruta.startsWith('/api/admin/usuarios/')) {
    soloAdmin();
    let id;
    try {
      id = decodeURIComponent(ruta.slice('/api/admin/usuarios/'.length));
    } catch (error) {
      id = '';
    }
    if (!id || id.includes('/')) {
      responderJson(res, 404, { error: 'Ese usuario no existe.' });
      return;
    }
    if (metodo === 'PUT') {
      if (!origenPermitido(req)) {
        responderJson(res, 403, { error: 'Origen no permitido.' });
        return;
      }
      const cuerpo = cuerpoObjeto(await leerCuerpoJson(req));
      if (cuerpo.rol !== undefined && id === usuario.id && cuerpo.rol !== usuario.rol) {
        responderJson(res, 409, { error: 'No puedes cambiar tu propio rol.' });
        return;
      }
      if (cuerpo.contrasena !== undefined) base.cambiarClaveUsuario(id, cuerpo.contrasena);
      if (cuerpo.rol !== undefined) base.cambiarRolUsuario(id, cuerpo.rol);
      responderJson(res, 200, { ok: true });
      return;
    }
    if (metodo === 'DELETE') {
      if (!origenPermitido(req)) {
        responderJson(res, 403, { error: 'Origen no permitido.' });
        return;
      }
      if (id === usuario.id) {
        responderJson(res, 409, { error: 'No puedes borrar tu propia cuenta.' });
        return;
      }
      base.borrarUsuario(id);
      responderJson(res, 200, { ok: true });
      return;
    }
    responderJson(res, 405, { error: 'Método no permitido' });
    return;
  }

  if (ruta === '/api/admin/registro') {
    soloAdmin();
    if (metodo !== 'PUT') {
      responderJson(res, 405, { error: 'Método no permitido' });
      return;
    }
    if (!origenPermitido(req)) {
      responderJson(res, 403, { error: 'Origen no permitido.' });
      return;
    }
    const cuerpo = cuerpoObjeto(await leerCuerpoJson(req));
    if (typeof cuerpo.abierto !== 'boolean') {
      throw errorHttp(400, 'Indica si el registro está abierto o cerrado.');
    }
    const abierto = base.guardarRegistroAbierto(cuerpo.abierto);
    responderJson(res, 200, { ok: true, registroAbierto: abierto });
    return;
  }

  if (ruta === '/api/estado') {
    soloAdmin();
    responderJson(res, 200, estadoProveedores());
    return;
  }

  if (ruta === '/api/sincronizar') {
    soloAdmin();
    const desde = Number(url.searchParams.get('desde')) || 1;
    const hasta = Number(url.searchParams.get('hasta')) || desde;
    const resultado = await sincronizar({ desdeJornada: desde, hastaJornada: hasta });
    responderJson(res, 200, resultado);
    return;
  }

  if (ruta === '/api/calendario') {
    soloAdmin();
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
      soloAdmin();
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
      responderJson(res, 200, base.leerQuinielas(usuario.id));
      return;
    }
    if (metodo === 'PUT') {
      if (!origenPermitido(req)) {
        responderJson(res, 403, { error: 'Origen no permitido.' });
        return;
      }
      const cuerpo = cuerpoObjeto(await leerCuerpoJson(req));
      const guardado = base.guardarQuinielas(cuerpo.quinielas, usuario.id, { actualizado: cuerpo.actualizado });
      responderJson(res, 200, { ok: true, quinielas: guardado.quinielas.length, actualizado: guardado.actualizado });
      return;
    }
    responderJson(res, 405, { error: 'Método no permitido' });
    return;
  }

  if (ruta === '/api/fase2') {
    if (metodo === 'GET') {
      // El administrador la edita; los usuarios normales usan la suya para el optimizador.
      const dueno = usuario.rol === 'admin' ? usuario : base.usuarioAdmin();
      responderJson(res, 200, dueno ? base.leerFase2(dueno.id) : { fase2: null, actualizado: '' });
      return;
    }
    if (metodo === 'PUT') {
      soloAdmin();
      if (!origenPermitido(req)) {
        responderJson(res, 403, { error: 'Origen no permitido.' });
        return;
      }
      const cuerpo = cuerpoObjeto(await leerCuerpoJson(req));
      const guardado = base.guardarFase2(cuerpo.fase2 || null, usuario.id, { actualizado: cuerpo.actualizado });
      responderJson(res, 200, { ok: true, activa: Boolean(guardado.fase2), actualizado: guardado.actualizado });
      return;
    }
    responderJson(res, 405, { error: 'Método no permitido' });
    return;
  }

  if (ruta === '/api/pronosticos') {
    soloAdmin();
    if (metodo === 'GET') {
      responderJson(res, 200, base.leerPronosticos(usuario.id));
      return;
    }
    if (metodo === 'PUT') {
      if (!origenPermitido(req)) {
        responderJson(res, 403, { error: 'Origen no permitido.' });
        return;
      }
      const cuerpo = cuerpoObjeto(await leerCuerpoJson(req));
      const guardado = base.guardarPronosticos(cuerpo.pronosticos, usuario.id, { actualizado: cuerpo.actualizado });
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

servidor.listen(PUERTO, HOST, () => {
  console.log('Quiniela Lab en http://localhost:' + PUERTO);
  if (HOST !== '127.0.0.1') console.log('Escuchando en ' + HOST + ':' + PUERTO);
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
