/* Tests de la capa externa de Fase 2. */
const test = require('node:test');
const assert = require('node:assert');
const F2 = require('../js/fase2.js');

function partidos() {
  return [
    { local: 'Málaga', visitante: 'R. Santander' },
    { local: 'Osasuna', visitante: 'Athletic' },
    { local: 'Valencia', visitante: 'Real Madrid' },
    { local: 'Elche', visitante: 'Betis' },
    { local: 'R. Sociedad', visitante: 'Rayo' },
    { local: 'Celta', visitante: 'Levante' },
    { local: 'Villarreal', visitante: 'Getafe' },
    { local: 'Cádiz', visitante: 'Real Oviedo' },
    { local: 'Girona', visitante: 'Almería' },
    { local: 'Sporting Gijón', visitante: 'Valladolid' },
    { local: 'Athletic Club (F)', visitante: 'Real Madrid (F)' },
    { local: 'Edf Logroño', visitante: 'Sevilla (F)' },
    { local: 'Eibar (F)', visitante: 'R. Sociedad (F)' },
    { local: 'Tenerife (F)', visitante: 'Alavés Femenino' },
    { local: 'At. Madrid', visitante: 'Barcelona' },
    { local: 'Sobrante', visitante: 'Extra' }
  ];
}

function ficha(extra) {
  return Object.assign({
    partido: 'Málaga vs R. Santander',
    equipo: 'Málaga',
    futbolista: 'Futbolista',
    estado: 'baja',
    motivo: 'lesión',
    regreso_estimado: null,
    fuente: 'https://ejemplo.test/noticia',
    tipo_fuente: 'prensa',
    fecha_noticia: '2026-11-05',
    evidencia: null,
    verificado: false,
    confianza: 'media'
  }, extra || {});
}

test('fase 2: divide los 15 partidos en 4, 4, 4 y 3 e incluye el pleno', () => {
  const bloques = F2.bloquesDe(partidos());
  assert.strictEqual(bloques.length, 4);
  assert.deepStrictEqual(bloques.map(b => b.etiqueta), ['1-4', '5-8', '9-12', '13-15']);
  assert.deepStrictEqual(bloques.map(b => b.partidos.length), [4, 4, 4, 3]);
  assert.strictEqual(bloques[0].partidos[0].indice, 1);
  assert.strictEqual(bloques[3].partidos[2].indice, 15);
  assert.ok(bloques.some(b => b.partidos.some(p => p.local === 'At. Madrid')));
  assert.ok(!bloques.some(b => b.partidos.some(p => p.local === 'Sobrante')));
});

test('fase 2: el prompt lleva jornada, cierre, partidos del bloque y esquema JSON', () => {
  const bloque = F2.bloquesDe(partidos())[1];
  const prompt = F2.construirPrompt({
    jornada: { numero: 20 },
    bloque,
    fechaCierre: '2026-11-07T13:45',
    fechaHoy: '2026-11-08'
  });

  assert.ok(prompt.includes('JORNADA: 20'));
  assert.ok(prompt.includes('BLOQUE: 5-8'));
  assert.ok(prompt.includes('2026-11-07T13:45'));
  assert.ok(prompt.includes('5. R. Sociedad vs Rayo'));
  assert.ok(prompt.includes('8. Cádiz vs Real Oviedo'));
  assert.ok(prompt.includes('"registros"'));
  assert.ok(prompt.includes('"verificado": false'));
  assert.ok(prompt.includes('"futbolista": "Nombre Apellido"'));
  assert.ok(prompt.includes('jugadores y jugadoras'));
  assert.ok(prompt.includes('masculinos o'));
  assert.ok(prompt.includes('No hace falta que la fuente sea oficial'));
  assert.ok(!prompt.includes('Solo jugadoras'));
  assert.ok(prompt.includes('No devuelvas probabilidades'));
  assert.ok(!prompt.includes('9. Girona vs Almería'), 'no mezcla el bloque siguiente');
});

test('fase 2: el prompt pide el contexto de equipo y el porcentaje en casa o fuera', () => {
  const bloque = F2.bloquesDe(partidos())[0];
  const prompt = F2.construirPrompt({
    jornada: { numero: 20 },
    bloque,
    fechaCierre: '2026-11-07T13:45',
    fechaHoy: '2026-11-08'
  });

  assert.ok(prompt.includes('CONTEXTO DE LOS EQUIPOS'));
  assert.ok(prompt.includes('"equipos"'));
  assert.ok(prompt.includes('porcentaje_victoria'));
  assert.ok(prompt.includes('otras_competiciones'));
  assert.ok(prompt.includes('ultimo_partido'));
  assert.ok(prompt.includes('proximo_partido'));
  assert.ok(prompt.includes('"condicion": "casa"'));
  assert.ok(prompt.includes('Málaga calendario 2026-2027'));
  assert.ok(prompt.includes('Málaga resultados como local 2026-2027'));
  assert.ok(prompt.includes('en casa si es el local y fuera si es el visitante'));
  assert.ok(prompt.includes('Champions League'));
  assert.ok(prompt.includes('Europa League'));
  assert.ok(prompt.includes('Conference League'));
  assert.ok(prompt.includes('Copa de la Reina'));
  assert.ok(prompt.includes('Málaga Champions League 2026-2027'));
  assert.ok(prompt.includes('Málaga Europa League 2026-2027'));
  assert.ok(prompt.includes('Valencia (F)'));
  assert.ok(prompt.includes('campo neutral'));
  assert.ok(prompt.includes('sus partidos oficiales'));
  assert.ok(prompt.includes('los 7 días anteriores o programados en los 7 días posteriores'));
  assert.ok(prompt.includes('la fecha de cierre (2026-11-07)'));
  assert.ok(prompt.includes('Málaga rueda de prensa noviembre 2026'));
  assert.ok(prompt.includes('Málaga convocatoria noviembre 2026'));
  assert.ok(prompt.includes('fuente_calendario'));
  assert.ok(prompt.includes('No valen previas del partido'));
  assert.ok(prompt.includes('misma URL'));
});

test('fase 2: avisa de fechas raras y porcentajes que no cuadran en el contexto', () => {
  const bloque = F2.bloquesDe(partidos())[0];
  const r = F2.analizarRespuesta(JSON.stringify({
    jornada: 20,
    registros: [],
    equipos: [{
      partido: 'Málaga vs R. Santander',
      equipo: 'Málaga',
      porcentaje_victoria: 90,
      victorias: 4,
      partidos: 10,
      otras_competiciones: [
        { competicion: 'Champions League', ultimo_partido: '03/11/2026', proximo_partido: '2026-12-02' }
      ],
      fuente: 'https://ejemplo.test/calendario',
      tipo_fuente: 'prensa',
      fecha_noticia: '2026-11-09',
      confianza: 'media'
    }]
  }), bloque, { jornada: 20, fechaCierre: '2026-11-07T13:45' });

  assert.strictEqual(r.equipos.length, 1);
  assert.strictEqual(r.equipos[0].porcentaje_victoria, 40);
  assert.deepStrictEqual(r.equipos[0].otras_competiciones, [
    { competicion: 'Champions League', ultimo_partido: null, proximo_partido: '2026-12-02' }
  ]);
  assert.ok(r.avisos.some(a => /no coincide con 4 de 10/.test(a)));
  assert.ok(r.avisos.some(a => /no tiene formato ISO/.test(a)));
  assert.ok(r.avisos.some(a => /posterior al cierre/.test(a)));
});

test('fase 2: el prompt sin cierre no inventa una fecha', () => {
  const bloque = F2.bloquesDe(partidos())[0];
  const prompt = F2.construirPrompt({
    jornada: { numero: 20 },
    bloque,
    fechaCierre: '',
    fechaHoy: '2026-11-08'
  });
  assert.ok(prompt.includes('no indicada'));
  assert.ok(prompt.includes('"fecha_cierre": null'));
});

test('fase 2: el prompt usa el año y la temporada reales, no 2026 fijo', () => {
  const bloque = F2.bloquesDe(partidos())[0];
  const prompt = F2.construirPrompt({
    jornada: { numero: 25 },
    bloque,
    fechaCierre: '2027-01-09T17:00',
    fechaHoy: '2027-01-05'
  });

  assert.ok(prompt.includes('TEMPORADA EN CURSO: 2026-2027'));
  assert.ok(prompt.includes('lesiones enero 2027'));
  assert.ok(prompt.includes('sanciones jornada 25 2027'));
  assert.ok(prompt.includes('"fecha_noticia": "2027-01-05"'));
  assert.ok(!prompt.includes('sanciones 25 2026'));
  assert.ok(prompt.includes('anterior al cierre (2027-01-09)'));
  assert.ok(prompt.includes('Debe ser anterior al cierre'));
});

test('fase 2: sin cierre, la regla de fecha habla de hoy', () => {
  const bloque = F2.bloquesDe(partidos())[0];
  const prompt = F2.construirPrompt({
    jornada: { numero: 25 },
    bloque,
    fechaCierre: '',
    fechaHoy: '2027-01-05'
  });

  assert.ok(prompt.includes('anterior a hoy (2027-01-05)'));
  assert.ok(!prompt.includes('anterior al cierre'));
  assert.ok(prompt.includes('Debe ser anterior a hoy'));
  assert.ok(prompt.includes('toma la fecha de hoy (2027-01-05) como referencia'));
});

test('fase 2: valida el JSON, cuenta fichas y detecta candidatos', () => {
  const bloque = F2.bloquesDe(partidos())[0];
  const respuesta = JSON.stringify({
    jornada: 20,
    bloque: '1-4',
    fecha_cierre: '2026-11-07T13:45',
    registros: [
      {
        partido: 'Málaga vs R. Santander',
        equipo: 'Málaga',
        futbolista: 'Futbolista Uno',
        estado: 'duda',
        motivo: 'molestias',
        regreso_estimado: null,
        fuente: 'https://ejemplo.test/noticia',
        tipo_fuente: 'prensa',
        fecha_noticia: '2026-11-05',
        evidencia: null,
        verificado: false,
        confianza: 'media'
      },
      {
        partido: 'Osasuna vs Athletic',
        equipo: 'Athletic',
        futbolista: 'Futbolista Dos',
        estado: 'baja',
        motivo: 'lesión',
        regreso_estimado: '2026-12-01',
        fuente: 'https://ejemplo.test/otra',
        tipo_fuente: 'oficial',
        fecha_noticia: '2026-11-04',
        evidencia: 'No estará disponible.',
        verificado: true,
        confianza: 'alta'
      }
    ],
    avisos: []
  });

  const r = F2.analizarRespuesta(respuesta, bloque, { jornada: 20, fechaCierre: '2026-11-07T13:45' });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.resumen.recibidos, 2);
  assert.strictEqual(r.resumen.validos, 2);
  assert.strictEqual(r.resumen.verificados, 1);
  assert.strictEqual(r.resumen.candidatos, 1);
  assert.strictEqual(r.resumen.estados.duda, 1);
  assert.strictEqual(r.resumen.estados.baja, 1);
  assert.strictEqual(r.registros[0].partido, 'Málaga vs R. Santander');
  assert.strictEqual(r.registros[0].futbolista, 'Futbolista Uno');
  assert.strictEqual(r.registros[1].equipo, 'Athletic');
});

test('fase 2: rechaza JSON inválido, jornada equivocada y registros de otro partido', () => {
  const bloque = F2.bloquesDe(partidos())[0];

  const roto = F2.analizarRespuesta('{ no es json }', bloque, { jornada: 20 });
  assert.strictEqual(roto.ok, false);
  assert.ok(/JSON no válido/.test(roto.error));

  const otraJornada = F2.analizarRespuesta(JSON.stringify({
    jornada: 19, registros: []
  }), bloque, { jornada: 20 });
  assert.strictEqual(otraJornada.ok, false);
  assert.ok(/jornada 19/.test(otraJornada.error));

  const malPartido = F2.analizarRespuesta(JSON.stringify({
    jornada: 20,
    registros: [{
      partido: 'Tenerife (F) vs Alavés Femenino',
      equipo: 'Tenerife (F)',
      futbolista: 'Futbolista',
      estado: 'baja',
      motivo: 'lesión',
      fuente: 'https://ejemplo.test/x',
      tipo_fuente: 'prensa',
      fecha_noticia: '2026-11-05',
      verificado: false,
      confianza: 'media'
    }]
  }), bloque, { jornada: 20 });

  assert.strictEqual(malPartido.ok, true);
  assert.strictEqual(malPartido.resumen.validos, 0);
  assert.strictEqual(malPartido.resumen.errores, 1);
  assert.ok(/no está en este bloque/.test(malPartido.errores[0]));
});

test('fase 2: deduplica y acepta comillas tipográficas o bloques de código', () => {
  const bloque = F2.bloquesDe(partidos())[0];
  const base = {
    jornada: 20,
    bloque: '1-4',
    registros: [{
      partido: 'Elche vs Betis',
      equipo: 'Elche',
      futbolista: 'Futbolista',
      estado: 'sancionada',
      motivo: 'sanción',
      fuente: 'https://ejemplo.test/sancion',
      tipo_fuente: 'oficial',
      fecha_noticia: '2026-11-06',
      evidencia: 'Cumple sanción.',
      verificado: true,
      confianza: 'alta'
    }]
  };
  const conDuplicado = { ...base, registros: [...base.registros, ...base.registros] };
  const r = F2.analizarRespuesta(JSON.stringify(conDuplicado), bloque, { jornada: 20 });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.resumen.validos, 1);
  assert.strictEqual(r.resumen.duplicados, 1);

  const conComillas = JSON.stringify(base).replace(/"/g, '“');
  const r2 = F2.analizarRespuesta(conComillas, bloque, { jornada: 20 });
  assert.strictEqual(r2.ok, true);
  assert.strictEqual(r2.normalizado, true);

  const conCerca = '```json\n' + JSON.stringify(base) + '\n```';
  const r3 = F2.analizarRespuesta(conCerca, bloque, { jornada: 20 });
  assert.strictEqual(r3.ok, true);
  assert.strictEqual(r3.resumen.validos, 1);
});

test('fase 2: acepta estados con género y partidos escritos de otra forma', () => {
  const bloque = F2.bloquesDe(partidos())[0];
  const respuesta = {
    jornada: 20,
    registros: [
      ficha({ partido: 'Málaga - R. Santander', equipo: 'Málaga', futbolista: 'Uno', estado: 'sancionado' }),
      ficha({ partido: 'Osasuna vs Athletic', equipo: 'Athletic', futbolista: 'Dos', estado: 'convocado' }),
      ficha({ partido: 'Valencia vs Real Madrid', equipo: 'Valencia', futbolista: 'Tres', estado: 'lesionada' })
    ]
  };

  const r = F2.analizarRespuesta(JSON.stringify(respuesta), bloque, { jornada: 20 });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.resumen.validos, 3);
  assert.strictEqual(r.resumen.errores, 0);
  assert.deepStrictEqual(r.registros.map(x => x.estado), ['sancionada', 'seleccion', 'baja']);
  assert.strictEqual(r.registros[0].partido, 'Málaga vs R. Santander');
});

test('fase 2: acepta JSON con texto alrededor', () => {
  const bloque = F2.bloquesDe(partidos())[0];
  const texto = 'Aquí tienes el JSON:\n' +
    JSON.stringify({ jornada: 20, registros: [ficha()] }) +
    '\nEspero que sirva.';

  const r = F2.analizarRespuesta(texto, bloque, { jornada: 20 });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.resumen.validos, 1);
});

test('fase 2: verificada exige cita y fuente oficial o del club', () => {
  const bloque = F2.bloquesDe(partidos())[0];
  const casos = [
    ficha({ futbolista: 'Uno', verificado: true, evidencia: null, tipo_fuente: 'oficial' }),
    ficha({ partido: 'Elche vs Betis', equipo: 'Elche', futbolista: 'Dos', verificado: true, evidencia: 'Texto', tipo_fuente: 'prensa' })
  ];

  const r = F2.analizarRespuesta(JSON.stringify({ jornada: 20, registros: casos }), bloque, { jornada: 20 });
  assert.strictEqual(r.resumen.validos, 2);
  assert.strictEqual(r.resumen.verificados, 0);
  assert.strictEqual(r.resumen.candidatos, 2);
  assert.ok(r.avisos.some(a => /sin cita literal/.test(a)));
  assert.ok(r.avisos.some(a => /oficial o del club/.test(a)));

  const buena = F2.analizarRespuesta(JSON.stringify({
    jornada: 20,
    registros: [ficha({ verificado: 'true', evidencia: 'Texto literal', tipo_fuente: 'club' })]
  }), bloque, { jornada: 20 });
  assert.strictEqual(buena.resumen.verificados, 1);
});

test('fase 2: valida el contexto de los equipos y calcula la condición', () => {
  const bloque = F2.bloquesDe(partidos())[0];
  const respuesta = {
    jornada: 20,
    registros: [],
    equipos: [
      {
        partido: 'Málaga vs R. Santander',
        equipo: 'Málaga',
        condicion: 'fuera',
        porcentaje_victoria: 62,
        victorias: 8,
        partidos: 13,
        otras_competiciones: [
          { competicion: 'Copa del Rey', ultimo_partido: '2026-11-03', proximo_partido: null }
        ],
        fuente: 'https://ejemplo.test/calendario',
        tipo_fuente: 'prensa',
        fecha_noticia: '2026-11-06',
        confianza: 'media'
      },
      {
        partido: 'Málaga - R. Santander',
        equipo: 'R. Santander',
        victorias: 2,
        partidos: 10,
        otras_competiciones: []
      },
      { partido: 'Osasuna vs Athletic', equipo: 'Sevilla', porcentaje_victoria: 50 },
      { partido: 'Málaga vs R. Santander', equipo: 'Málaga', porcentaje_victoria: 10 }
    ],
    avisos: []
  };

  const r = F2.analizarRespuesta(JSON.stringify(respuesta), bloque, { jornada: 20 });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.resumen.validos, 0);
  assert.strictEqual(r.equipos.length, 2);
  assert.strictEqual(r.resumen.infoEquipos, 2);
  assert.strictEqual(r.equipos[0].equipo, 'Málaga');
  assert.strictEqual(r.equipos[0].condicion, 'casa');
  assert.strictEqual(r.equipos[0].porcentaje_victoria, 62);
  assert.deepStrictEqual(r.equipos[0].otras_competiciones, [
    { competicion: 'Copa del Rey', ultimo_partido: '2026-11-03', proximo_partido: null }
  ]);
  assert.strictEqual(r.equipos[1].condicion, 'fuera');
  assert.strictEqual(r.equipos[1].porcentaje_victoria, 20);
  assert.strictEqual(r.equipos[1].fuente, '');
  assert.ok(r.avisos.some(a => /no es uno de los equipos/.test(a)));
  assert.ok(r.avisos.some(a => /está duplicado/.test(a)));
  assert.ok(r.avisos.some(a => /no trae una URL real/.test(a)));
});

test('fase 2: el contexto lleva fuente propia por equipo y calendario aparte', () => {
  const bloque = F2.bloquesDe(partidos())[0];
  const r = F2.analizarRespuesta(JSON.stringify({
    jornada: 20,
    registros: [],
    equipos: [
      {
        partido: 'Málaga vs R. Santander',
        equipo: 'Málaga',
        porcentaje_victoria: 50,
        victorias: 5,
        partidos: 10,
        otras_competiciones: [],
        fuente: 'https://ejemplo.test/malaga',
        fuente_calendario: 'https://ejemplo.test/calendario-malaga'
      },
      {
        partido: 'Málaga vs R. Santander',
        equipo: 'R. Santander',
        porcentaje_victoria: 40,
        victorias: 4,
        partidos: 10,
        otras_competiciones: [],
        fuente: 'https://ejemplo.test/malaga',
        fuente_calendario: 'no es una url'
      }
    ]
  }), bloque, { jornada: 20 });

  assert.strictEqual(r.equipos[0].fuente, 'https://ejemplo.test/malaga');
  assert.strictEqual(r.equipos[0].fuente_calendario, 'https://ejemplo.test/calendario-malaga');
  assert.strictEqual(r.equipos[1].fuente_calendario, '');
  assert.ok(r.avisos.some(a => /fuente_calendario/.test(a)));
  assert.ok(r.avisos.some(a => /misma URL/.test(a)));

  const bien = F2.analizarRespuesta(JSON.stringify({
    jornada: 20,
    registros: [],
    equipos: [
      { partido: 'Málaga vs R. Santander', equipo: 'Málaga', porcentaje_victoria: 50, victorias: 5, partidos: 10, otras_competiciones: [], fuente: 'https://ejemplo.test/malaga' },
      { partido: 'Málaga vs R. Santander', equipo: 'R. Santander', porcentaje_victoria: 40, victorias: 4, partidos: 10, otras_competiciones: [], fuente: 'https://ejemplo.test/santander' }
    ]
  }), bloque, { jornada: 20 });
  assert.ok(!bien.avisos.some(a => /misma URL/.test(a)));
});

test('fase 2: sin lista equipos la respuesta sigue siendo válida', () => {
  const bloque = F2.bloquesDe(partidos())[0];
  const r = F2.analizarRespuesta(JSON.stringify({ jornada: 20, registros: [ficha()] }), bloque, { jornada: 20 });
  assert.strictEqual(r.ok, true);
  assert.deepStrictEqual(r.equipos, []);
  assert.strictEqual(r.resumen.infoEquipos, 0);
});

test('fase 2: avisa si la ficha no trae fecha de noticia', () => {
  const bloque = F2.bloquesDe(partidos())[0];
  const r = F2.analizarRespuesta(JSON.stringify({
    jornada: 20,
    registros: [ficha({ fecha_noticia: null })]
  }), bloque, { jornada: 20 });

  assert.strictEqual(r.resumen.validos, 1);
  assert.ok(r.avisos.some(a => /falta la fecha de la noticia/.test(a)));
});

test('fase 2: detecta duplicados aunque el partido se escriba distinto', () => {
  const bloque = F2.bloquesDe(partidos())[0];
  const r = F2.analizarRespuesta(JSON.stringify({
    jornada: 20,
    registros: [
      ficha({ partido: 'Málaga vs R. Santander', futbolista: 'Uno' }),
      ficha({ partido: 'Málaga - R. Santander', futbolista: 'Uno' })
    ]
  }), bloque, { jornada: 20 });

  assert.strictEqual(r.resumen.validos, 1);
  assert.strictEqual(r.resumen.duplicados, 1);
});

test('fase 2: avisa cuando dos partidos encajan en el texto', () => {
  const bloque = F2.bloquesDe([
    { local: 'Sevilla', visitante: 'Valencia' },
    { local: 'Sevilla (F)', visitante: 'Valencia (F)' }
  ])[0];

  const r = F2.analizarRespuesta(JSON.stringify({
    jornada: 20,
    registros: [ficha({
      partido: 'Sevilla (F) vs Valencia (F)',
      equipo: 'Sevilla (F)',
      futbolista: 'Uno'
    })]
  }), bloque, { jornada: 20 });

  assert.strictEqual(r.resumen.validos, 1);
  assert.strictEqual(r.registros[0].partido, 'Sevilla (F) vs Valencia (F)');
  assert.ok(r.avisos.some(a => /encaja en varios partidos/.test(a)));
});
