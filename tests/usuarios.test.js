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

test('el registro de nuevos usuarios se puede cerrar y volver a abrir', t => {
  const { abrir } = entorno(t);
  const base = abrir();
  base.crearAdminInicial({ usuario: 'admin', contrasena: 'secreto-123' });

  // Abierto por defecto.
  assert.strictEqual(base.registroAbierto(), true);
  assert.strictEqual(base.guardarRegistroAbierto(false), false);
  assert.strictEqual(base.registroAbierto(), false);
  assert.strictEqual(base.guardarRegistroAbierto(true), true);
  assert.strictEqual(base.registroAbierto(), true);
});

test('el administrador crea cuentas con rol y lista los usuarios con sus quinielas', t => {
  const { abrir } = entorno(t);
  const base = abrir();
  base.crearAdminInicial({ usuario: 'admin', contrasena: 'secreto-123' });
  base.registrarUsuario({ usuario: 'ana', contrasena: 'clave-ana-1' });
  base.guardarQuinielas([{ id: 'q1', jornadaId: 'J1', signos: ['1'] }], 'ana');
  base.guardarQuinielas([{ id: 'q2', jornadaId: 'J1', signos: ['X'] }, { id: 'q3', jornadaId: 'J1', signos: ['2'] }], 'ana');

  const luis = base.crearUsuario({ usuario: 'Luis', contrasena: 'clave-luis-1', rol: 'usuario' });
  assert.strictEqual(luis.nombre, 'luis');
  assert.strictEqual(luis.rol, 'usuario');
  const jefa = base.crearUsuario({ usuario: 'jefa', contrasena: 'clave-jefa-1', rol: 'admin' });
  assert.strictEqual(jefa.rol, 'admin');
  assert.strictEqual(base.verificarCredenciales('jefa', 'clave-jefa-1').rol, 'admin');
  assert.strictEqual(base.contarAdmins(), 2);

  // Errores de alta.
  assert.throws(() => base.crearUsuario({ usuario: 'ana', contrasena: 'clave-ana-2' }),
    error => error.codigo === 409);
  assert.throws(() => base.crearUsuario({ usuario: 'pepe', contrasena: 'clave-pepe-1', rol: 'root' }),
    error => error.codigo === 400);
  assert.throws(() => base.crearUsuario({ usuario: 'pepe', contrasena: 'corta' }),
    error => error.codigo === 400);

  const lista = base.listarUsuarios();
  assert.deepStrictEqual(lista.map(u => u.id).sort(), ['admin', 'ana', 'jefa', 'luis']);
  const ana = lista.find(u => u.id === 'ana');
  assert.strictEqual(ana.quinielas, 2);
  assert.strictEqual(lista.find(u => u.id === 'admin').quinielas, 0);
  assert.ok(lista.every(u => u.clave_hash === undefined && u.clave_salt === undefined));
});

test('el administrador cambia contraseña y rol de un usuario', t => {
  const { abrir } = entorno(t);
  const base = abrir();
  base.crearAdminInicial({ usuario: 'admin', contrasena: 'secreto-123' });
  const ana = base.registrarUsuario({ usuario: 'ana', contrasena: 'clave-ana-1' });

  base.cambiarClaveUsuario(ana.id, 'nueva-ana-2');
  assert.strictEqual(base.verificarCredenciales('ana', 'clave-ana-1'), null);
  assert.strictEqual(base.verificarCredenciales('ana', 'nueva-ana-2').id, 'ana');

  assert.throws(() => base.cambiarClaveUsuario(ana.id, 'corta'), error => error.codigo === 400);
  assert.throws(() => base.cambiarClaveUsuario('nadie', 'nueva-ana-2'), error => error.codigo === 404);

  assert.strictEqual(base.cambiarRolUsuario('ana', 'admin').rol, 'admin');
  assert.strictEqual(base.usuarioPorNombre('ana').rol, 'admin');
  assert.throws(() => base.cambiarRolUsuario('ana', 'jefe'), error => error.codigo === 400);
  assert.throws(() => base.cambiarRolUsuario('nadie', 'usuario'), error => error.codigo === 404);
});

test('no se puede quitar el rol ni borrar al último administrador', t => {
  const { abrir } = entorno(t);
  const base = abrir();
  base.crearAdminInicial({ usuario: 'admin', contrasena: 'secreto-123' });

  assert.throws(() => base.cambiarRolUsuario('admin', 'usuario'), error => error.codigo === 409);
  assert.throws(() => base.borrarUsuario('admin'), error => error.codigo === 409);
  assert.strictEqual(base.usuarioPorNombre('admin').rol, 'admin');
});

test('borrar un usuario elimina sus quinielas, su Fase 2, sus pronósticos y sus sesiones', t => {
  const { abrir } = entorno(t);
  const base = abrir();
  base.crearAdminInicial({ usuario: 'admin', contrasena: 'secreto-123' });
  const ana = base.registrarUsuario({ usuario: 'ana', contrasena: 'clave-ana-1' });
  const luis = base.registrarUsuario({ usuario: 'luis', contrasena: 'clave-luis-1' });

  base.guardarQuinielas([{ id: 'q1', jornadaId: 'J1', signos: ['1'] }], 'ana');
  base.guardarFase2(fase2DeEjemplo(), 'ana');
  base.guardarPronosticos([{ id: 'p1', jornadaId: 'J1' }], 'ana');
  const sesionAna = base.crearSesion(ana.id);
  base.guardarQuinielas([{ id: 'q2', jornadaId: 'J1', signos: ['X'] }], 'luis');

  assert.deepStrictEqual(base.borrarUsuario('ana'), { id: 'ana' });
  assert.strictEqual(base.usuarioPorNombre('ana'), null);
  assert.strictEqual(base.usuarioDeSesion(sesionAna.token), null);
  assert.strictEqual(base.leerQuinielas('ana').quinielas.length, 0);
  assert.strictEqual(base.leerFase2('ana').fase2, null);
  assert.strictEqual(base.leerPronosticos('ana').pronosticos.length, 0);
  // Los datos de los demás siguen intactos.
  assert.strictEqual(base.leerQuinielas('luis').quinielas.length, 1);
  assert.strictEqual(base.usuarioPorNombre('luis').rol, 'usuario');
  assert.throws(() => base.borrarUsuario('ana'), error => error.codigo === 404);
});

