/* Tests de cuentas, roles y sesiones (node --test). */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { crearBase, USUARIO_LOCAL } = require('../sincronizacion/base');

function entorno(t) {
  const carpeta = fs.mkdtempSync(path.join(os.tmpdir(), 'quiniela-usuarios-'));
  const bases = [];
  t.after(() => {
    for (const base of bases.reverse()) {
      try { base.cerrar(); } catch (error) { /* ya cerrada */ }
    }
    fs.rmSync(carpeta, { recursive: true, force: true });
  });
  const abrir = (relativa = 'quiniela.db') => {
    const base = crearBase(path.join(carpeta, relativa));
    bases.push(base);
    return base;
  };
  return { carpeta, abrir };
}

function fase2DeEjemplo() {
  return {
    jornadaId: 'J1',
    fechaCierre: '',
    jornadaNumero: 33,
    prompts: [{ id: 'b1', etiqueta: 'Bloque', partidos: [1, 2, 3, 4], prompt: 'Pega' }],
    respuestas: { b1: '{"fichas":[]}' }
  };
}

test('al principio no hay administrador; el primer arranque lo crea', t => {
  const { abrir } = entorno(t);
  const base = abrir();

  assert.strictEqual(base.hayAdmin(), false);
  const admin = base.crearAdminInicial({ usuario: 'Admin', contrasena: 'secreto-123' });
  assert.strictEqual(admin.nombre, 'admin');
  assert.strictEqual(admin.rol, 'admin');
  assert.strictEqual(base.hayAdmin(), true);
  assert.strictEqual(base.usuarioAdmin().id, 'admin');
  assert.strictEqual(base.usuarioPorNombre('ADMIN').rol, 'admin');

  // No se puede crear un segundo administrador inicial.
  assert.throws(() => base.crearAdminInicial({ usuario: 'otro', contrasena: 'secreto-123' }),
    error => error.codigo === 409);
});

test('el administrador inicial valida usuario y contraseña', t => {
  const { abrir } = entorno(t);
  const base = abrir();

  assert.throws(() => base.crearAdminInicial({ usuario: 'ab', contrasena: 'secreto-123' }),
    error => error.codigo === 400);
  assert.throws(() => base.crearAdminInicial({ usuario: 'admin', contrasena: 'corta' }),
    error => error.codigo === 400);
  assert.strictEqual(base.hayAdmin(), false);
});

test('el administrador inicial hereda los datos del usuario antiguo «local»', t => {
  const { abrir } = entorno(t);
  const base = abrir();

  base.guardarQuinielas([{ id: 'q1', jornadaId: 'J1', signos: ['1'] }], USUARIO_LOCAL);
  base.guardarFase2(fase2DeEjemplo(), USUARIO_LOCAL);
  base.guardarPronosticos([{ jornadaId: 'J1', jornadaNumero: 33, partidos: [{ indice: 1, signo: '1' }] }], USUARIO_LOCAL);

  base.crearAdminInicial({ usuario: 'root', contrasena: 'secreto-123' });

  assert.strictEqual(base.leerQuinielas('root').quinielas.length, 1);
  assert.strictEqual(base.leerQuinielas('root').quinielas[0].id, 'q1');
  assert.strictEqual(base.leerFase2('root').fase2.jornadaNumero, 33);
  assert.strictEqual(base.leerPronosticos('root').pronosticos.length, 1);
  // El usuario antiguo «local» desaparece: sus datos ahora son del administrador.
  assert.strictEqual(base.usuarioPorNombre('local'), null);
  assert.strictEqual(base.leerQuinielas(USUARIO_LOCAL).quinielas.length, 0);
});

test('si el administrador se llama «local» conserva los datos en la misma cuenta', t => {
  const { abrir } = entorno(t);
  const base = abrir();
  base.guardarQuinielas([{ id: 'q1', jornadaId: 'J1', signos: ['1'] }], USUARIO_LOCAL);

  const admin = base.crearAdminInicial({ usuario: 'local', contrasena: 'secreto-123' });
  assert.strictEqual(admin.rol, 'admin');
  assert.strictEqual(base.leerQuinielas('local').quinielas.length, 1);
  assert.strictEqual(base.usuarios().length, 1);
});

test('el registro abierto crea usuarios normales y no permite nombres repetidos', t => {
  const { abrir } = entorno(t);
  const base = abrir();
  base.crearAdminInicial({ usuario: 'admin', contrasena: 'secreto-123' });

  const ana = base.registrarUsuario({ usuario: 'Ana', contrasena: 'clave-ana-1' });
  assert.strictEqual(ana.nombre, 'ana');
  assert.strictEqual(ana.rol, 'usuario');

  assert.throws(() => base.registrarUsuario({ usuario: 'ana', contrasena: 'otra-clave-1' }),
    error => error.codigo === 409);
  assert.throws(() => base.registrarUsuario({ usuario: 'admin', contrasena: 'otra-clave-1' }),
    error => error.codigo === 409);
  assert.throws(() => base.registrarUsuario({ usuario: 'x', contrasena: 'otra-clave-1' }),
    error => error.codigo === 400);
  assert.throws(() => base.registrarUsuario({ usuario: 'luis', contrasena: '123' }),
    error => error.codigo === 400);

  const luis = base.registrarUsuario({ usuario: 'luis', contrasena: 'clave-luis-1' });
  assert.strictEqual(luis.rol, 'usuario');
  assert.strictEqual(base.hayAdmin(), true);
  assert.strictEqual(base.usuarioAdmin().id, 'admin');
});

test('las credenciales se comprueban con el hash de la contraseña', t => {
  const { abrir } = entorno(t);
  const base = abrir();
  base.crearAdminInicial({ usuario: 'admin', contrasena: 'secreto-123' });
  base.registrarUsuario({ usuario: 'ana', contrasena: 'clave-ana-1' });

  assert.strictEqual(base.verificarCredenciales('admin', 'secreto-123').rol, 'admin');
  assert.strictEqual(base.verificarCredenciales('ana', 'clave-ana-1').rol, 'usuario');
  assert.strictEqual(base.verificarCredenciales('ana', 'clave-mala-1'), null);
  assert.strictEqual(base.verificarCredenciales('nadie', 'clave-ana-1'), null);
  // La contraseña no queda en claro en la base.
  const fila = base.db.prepare('SELECT clave_hash, clave_salt FROM usuarios WHERE nombre = ?').get('ana');
  assert.ok(fila.clave_hash && fila.clave_hash.length === 128);
  assert.ok(!fila.clave_hash.includes('clave-ana-1'));
  assert.ok(fila.clave_salt);
});

test('las sesiones: crear, leer, caducar y cerrar', t => {
  const { abrir } = entorno(t);
  const base = abrir();
  base.crearAdminInicial({ usuario: 'admin', contrasena: 'secreto-123' });
  const ana = base.registrarUsuario({ usuario: 'ana', contrasena: 'clave-ana-1' });

  const sesion = base.crearSesion(ana.id);
  assert.strictEqual(base.usuarioDeSesion(sesion.token).id, 'ana');
  assert.strictEqual(base.usuarioDeSesion(sesion.token).rol, 'usuario');
  assert.strictEqual(base.usuarioDeSesion('token-inventado'), null);
  assert.strictEqual(base.usuarioDeSesion(''), null);

  // El token no se guarda tal cual: solo su hash.
  assert.strictEqual(base.db.prepare('SELECT COUNT(*) AS n FROM sesiones WHERE token_hash = ?').get(sesion.token).n, 0);

  base.borrarSesion(sesion.token);
  assert.strictEqual(base.usuarioDeSesion(sesion.token), null);

  // Una sesión caducada no vale.
  const vieja = base.crearSesion(ana.id, 1);
  base.db.prepare('UPDATE sesiones SET expira = ? WHERE usuario_id = ?')
    .run('2000-01-01T00:00:00.000Z', ana.id);
  assert.strictEqual(base.usuarioDeSesion(vieja.token), null);
});

test('una base del sistema antiguo recibe las columnas de rol y contraseña', t => {
  const { carpeta, abrir } = entorno(t);

  // Base con el esquema anterior: usuarios sin rol ni contraseña.
  const ruta = path.join(carpeta, 'antigua.db');
  const db = new DatabaseSync(ruta);
  db.exec(`
    CREATE TABLE usuarios (id TEXT PRIMARY KEY, nombre TEXT NOT NULL UNIQUE, creado TEXT NOT NULL);
    INSERT INTO usuarios (id, nombre, creado) VALUES ('local', 'local', '2026-12-31T00:00:00.000Z');
  `);
  db.close();

  const base = abrir('antigua.db');
  const columnas = base.db.prepare('PRAGMA table_info(usuarios)').all().map(c => c.name);
  assert.ok(columnas.includes('rol'));
  assert.ok(columnas.includes('clave_hash'));
  assert.ok(columnas.includes('clave_salt'));
  assert.strictEqual(base.hayAdmin(), false);

  base.guardarQuinielas([{ id: 'q1', jornadaId: 'J1', signos: ['1'] }], USUARIO_LOCAL);
  base.crearAdminInicial({ usuario: 'admin', contrasena: 'secreto-123' });
  assert.strictEqual(base.leerQuinielas('admin').quinielas.length, 1);
});
