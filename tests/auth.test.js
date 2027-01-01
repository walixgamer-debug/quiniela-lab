/* Tests de contraseñas y tokens de sesión (node --test). */
const test = require('node:test');
const assert = require('node:assert');
const {
  normalizarUsuario,
  validarUsuario,
  validarClave,
  crearHash,
  verificarClave,
  crearToken,
  hashToken
} = require('../sincronizacion/auth');

test('normaliza y valida nombres de usuario', () => {
  assert.strictEqual(normalizarUsuario('  Ana.Perez '), 'ana.perez');
  assert.deepStrictEqual(validarUsuario('Ana-1'), { ok: true, valor: 'ana-1' });
  assert.strictEqual(validarUsuario('').ok, false);
  assert.strictEqual(validarUsuario('ab').ok, false);
  assert.strictEqual(validarUsuario('a'.repeat(31)).ok, false);
  assert.strictEqual(validarUsuario('con espacio').ok, false);
  assert.strictEqual(validarUsuario('ñandú').ok, false);
  assert.strictEqual(validarUsuario('_ok_').ok, true);
});

test('valida la contraseña', () => {
  assert.strictEqual(validarClave('12345678').ok, true);
  assert.strictEqual(validarClave('corta').ok, false);
  assert.strictEqual(validarClave('x'.repeat(201)).ok, false);
  assert.strictEqual(validarClave('').ok, false);
});

test('el hash de contraseña usa sal distinta y se verifica bien', () => {
  const a = crearHash('secreto-123');
  const b = crearHash('secreto-123');
  assert.notStrictEqual(a.salt, b.salt);
  assert.notStrictEqual(a.hash, b.hash);
  assert.strictEqual(a.hash.length, 128);
  assert.strictEqual(verificarClave('secreto-123', a.salt, a.hash), true);
  assert.strictEqual(verificarClave('secreto-124', a.salt, a.hash), false);
  assert.strictEqual(verificarClave('secreto-123', b.salt, b.hash), true);
  assert.strictEqual(verificarClave('secreto-123', '', ''), false);
  assert.strictEqual(verificarClave('secreto-123', 'no-es-hex', 'tampoco'), false);
});

test('los tokens de sesión son aleatorios y se guardan con hash', () => {
  const t1 = crearToken();
  const t2 = crearToken();
  assert.strictEqual(t1.length, 64);
  assert.notStrictEqual(t1, t2);
  assert.strictEqual(hashToken(t1), hashToken(t1));
  assert.notStrictEqual(hashToken(t1), t1);
});
