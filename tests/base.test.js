/* Tests de la base SQLite y de la migración desde estado.json (node --test). */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { crearBase, migrarEstadoJson, USUARIO_LOCAL } = require('../sincronizacion/base');

/** Carpeta temporal + bases que se cierran antes de borrar la carpeta (Windows). */
function entorno(t) {
  const carpeta = fs.mkdtempSync(path.join(os.tmpdir(), 'quiniela-base-'));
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

function estadoDeEjemplo() {
  return {
    jornadas: [
      {
        id: 'j1',
        numero: 13,
        fecha: '2026-11-08',
        partidos: [
          { local: 'Real Madrid', visitante: 'Getafe', signo: '1', golesLocal: 3, golesVisitante: 0 },
          { local: 'Osasuna', visitante: 'Sevilla', signo: 'X', golesLocal: 1, golesVisitante: 1 }
        ]
      },
      {
        id: 'j2',
        numero: 14,
        fecha: '',
        partidos: [{ local: 'Betis', visitante: 'Celta', signo: '' }]
      }
    ],
    quinielas: [
      { id: 'q1', jornadaId: 'j1', nombre: 'Mía', signos: ['1', 'X'], pleno: '2-1', elige8: [1, 2], creada: '2026-11-05T09:00:00.000Z' },
      { id: 'q2', jornadaId: 'j2', nombre: 'Mía 2', signos: ['1', '1'], pleno: '', creada: '2026-11-06T09:00:00.000Z' }
    ],
    actualizado: '2026-11-07T10:00:00.000Z'
  };
}

function fase2DeEjemplo() {
  return {
    jornadaId: 'j2',
    fechaCierre: '2026-11-15T20:00',
    jornadaNumero: 14,
    prompts: [{ id: 'b1', etiqueta: 'Partidos 1-4', partidos: [1, 2, 3, 4], prompt: 'Pega esto' }],
    respuestas: { b1: '{"fichas":[]}' }
  };
}

function pronosticoDeEjemplo(numero) {
  return {
    jornadaId: 'j2',
    jornadaNumero: numero,
    fechaGuardado: '2026-11-14T12:00:00.000Z',
    partidos: [{ indice: 1, local: 'A', visitante: 'B', signo: '1', probs: { p1: 0.5, pX: 0.3, p2: 0.2 } }]
  };
}

test('la base nueva crea las tablas y el usuario local', t => {
  const { abrir } = entorno(t);
  const base = abrir();

  const tablas = base.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map(f => f.name);
  for (const tabla of ['meta', 'usuarios', 'jornadas', 'quinielas', 'fase2', 'pronosticos']) {
    assert.ok(tablas.includes(tabla), 'falta la tabla ' + tabla);
  }
  assert.deepStrictEqual(base.usuarios().map(u => u.id), [USUARIO_LOCAL]);
  assert.deepStrictEqual(base.leerJornadas(), { jornadas: [], actualizado: '' });
  assert.deepStrictEqual(base.leerQuinielas(), { quinielas: [], actualizado: '' });
  assert.deepStrictEqual(base.leerFase2(), { fase2: null, actualizado: '' });
  assert.deepStrictEqual(base.leerPronosticos(), { pronosticos: [], actualizado: '' });
});

test('guarda y recupera jornadas y quinielas en el mismo orden', t => {
  const { abrir } = entorno(t);
  const base = abrir();
  const estado = estadoDeEjemplo();

  base.guardarJornadas(estado.jornadas, { actualizado: estado.actualizado });
  base.guardarQuinielas(estado.quinielas, USUARIO_LOCAL, { actualizado: estado.actualizado });

  const leidoJ = base.leerJornadas();
  assert.deepStrictEqual(leidoJ.jornadas, estado.jornadas);
  assert.strictEqual(leidoJ.actualizado, estado.actualizado);
  const leidoQ = base.leerQuinielas();
  assert.deepStrictEqual(leidoQ.quinielas, estado.quinielas);
  assert.strictEqual(leidoQ.actualizado, estado.actualizado);
  assert.strictEqual(base.leerQuinielas('otro').quinielas.length, 0);
});

test('cada usuario tiene sus propias quinielas, Fase 2 y pronósticos', t => {
  const { abrir } = entorno(t);
  const base = abrir();
  base.asegurarUsuario('ana', 'Ana');

  base.guardarQuinielas([{ id: 'ql', jornadaId: 'j1', signos: ['1'] }], USUARIO_LOCAL);
  base.guardarQuinielas([{ id: 'qa', jornadaId: 'j1', signos: ['X'] }], 'ana');
  assert.deepStrictEqual(base.leerQuinielas(USUARIO_LOCAL).quinielas.map(q => q.id), ['ql']);
  assert.deepStrictEqual(base.leerQuinielas('ana').quinielas.map(q => q.id), ['qa']);

  // Reemplazar las de ana no toca las de local.
  base.guardarQuinielas([{ id: 'qa2', jornadaId: 'j1', signos: ['2'] }], 'ana');
  assert.deepStrictEqual(base.leerQuinielas(USUARIO_LOCAL).quinielas.map(q => q.id), ['ql']);
  assert.deepStrictEqual(base.leerQuinielas('ana').quinielas.map(q => q.id), ['qa2']);

  base.guardarFase2(fase2DeEjemplo(), USUARIO_LOCAL);
  base.guardarFase2({ ...fase2DeEjemplo(), jornadaNumero: 99 }, 'ana');
  assert.strictEqual(base.leerFase2(USUARIO_LOCAL).fase2.jornadaNumero, 14);
  assert.strictEqual(base.leerFase2('ana').fase2.jornadaNumero, 99);

  base.guardarPronosticos([pronosticoDeEjemplo(14)], USUARIO_LOCAL);
  base.guardarPronosticos([pronosticoDeEjemplo(20), pronosticoDeEjemplo(21)], 'ana');
  assert.strictEqual(base.leerPronosticos(USUARIO_LOCAL).pronosticos.length, 1);
  assert.strictEqual(base.leerPronosticos('ana').pronosticos.length, 2);
});

test('la Fase 2 y los pronósticos se guardan, se leen y se borran', t => {
  const { abrir } = entorno(t);
  const base = abrir();

  const guardada = base.guardarFase2(fase2DeEjemplo(), USUARIO_LOCAL, { actualizado: '2026-11-14T10:00:00.000Z' });
  assert.strictEqual(guardada.actualizado, '2026-11-14T10:00:00.000Z');
  assert.deepStrictEqual(base.leerFase2().fase2, fase2DeEjemplo());
  assert.strictEqual(base.leerFase2().actualizado, '2026-11-14T10:00:00.000Z');

  // Limpiar la Fase 2 deja la marca de fecha (para que otro navegador no resucite la copia vieja).
  base.guardarFase2({ prompts: [], respuestas: {} }, USUARIO_LOCAL, { actualizado: '2026-11-14T11:00:00.000Z' });
  assert.strictEqual(base.leerFase2().fase2, null);
  assert.strictEqual(base.leerFase2().actualizado, '2026-11-14T11:00:00.000Z');

  const pronosticos = [pronosticoDeEjemplo(14), pronosticoDeEjemplo(15)];
  base.guardarPronosticos(pronosticos, USUARIO_LOCAL, { actualizado: '2026-11-14T12:00:00.000Z' });
  assert.deepStrictEqual(base.leerPronosticos().pronosticos, pronosticos);
  assert.strictEqual(base.leerPronosticos().actualizado, '2026-11-14T12:00:00.000Z');

  base.guardarPronosticos([], USUARIO_LOCAL, { actualizado: '2026-11-14T13:00:00.000Z' });
  assert.deepStrictEqual(base.leerPronosticos(), { pronosticos: [], actualizado: '2026-11-14T13:00:00.000Z' });
});

test('migra estado.json: importa todo, hace copia y conserva el original', t => {
  const { carpeta, abrir } = entorno(t);
  const rutaEstado = path.join(carpeta, 'datos', 'estado.json');
  fs.mkdirSync(path.dirname(rutaEstado), { recursive: true });
  const estado = estadoDeEjemplo();
  const texto = JSON.stringify(estado, null, 2);
  fs.writeFileSync(rutaEstado, texto, 'utf8');

  const base = abrir(path.join('datos', 'quiniela.db'));
  const resultado = migrarEstadoJson(base, rutaEstado);

  assert.strictEqual(resultado.migrado, true);
  assert.strictEqual(resultado.jornadas, 2);
  assert.strictEqual(resultado.quinielas, 2);
  assert.ok(resultado.copia && fs.existsSync(resultado.copia), 'debe existir la copia de respaldo');
  assert.strictEqual(fs.readFileSync(resultado.copia, 'utf8'), texto, 'la copia es idéntica al original');
  assert.strictEqual(fs.readFileSync(rutaEstado, 'utf8'), texto, 'el original no se toca');

  const jornadas = base.leerJornadas();
  assert.deepStrictEqual(jornadas.jornadas, estado.jornadas);
  assert.strictEqual(jornadas.actualizado, estado.actualizado);
  const quinielas = base.leerQuinielas();
  assert.deepStrictEqual(quinielas.quinielas, estado.quinielas);
  assert.strictEqual(quinielas.actualizado, estado.actualizado);
  assert.ok(base.leerMeta('migracion.estado_json'), 'deja la marca de migración');
});

test('la migración solo se hace una vez y no duplica datos', t => {
  const { carpeta, abrir } = entorno(t);
  const rutaEstado = path.join(carpeta, 'estado.json');
  fs.writeFileSync(rutaEstado, JSON.stringify(estadoDeEjemplo()), 'utf8');

  const base = abrir();
  assert.strictEqual(migrarEstadoJson(base, rutaEstado).migrado, true);
  const segunda = migrarEstadoJson(base, rutaEstado);
  assert.strictEqual(segunda.migrado, false);
  assert.strictEqual(segunda.motivo, 'ya-migrado');
  assert.strictEqual(base.leerJornadas().jornadas.length, 2);
  assert.strictEqual(base.leerQuinielas().quinielas.length, 2);
});

test('no migra si la base ya tiene datos ni rompe con archivos raros', t => {
  const { carpeta, abrir } = entorno(t);
  const base = abrir();

  // Sin estado.json no hay nada que hacer.
  assert.deepStrictEqual(migrarEstadoJson(base, path.join(carpeta, 'no-existe.json')),
    { migrado: false, motivo: 'sin-estado' });

  // JSON roto: no se migra, no se crea copia y el archivo queda igual.
  const roto = path.join(carpeta, 'roto.json');
  fs.writeFileSync(roto, '{ esto no es json', 'utf8');
  const malo = migrarEstadoJson(base, roto);
  assert.strictEqual(malo.migrado, false);
  assert.strictEqual(malo.motivo, 'invalido');
  assert.strictEqual(fs.readFileSync(roto, 'utf8'), '{ esto no es json');
  assert.strictEqual(base.leerJornadas().jornadas.length, 0);

  // Base con datos: el estado.json no la pisa.
  const rutaEstado = path.join(carpeta, 'estado.json');
  fs.writeFileSync(rutaEstado, JSON.stringify(estadoDeEjemplo()), 'utf8');
  base.guardarJornadas([{ id: 'propia', numero: 1, partidos: [] }], { actualizado: '2026-12-01T00:00:00.000Z' });
  const conDatos = migrarEstadoJson(base, rutaEstado);
  assert.strictEqual(conDatos.migrado, false);
  assert.strictEqual(conDatos.motivo, 'base-con-datos');
  assert.deepStrictEqual(base.leerJornadas().jornadas.map(j => j.id), ['propia']);
  assert.strictEqual(fs.existsSync(`${rutaEstado}.bak-` + new Date().toISOString().slice(0, 10)), false);
});

test('la copia de respaldo no pisa una copia anterior del mismo día', t => {
  const { carpeta, abrir } = entorno(t);
  const rutaEstado = path.join(carpeta, 'estado.json');
  fs.writeFileSync(rutaEstado, JSON.stringify(estadoDeEjemplo()), 'utf8');

  const base = abrir('primera.db');
  const primera = migrarEstadoJson(base, rutaEstado);
  assert.strictEqual(primera.migrado, true);
  assert.ok(fs.existsSync(primera.copia));

  // Otra base nueva con el mismo estado.json el mismo día: debe usar otro nombre de copia.
  const base2 = abrir('otra.db');
  const segunda = migrarEstadoJson(base2, rutaEstado);
  assert.strictEqual(segunda.migrado, true);
  assert.notStrictEqual(segunda.copia, primera.copia);
  assert.ok(fs.existsSync(segunda.copia));
});

test('normaliza ids que faltan y reemplaza listas completas', t => {
  const { abrir } = entorno(t);
  const base = abrir();

  base.guardarJornadas([
    { numero: 1, partidos: [] },
    { numero: 2, partidos: [] }
  ]);
  const ids = base.leerJornadas().jornadas.map(j => j.id);
  assert.deepStrictEqual(ids, ['jornada-1', 'jornada-2']);

  assert.throws(() => base.guardarJornadas({ no: 'lista' }), TypeError);
  assert.throws(() => base.guardarQuinielas('no', USUARIO_LOCAL), TypeError);
  assert.throws(() => base.guardarJornadas(new Array(5001).fill({})), RangeError);

  // Después de un error, los datos anteriores siguen enteros.
  assert.strictEqual(base.leerJornadas().jornadas.length, 2);
});
