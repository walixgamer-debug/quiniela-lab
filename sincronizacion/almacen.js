/* Guarda en disco el estado de la app (jornadas y quinielas) para que
   sobreviva a reinicios del navegador y del servidor.

   El archivo no es público: el servidor solo lo lee y lo escribe, nunca lo
   sirve por HTTP. La escritura es atómica (archivo temporal + rename) para
   que un corte a mitad no deje un JSON roto. */
const fs = require('fs');
const path = require('path');

const MAX_JORNADAS = 5000;
const MAX_QUINIELAS = 50000;

/**
 * Deja el estado en la forma que espera la app.
 * `sellar` añade la fecha de guardado si el cliente no la manda.
 */
function normalizarEstado(datos, opciones) {
  if (!datos || typeof datos !== 'object' || Array.isArray(datos)) {
    throw new TypeError('El estado debe ser un objeto.');
  }
  const jornadas = datos.jornadas === undefined ? [] : datos.jornadas;
  const quinielas = datos.quinielas === undefined ? [] : datos.quinielas;
  if (!Array.isArray(jornadas)) throw new TypeError('«jornadas» debe ser una lista.');
  if (!Array.isArray(quinielas)) throw new TypeError('«quinielas» debe ser una lista.');
  if (jornadas.length > MAX_JORNADAS) throw new RangeError('Hay demasiadas jornadas.');
  if (quinielas.length > MAX_QUINIELAS) throw new RangeError('Hay demasiadas quinielas.');

  const selloValido = typeof datos.actualizado === 'string' &&
    Number.isFinite(Date.parse(datos.actualizado));
  const actualizado = selloValido
    ? datos.actualizado
    : (opciones && opciones.sellar ? new Date().toISOString() : '');

  return { jornadas, quinielas, actualizado };
}

function crearAlmacen(ruta) {
  return {
    ruta,

    /** Devuelve el estado guardado o uno vacío si no hay archivo o está roto. */
    leer() {
      try {
        const texto = fs.readFileSync(ruta, 'utf8');
        return normalizarEstado(JSON.parse(texto));
      } catch (error) {
        if (error && error.code !== 'ENOENT') {
          console.warn('No se pudo leer el estado guardado:', error.message);
        }
        return { jornadas: [], quinielas: [], actualizado: '' };
      }
    },

    /** Valida y guarda; devuelve lo que ha quedado escrito. */
    guardar(datos) {
      const limpio = normalizarEstado(datos, { sellar: true });
      fs.mkdirSync(path.dirname(ruta), { recursive: true });
      const temporal = ruta + '.tmp';
      fs.writeFileSync(temporal, JSON.stringify(limpio, null, 2), 'utf8');
      fs.renameSync(temporal, ruta);
      return limpio;
    }
  };
}

module.exports = { crearAlmacen, normalizarEstado };
