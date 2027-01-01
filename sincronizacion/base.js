/* Base de datos local en SQLite (node:sqlite, sin dependencias).

   datos/quiniela.db es la fuente de verdad del servidor local. El esquema ya
   separa los datos comunes (jornadas) de los datos de cada usuario
   (quinielas, Fase 2 y pronósticos guardados). Mientras no haya inicio de
   sesión, todo se guarda con el usuario fijo «local».

   El archivo no es público: el servidor solo lo lee y lo escribe, nunca lo
   sirve por HTTP. */
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const { normalizarEstado } = require('./almacen');
const {
  normalizarUsuario,
  validarUsuario,
  validarClave,
  crearHash,
  verificarClave,
  crearToken,
  hashToken
} = require('./auth');

const USUARIO_LOCAL = 'local';
const MAX_JORNADAS = 5000;
const MAX_QUINIELAS = 50000;
const MAX_PRONOSTICOS = 5000;

const ESQUEMA = `
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS meta (
    clave TEXT PRIMARY KEY,
    valor TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS usuarios (
    id TEXT PRIMARY KEY,
    nombre TEXT NOT NULL UNIQUE,
    creado TEXT NOT NULL,
    rol TEXT NOT NULL DEFAULT 'usuario',
    clave_hash TEXT,
    clave_salt TEXT
  );

  CREATE TABLE IF NOT EXISTS sesiones (
    token_hash TEXT PRIMARY KEY,
    usuario_id TEXT NOT NULL REFERENCES usuarios(id),
    creado TEXT NOT NULL,
    expira TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS jornadas (
    id TEXT PRIMARY KEY,
    numero INTEGER,
    orden INTEGER NOT NULL,
    datos TEXT NOT NULL,
    actualizado TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS quinielas (
    id TEXT PRIMARY KEY,
    usuario_id TEXT NOT NULL REFERENCES usuarios(id),
    jornada_id TEXT NOT NULL,
    orden INTEGER NOT NULL,
    datos TEXT NOT NULL,
    creada TEXT NOT NULL,
    actualizada TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS quinielas_usuario ON quinielas (usuario_id, orden);

  CREATE TABLE IF NOT EXISTS fase2 (
    usuario_id TEXT NOT NULL REFERENCES usuarios(id),
    jornada_id TEXT NOT NULL,
    datos TEXT NOT NULL,
    actualizado TEXT NOT NULL,
    PRIMARY KEY (usuario_id, jornada_id)
  );

  CREATE TABLE IF NOT EXISTS pronosticos (
    usuario_id TEXT NOT NULL REFERENCES usuarios(id),
    clave TEXT NOT NULL,
    jornada_numero INTEGER,
    jornada_id TEXT,
    orden INTEGER NOT NULL,
    datos TEXT NOT NULL,
    creado TEXT NOT NULL,
    PRIMARY KEY (usuario_id, clave)
  );
`;

function fechaValida(valor) {
  return typeof valor === 'string' && Number.isFinite(Date.parse(valor));
}

function sello(valor) {
  return fechaValida(valor) ? valor : new Date().toISOString();
}

function errorDatos(mensaje, codigo) {
  const error = new Error(mensaje);
  error.codigo = codigo || 400;
  return error;
}

/** Añade las columnas de usuario/contraseña a bases creadas antes del login. */
function migrarColumnasUsuarios(db) {
  const columnas = db.prepare('PRAGMA table_info(usuarios)').all().map(c => c.name);
  if (!columnas.includes('rol')) db.exec("ALTER TABLE usuarios ADD COLUMN rol TEXT NOT NULL DEFAULT 'usuario'");
  if (!columnas.includes('clave_hash')) db.exec('ALTER TABLE usuarios ADD COLUMN clave_hash TEXT');
  if (!columnas.includes('clave_salt')) db.exec('ALTER TABLE usuarios ADD COLUMN clave_salt TEXT');
}

function usuarioPublico(fila) {
  return fila ? { id: fila.id, nombre: fila.nombre, rol: fila.rol || 'usuario', creado: fila.creado } : null;
}

function aEnteroONulo(valor) {
  if (valor === '' || valor === null || valor === undefined) return null;
  const numero = Number(valor);
  return Number.isFinite(numero) ? numero : null;
}

function clavePronostico(pronostico) {
  if (pronostico && pronostico.jornadaNumero !== null && pronostico.jornadaNumero !== undefined) {
    return 'n:' + pronostico.jornadaNumero;
  }
  return 'id:' + String((pronostico && pronostico.jornadaId) || '');
}

function crearBase(ruta) {
  if (ruta !== ':memory:') fs.mkdirSync(path.dirname(ruta), { recursive: true });
  const db = new DatabaseSync(ruta);
  db.exec(ESQUEMA);
  migrarColumnasUsuarios(db);

  const base = {
    ruta,
    db,
    usuarioLocal: USUARIO_LOCAL,

    cerrar() {
      db.close();
    },

    leerMeta(clave) {
      const fila = db.prepare('SELECT valor FROM meta WHERE clave = ?').get(String(clave));
      return fila ? fila.valor : null;
    },

    escribirMeta(clave, valor) {
      db.prepare('INSERT INTO meta (clave, valor) VALUES (?, ?) ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor')
        .run(String(clave), String(valor));
    },

    /** Crea un usuario si no existe. En la fase local solo se usa «local». */
    asegurarUsuario(id, nombre) {
      const usuario = String(id || '').trim();
      if (!usuario) throw new TypeError('El usuario necesita un id.');
      const existente = db.prepare('SELECT id FROM usuarios WHERE id = ?').get(usuario);
      if (!existente) {
        db.prepare('INSERT INTO usuarios (id, nombre, creado) VALUES (?, ?, ?)')
          .run(usuario, String(nombre || usuario), new Date().toISOString());
      }
      return usuario;
    },

    usuarios() {
      return db.prepare('SELECT id, nombre, rol, creado FROM usuarios ORDER BY creado, id').all()
        .map(usuarioPublico);
    },

    /* ------------------------------ cuentas y sesiones -------------- */

    hayAdmin() {
      return Boolean(db.prepare("SELECT 1 AS hay FROM usuarios WHERE rol = 'admin' LIMIT 1").get());
    },

    usuarioAdmin() {
      return usuarioPublico(db.prepare(
        "SELECT id, nombre, rol, creado FROM usuarios WHERE rol = 'admin' ORDER BY creado, id LIMIT 1"
      ).get());
    },

    usuarioPorNombre(nombre) {
      return usuarioPublico(db.prepare('SELECT id, nombre, rol, creado FROM usuarios WHERE nombre = ?')
        .get(normalizarUsuario(nombre)));
    },

    /** Registro abierto: crea siempre un usuario normal. */
    registrarUsuario(datos) {
      const compruebaUsuario = validarUsuario(datos && datos.usuario);
      if (!compruebaUsuario.ok) throw errorDatos(compruebaUsuario.error, 400);
      const compruebaClave = validarClave(datos && datos.contrasena);
      if (!compruebaClave.ok) throw errorDatos(compruebaClave.error, 400);
      if (base.usuarioPorNombre(compruebaUsuario.valor)) {
        throw errorDatos('Ese nombre de usuario ya está en uso.', 409);
      }
      const { hash, salt } = crearHash(datos.contrasena);
      db.prepare("INSERT INTO usuarios (id, nombre, rol, creado, clave_hash, clave_salt) VALUES (?, ?, 'usuario', ?, ?, ?)")
        .run(compruebaUsuario.valor, compruebaUsuario.valor, new Date().toISOString(), hash, salt);
      return base.usuarioPorNombre(compruebaUsuario.valor);
    },

    /** Registro de nuevos usuarios: abierto por defecto; el administrador lo puede cerrar. */
    registroAbierto() {
      return base.leerMeta('registro_abierto') !== '0';
    },

    guardarRegistroAbierto(abierto) {
      base.escribirMeta('registro_abierto', abierto ? '1' : '0');
      return base.registroAbierto();
    },

    contarAdmins() {
      return Number(db.prepare("SELECT COUNT(*) AS n FROM usuarios WHERE rol = 'admin'").get().n) || 0;
    },

    /** Lista las cuentas con su rol y cuántas quinielas tiene cada una. */
    listarUsuarios() {
      return db.prepare(
        `SELECT u.id, u.nombre, u.rol, u.creado,
                (SELECT COUNT(*) FROM quinielas q WHERE q.usuario_id = u.id) AS quinielas
         FROM usuarios u ORDER BY u.creado, u.id`
      ).all().map(fila => ({ ...usuarioPublico(fila), quinielas: Number(fila.quinielas) || 0 }));
    },

    /** Alta creada por el administrador; permite elegir rol («usuario» o «admin»). */
    crearUsuario(datos) {
      const rol = datos && datos.rol === undefined ? 'usuario' : String(datos && datos.rol);
      if (rol !== 'usuario' && rol !== 'admin') throw errorDatos('Rol no válido.', 400);
      const compruebaUsuario = validarUsuario(datos && datos.usuario);
      if (!compruebaUsuario.ok) throw errorDatos(compruebaUsuario.error, 400);
      const compruebaClave = validarClave(datos && datos.contrasena);
      if (!compruebaClave.ok) throw errorDatos(compruebaClave.error, 400);
      if (base.usuarioPorNombre(compruebaUsuario.valor)) {
        throw errorDatos('Ese nombre de usuario ya está en uso.', 409);
      }
      const { hash, salt } = crearHash(datos.contrasena);
      db.prepare('INSERT INTO usuarios (id, nombre, rol, creado, clave_hash, clave_salt) VALUES (?, ?, ?, ?, ?, ?)')
        .run(compruebaUsuario.valor, compruebaUsuario.valor, rol, new Date().toISOString(), hash, salt);
      return base.usuarioPorNombre(compruebaUsuario.valor);
    },

    cambiarClaveUsuario(usuarioId, contrasena) {
      const compruebaClave = validarClave(contrasena);
      if (!compruebaClave.ok) throw errorDatos(compruebaClave.error, 400);
      const fila = db.prepare('SELECT id FROM usuarios WHERE id = ?').get(String(usuarioId));
      if (!fila) throw errorDatos('Ese usuario no existe.', 404);
      const { hash, salt } = crearHash(contrasena);
      db.prepare('UPDATE usuarios SET clave_hash = ?, clave_salt = ? WHERE id = ?').run(hash, salt, fila.id);
      return usuarioPublico(db.prepare('SELECT id, nombre, rol, creado FROM usuarios WHERE id = ?').get(fila.id));
    },

    cambiarRolUsuario(usuarioId, rol) {
      const nuevo = String(rol);
      if (nuevo !== 'usuario' && nuevo !== 'admin') throw errorDatos('Rol no válido.', 400);
      const fila = db.prepare('SELECT id, nombre, rol, creado FROM usuarios WHERE id = ?').get(String(usuarioId));
      if (!fila) throw errorDatos('Ese usuario no existe.', 404);
      if (fila.rol === 'admin' && nuevo === 'usuario' && base.contarAdmins() <= 1) {
        throw errorDatos('No se puede quitar el rol al último administrador.', 409);
      }
      db.prepare('UPDATE usuarios SET rol = ? WHERE id = ?').run(nuevo, fila.id);
      return usuarioPublico({ ...fila, rol: nuevo });
    },

    /** Borra una cuenta y todo lo suyo (quinielas, Fase 2, pronósticos y sesiones). */
    borrarUsuario(usuarioId) {
      const id = String(usuarioId);
      const fila = db.prepare('SELECT id, rol FROM usuarios WHERE id = ?').get(id);
      if (!fila) throw errorDatos('Ese usuario no existe.', 404);
      if (fila.rol === 'admin' && base.contarAdmins() <= 1) {
        throw errorDatos('No se puede borrar el último administrador.', 409);
      }
      db.exec('BEGIN');
      try {
        db.prepare('DELETE FROM sesiones WHERE usuario_id = ?').run(id);
        db.prepare('DELETE FROM quinielas WHERE usuario_id = ?').run(id);
        db.prepare('DELETE FROM fase2 WHERE usuario_id = ?').run(id);
        db.prepare('DELETE FROM pronosticos WHERE usuario_id = ?').run(id);
        db.prepare('DELETE FROM meta WHERE clave = ?').run('quinielas.actualizado:' + id);
        db.prepare('DELETE FROM meta WHERE clave = ?').run('fase2.actualizado:' + id);
        db.prepare('DELETE FROM meta WHERE clave = ?').run('pronosticos.actualizado:' + id);
        db.prepare('DELETE FROM usuarios WHERE id = ?').run(id);
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
      return { id };
    },

    /**
     * Primer arranque: crea el administrador. Hereda los datos del antiguo
     * usuario «local» (quinielas, Fase 2 y pronósticos).
     */
    crearAdminInicial(datos) {
      if (base.hayAdmin()) throw errorDatos('Ya existe un administrador. Inicia sesión con tu cuenta.', 409);
      const compruebaUsuario = validarUsuario(datos && datos.usuario);
      if (!compruebaUsuario.ok) throw errorDatos(compruebaUsuario.error, 400);
      const compruebaClave = validarClave(datos && datos.contrasena);
      if (!compruebaClave.ok) throw errorDatos(compruebaClave.error, 400);
      const id = compruebaUsuario.valor;
      const { hash, salt } = crearHash(datos.contrasena);
      const ahora = new Date().toISOString();

      db.exec('BEGIN');
      try {
        const existente = db.prepare('SELECT id FROM usuarios WHERE id = ? OR nombre = ?').get(id, id);
        if (existente && existente.id !== USUARIO_LOCAL) {
          throw errorDatos('Ese nombre de usuario ya está en uso.', 409);
        }
        if (existente) {
          db.prepare("UPDATE usuarios SET rol = 'admin', clave_hash = ?, clave_salt = ?, nombre = ? WHERE id = ?")
            .run(hash, salt, id, existente.id);
        } else {
          db.prepare("INSERT INTO usuarios (id, nombre, rol, creado, clave_hash, clave_salt) VALUES (?, ?, 'admin', ?, ?, ?)")
            .run(id, id, ahora, hash, salt);
        }
        if (id !== USUARIO_LOCAL) {
          db.prepare('UPDATE quinielas SET usuario_id = ? WHERE usuario_id = ?').run(id, USUARIO_LOCAL);
          db.prepare('UPDATE OR REPLACE fase2 SET usuario_id = ? WHERE usuario_id = ?').run(id, USUARIO_LOCAL);
          db.prepare('UPDATE OR REPLACE pronosticos SET usuario_id = ? WHERE usuario_id = ?').run(id, USUARIO_LOCAL);
          db.prepare('DELETE FROM usuarios WHERE id = ?').run(USUARIO_LOCAL);
        }
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
      return base.usuarioPorNombre(id);
    },

    verificarCredenciales(nombre, clave) {
      const fila = db.prepare(
        'SELECT id, nombre, rol, creado, clave_hash, clave_salt FROM usuarios WHERE nombre = ?'
      ).get(normalizarUsuario(nombre));
      if (!fila || !fila.clave_hash || !fila.clave_salt) return null;
      if (!verificarClave(clave, fila.clave_salt, fila.clave_hash)) return null;
      return usuarioPublico(fila);
    },

    crearSesion(usuarioId, duracionDias) {
      const token = crearToken();
      const ahora = new Date();
      const dias = Number.isFinite(duracionDias) && duracionDias > 0 ? duracionDias : 30;
      const expira = new Date(ahora.getTime() + dias * 24 * 60 * 60 * 1000);
      db.prepare('DELETE FROM sesiones WHERE expira <= ?').run(ahora.toISOString());
      db.prepare('INSERT INTO sesiones (token_hash, usuario_id, creado, expira) VALUES (?, ?, ?, ?)')
        .run(hashToken(token), String(usuarioId), ahora.toISOString(), expira.toISOString());
      return { token, expira: expira.toISOString() };
    },

    usuarioDeSesion(token) {
      if (!token) return null;
      const fila = db.prepare(
        `SELECT u.id, u.nombre, u.rol, u.creado, s.expira
         FROM sesiones s JOIN usuarios u ON u.id = s.usuario_id
         WHERE s.token_hash = ?`
      ).get(hashToken(token));
      if (!fila) return null;
      if (Date.parse(fila.expira) <= Date.now()) {
        base.borrarSesion(token);
        return null;
      }
      return usuarioPublico(fila);
    },

    borrarSesion(token) {
      if (!token) return;
      db.prepare('DELETE FROM sesiones WHERE token_hash = ?').run(hashToken(token));
    },

    /* ------------------------------ jornadas (comunes) --------------- */

    leerJornadas() {
      const filas = db.prepare('SELECT datos FROM jornadas ORDER BY orden, id').all();
      return {
        jornadas: filas.map(fila => JSON.parse(fila.datos)),
        actualizado: base.leerMeta('jornadas.actualizado') || ''
      };
    },

    guardarJornadas(jornadas, opciones) {
      if (!Array.isArray(jornadas)) throw new TypeError('«jornadas» debe ser una lista.');
      if (jornadas.length > MAX_JORNADAS) throw new RangeError('Hay demasiadas jornadas.');
      const actualizado = sello(opciones && opciones.actualizado);
      const usados = new Set();

      db.exec('BEGIN');
      try {
        db.prepare('DELETE FROM jornadas').run();
        const insertar = db.prepare(
          'INSERT INTO jornadas (id, numero, orden, datos, actualizado) VALUES (?, ?, ?, ?, ?)'
        );
        jornadas.forEach((jornada, i) => {
          if (!jornada || typeof jornada !== 'object' || Array.isArray(jornada)) {
            throw new TypeError('Cada jornada debe ser un objeto.');
          }
          let id = jornada.id === undefined || jornada.id === null || jornada.id === ''
            ? `jornada-${jornada.numero !== undefined && jornada.numero !== null ? jornada.numero : i + 1}`
            : String(jornada.id);
          while (usados.has(id)) id = id + '-' + (i + 1);
          usados.add(id);
          const registro = jornada.id === undefined || jornada.id === null || jornada.id === ''
            ? { ...jornada, id }
            : jornada;
          insertar.run(id, aEnteroONulo(jornada.numero), i, JSON.stringify(registro), actualizado);
        });
        base.escribirMeta('jornadas.actualizado', actualizado);
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
      return { jornadas, actualizado };
    },

    /* ------------------------------ quinielas (por usuario) ---------- */

    leerQuinielas(usuarioId) {
      const usuario = usuarioId || USUARIO_LOCAL;
      const filas = db.prepare('SELECT datos FROM quinielas WHERE usuario_id = ? ORDER BY orden, id').all(usuario);
      return {
        quinielas: filas.map(fila => JSON.parse(fila.datos)),
        actualizado: base.leerMeta('quinielas.actualizado:' + usuario) || ''
      };
    },

    guardarQuinielas(quinielas, usuarioId, opciones) {
      const usuario = base.asegurarUsuario(usuarioId || USUARIO_LOCAL);
      if (!Array.isArray(quinielas)) throw new TypeError('«quinielas» debe ser una lista.');
      if (quinielas.length > MAX_QUINIELAS) throw new RangeError('Hay demasiadas quinielas.');
      const actualizado = sello(opciones && opciones.actualizado);
      const usados = new Set();

      db.exec('BEGIN');
      try {
        db.prepare('DELETE FROM quinielas WHERE usuario_id = ?').run(usuario);
        const insertar = db.prepare(
          `INSERT INTO quinielas (id, usuario_id, jornada_id, orden, datos, creada, actualizada)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        );
        quinielas.forEach((quiniela, i) => {
          if (!quiniela || typeof quiniela !== 'object' || Array.isArray(quiniela)) {
            throw new TypeError('Cada quiniela debe ser un objeto.');
          }
          let id = quiniela.id === undefined || quiniela.id === null || quiniela.id === ''
            ? `quiniela-${i + 1}`
            : String(quiniela.id);
          while (usados.has(id)) id = id + '-' + (i + 1) + '-' + usuario;
          usados.add(id);
          const registro = quiniela.id === undefined || quiniela.id === null || quiniela.id === ''
            ? { ...quiniela, id }
            : quiniela;
          insertar.run(
            id,
            usuario,
            String(quiniela.jornadaId || ''),
            i,
            JSON.stringify(registro),
            String(quiniela.creada || ''),
            actualizado
          );
        });
        base.escribirMeta('quinielas.actualizado:' + usuario, actualizado);
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
      return { quinielas, actualizado };
    },

    /* ------------------------------ Fase 2 (por usuario) ------------- */

    leerFase2(usuarioId) {
      const usuario = usuarioId || USUARIO_LOCAL;
      const fila = db.prepare(
        'SELECT datos FROM fase2 WHERE usuario_id = ? ORDER BY actualizado DESC LIMIT 1'
      ).get(usuario);
      return {
        fase2: fila ? JSON.parse(fila.datos) : null,
        actualizado: base.leerMeta('fase2.actualizado:' + usuario) || ''
      };
    },

    /** Guarda la Fase 2 activa del usuario. Sin prompts, la borra. */
    guardarFase2(fase2, usuarioId, opciones) {
      const usuario = base.asegurarUsuario(usuarioId || USUARIO_LOCAL);
      const actualizado = sello(opciones && opciones.actualizado);
      const activa = fase2 && typeof fase2 === 'object' && Array.isArray(fase2.prompts) && fase2.prompts.length > 0;

      db.exec('BEGIN');
      try {
        db.prepare('DELETE FROM fase2 WHERE usuario_id = ?').run(usuario);
        if (activa) {
          db.prepare('INSERT INTO fase2 (usuario_id, jornada_id, datos, actualizado) VALUES (?, ?, ?, ?)')
            .run(usuario, String(fase2.jornadaId || ''), JSON.stringify(fase2), actualizado);
        }
        // La marca se guarda también al borrar: así otro navegador sabe que ya no hay Fase 2.
        base.escribirMeta('fase2.actualizado:' + usuario, actualizado);
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
      return { fase2: activa ? fase2 : null, actualizado };
    },

    /* ------------------------------ pronósticos (por usuario) -------- */

    leerPronosticos(usuarioId) {
      const usuario = usuarioId || USUARIO_LOCAL;
      const filas = db.prepare('SELECT datos FROM pronosticos WHERE usuario_id = ? ORDER BY orden, clave').all(usuario);
      return {
        pronosticos: filas.map(fila => JSON.parse(fila.datos)),
        actualizado: base.leerMeta('pronosticos.actualizado:' + usuario) || ''
      };
    },

    guardarPronosticos(pronosticos, usuarioId, opciones) {
      const usuario = base.asegurarUsuario(usuarioId || USUARIO_LOCAL);
      if (!Array.isArray(pronosticos)) throw new TypeError('«pronosticos» debe ser una lista.');
      if (pronosticos.length > MAX_PRONOSTICOS) throw new RangeError('Hay demasiados pronósticos.');
      const actualizado = sello(opciones && opciones.actualizado);
      const usados = new Set();

      db.exec('BEGIN');
      try {
        db.prepare('DELETE FROM pronosticos WHERE usuario_id = ?').run(usuario);
        const insertar = db.prepare(
          `INSERT INTO pronosticos (usuario_id, clave, jornada_numero, jornada_id, orden, datos, creado)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        );
        pronosticos.forEach((pronostico, i) => {
          if (!pronostico || typeof pronostico !== 'object' || Array.isArray(pronostico)) {
            throw new TypeError('Cada pronóstico debe ser un objeto.');
          }
          let clave = clavePronostico(pronostico);
          if (clave === 'id:') clave = 'id:' + (i + 1);
          while (usados.has(clave)) clave = clave + '-' + (i + 1);
          usados.add(clave);
          insertar.run(
            usuario,
            clave,
            aEnteroONulo(pronostico.jornadaNumero),
            pronostico.jornadaId === undefined || pronostico.jornadaId === null ? null : String(pronostico.jornadaId),
            i,
            JSON.stringify(pronostico),
            String(pronostico.fechaGuardado || '')
          );
        });
        base.escribirMeta('pronosticos.actualizado:' + usuario, actualizado);
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
      return { pronosticos, actualizado };
    }
  };

  base.asegurarUsuario(USUARIO_LOCAL, 'local');
  return base;
}

/* ------------------------------ migración -------------------------- */

function nombreCopia(rutaEstado, preferida) {
  if (preferida && !fs.existsSync(preferida)) return preferida;
  const hoy = new Date().toISOString().slice(0, 10);
  let copia = `${rutaEstado}.bak-${hoy}`;
  let n = 2;
  while (fs.existsSync(copia)) copia = `${rutaEstado}.bak-${hoy}-${n++}`;
  return copia;
}

/**
 * Pasa las jornadas y quinielas de datos/estado.json a la base SQLite.
 *
 * - Hace una copia de respaldo antes de tocar nada y no borra el original.
 * - Solo migra una vez (marca en meta) y nunca si la base ya tiene datos.
 * - El original se lee con el mismo validador del almacén antiguo.
 */
function migrarEstadoJson(base, rutaEstado, opciones) {
  if (!rutaEstado || !fs.existsSync(rutaEstado)) {
    return { migrado: false, motivo: 'sin-estado' };
  }
  if (base.leerMeta('migracion.estado_json')) {
    return { migrado: false, motivo: 'ya-migrado' };
  }

  let estado;
  try {
    estado = normalizarEstado(JSON.parse(fs.readFileSync(rutaEstado, 'utf8')));
  } catch (error) {
    return { migrado: false, motivo: 'invalido', error: String((error && error.message) || error) };
  }

  const yaEnBase = base.leerJornadas().jornadas.length > 0 ||
    base.leerQuinielas(USUARIO_LOCAL).quinielas.length > 0;
  if (yaEnBase) return { migrado: false, motivo: 'base-con-datos' };

  const copia = nombreCopia(rutaEstado, opciones && opciones.copia);
  fs.copyFileSync(rutaEstado, copia);

  base.guardarJornadas(estado.jornadas, { actualizado: estado.actualizado });
  base.guardarQuinielas(estado.quinielas, USUARIO_LOCAL, { actualizado: estado.actualizado });
  base.escribirMeta('migracion.estado_json', new Date().toISOString());

  return {
    migrado: true,
    jornadas: estado.jornadas.length,
    quinielas: estado.quinielas.length,
    copia
  };
}

module.exports = {
  crearBase,
  migrarEstadoJson,
  USUARIO_LOCAL,
  clavePronostico
};
