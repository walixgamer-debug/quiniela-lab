/* Tests del almacén en disco (node --test tests/). */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { crearAlmacen, normalizarEstado } = require('../sincronizacion/almacen');

function carpetaTemporal(t) {
  const carpeta = fs.mkdtempSync(path.join(os.tmpdir(), 'quiniela-almacen-'));
  t.after(() => fs.rmSync(carpeta, { recursive: true, force: true }));
  return carpeta;
}

test('sin archivo devuelve un estado vacío', t => {
  const ruta = path.join(carpetaTemporal(t), 'datos', 'estado.json');
  const almacen = crearAlmacen(ruta);
  assert.deepStrictEqual(almacen.leer(), { jornadas: [], quinielas: [], actualizado: '' });
});

test('guarda y recupera jornadas y quinielas', t => {
  const ruta = path.join(carpetaTemporal(t), 'datos', 'estado.json');
  const almacen = crearAlmacen(ruta);
  const estado = {
    jornadas: [{ id: 'j1', numero: 13, partidos: [{ local: 'A', visitante: 'B', signo: '1' }] }],
    quinielas: [{ id: 'q1', jornadaId: 'j1', signos: ['1', 'X'], creada: '2026-11-05T09:00:00.000Z' }],
    actualizado: '2026-11-05T10:00:00.000Z'
  };

  const guardado = almacen.guardar(estado);
  assert.strictEqual(guardado.actualizado, estado.actualizado);

  const leido = almacen.leer();
  assert.deepStrictEqual(leido.jornadas, estado.jornadas);
  assert.deepStrictEqual(leido.quinielas, estado.quinielas);
  assert.strictEqual(leido.actualizado, estado.actualizado);
  assert.ok(fs.existsSync(ruta));
});

test('un archivo corrupto no rompe la app', t => {
  const carpeta = carpetaTemporal(t);
  const ruta = path.join(carpeta, 'estado.json');
  fs.writeFileSync(ruta, '{ esto no es json', 'utf8');

  const almacen = crearAlmacen(ruta);
  assert.deepStrictEqual(almacen.leer(), { jornadas: [], quinielas: [], actualizado: '' });
});

test('sobrescribe el estado anterior y no deja el temporal', t => {
  const ruta = path.join(carpetaTemporal(t), 'estado.json');
  const almacen = crearAlmacen(ruta);

  almacen.guardar({ jornadas: [{ id: 'vieja' }], quinielas: [] });
  almacen.guardar({ jornadas: [], quinielas: [{ id: 'nueva' }] });

  const leido = almacen.leer();
  assert.strictEqual(leido.jornadas.length, 0);
  assert.strictEqual(leido.quinielas.length, 1);
  assert.strictEqual(leido.quinielas[0].id, 'nueva');
  assert.ok(!fs.existsSync(ruta + '.tmp'));
});

test('si falta la fecha de guardado, la pone al guardar', t => {
  const ruta = path.join(carpetaTemporal(t), 'estado.json');
  const almacen = crearAlmacen(ruta);

  const guardado = almacen.guardar({ jornadas: [], quinielas: [] });
  assert.ok(Number.isFinite(Date.parse(guardado.actualizado)));
  assert.strictEqual(almacen.leer().actualizado, guardado.actualizado);
});

test('normaliza datos incompletos y rechaza los inválidos', () => {
  assert.deepStrictEqual(normalizarEstado({}), { jornadas: [], quinielas: [], actualizado: '' });
  assert.throws(() => normalizarEstado(null), TypeError);
  assert.throws(() => normalizarEstado({ jornadas: {} }), TypeError);
  assert.throws(() => normalizarEstado({ quinielas: 'no' }), TypeError);
  assert.throws(() => normalizarEstado({ jornadas: new Array(5001).fill({}) }), RangeError);
  assert.strictEqual(normalizarEstado({ actualizado: 'no es fecha' }).actualizado, '');
});
