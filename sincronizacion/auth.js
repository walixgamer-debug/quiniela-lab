/* Autenticación local sin dependencias: contraseñas con scrypt y tokens de sesión.

   - Las contraseñas nunca se guardan en claro: se guarda su hash y una sal aleatoria.
   - La sesión es un token aleatorio; en la base solo se guarda su hash SHA-256. */
const crypto = require('node:crypto');

const LONGITUD_HASH = 64;
const MIN_CLAVE = 8;
const MAX_CLAVE = 200;

function normalizarUsuario(valor) {
  return String(valor === undefined || valor === null ? '' : valor).trim().toLowerCase();
}

/** Devuelve { ok, valor, error } con el usuario normalizado (minúsculas). */
function validarUsuario(valor) {
  const usuario = normalizarUsuario(valor);
  if (!usuario) return { ok: false, error: 'Escribe un nombre de usuario.' };
  if (usuario.length < 3 || usuario.length > 30) {
    return { ok: false, error: 'El usuario debe tener de 3 a 30 caracteres.' };
  }
  if (!/^[a-z0-9._-]+$/.test(usuario)) {
    return { ok: false, error: 'El usuario solo puede llevar letras, números, punto, guion o guion bajo.' };
  }
  return { ok: true, valor: usuario };
}

/** Devuelve { ok, error } para la contraseña. */
function validarClave(valor) {
  const clave = String(valor === undefined || valor === null ? '' : valor);
  if (clave.length < MIN_CLAVE) {
    return { ok: false, error: `La contraseña debe tener al menos ${MIN_CLAVE} caracteres.` };
  }
  if (clave.length > MAX_CLAVE) {
    return { ok: false, error: 'La contraseña es demasiado larga.' };
  }
  return { ok: true };
}

/** { hash, salt } en hexadecimal. */
function crearHash(clave) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(clave), salt, LONGITUD_HASH).toString('hex');
  return { hash, salt };
}

function verificarClave(clave, salt, hash) {
  if (!salt || !hash) return false;
  try {
    const esperado = Buffer.from(String(hash), 'hex');
    const calculado = crypto.scryptSync(String(clave), String(salt), LONGITUD_HASH);
    return esperado.length === calculado.length && crypto.timingSafeEqual(esperado, calculado);
  } catch (error) {
    return false;
  }
}

function crearToken() {
  return crypto.randomBytes(32).toString('hex');
}

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

module.exports = {
  normalizarUsuario,
  validarUsuario,
  validarClave,
  crearHash,
  verificarClave,
  crearToken,
  hashToken
};
