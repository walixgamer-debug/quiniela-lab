/* Tests del motor de análisis (node --test tests/). */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const A = require('../js/analisis.js');

/* ------------------------------------------------------------------ */
/* Utilidades de prueba                                                */
/* ------------------------------------------------------------------ */

// 15 partidos con equipos estables: Eq1 vs Eq16, Eq2 vs Eq17, ...
function jornada(numero, fecha, resultados) {
  const partidos = [];
  for (let i = 0; i < 15; i++) {
    partidos.push({
      local: 'Eq' + (i + 1),
      visitante: 'Eq' + (i + 16),
      signo: resultados[i],
      golesLocal: resultados[i] === '1' ? 2 : resultados[i] === 'X' ? 1 : 0,
      golesVisitante: resultados[i] === '2' ? 2 : resultados[i] === 'X' ? 1 : 0
    });
  }
  return { id: 'j' + numero, numero, fecha, partidos };
}

function todos(signo) {
  return new Array(15).fill(signo);
}

// Jornada con equipos; `conResultados` deja el resto sin signo (en juego o futura).
function jornadaPendiente(numero, conResultados = 0) {
  const base = jornada(numero, '', todos('1'));
  base.partidos = base.partidos.map((m, i) => (i < conResultados
    ? m
    : { local: m.local, visitante: m.visitante }));
  return base;
}

/* ------------------------------------------------------------------ */
test('las probabilidades suman 1 y el local es favorito si está igualado', () => {
  const p = A.probabilidades(1500, 1500);
  assert.ok(Math.abs(p.p1 + p.pX + p.p2 - 1) < 1e-9, 'suma 1');
  assert.ok(p.p1 > p.p2, 'la ventaja de campo da más probabilidad al local');
  const favorito = A.signoProbable(p);
  assert.strictEqual(favorito.signo, '1');

  const fuerte = A.probabilidades(1800, 1400);
  assert.ok(fuerte.p1 > 0.7, 'un equipo muy superior gana casi siempre');
  const debil = A.probabilidades(1400, 1800);
  assert.ok(debil.p2 > 0.5, 'el visitante fuerte también domina');
});

test('las probabilidades siguen sumando 1 en los extremos', () => {
  for (const [local, visitante] of [[3000, 1000], [1000, 3000], [2000, 1000], [800, 2200]]) {
    const p = A.probabilidades(local, visitante);
    assert.ok(Math.abs(p.p1 + p.pX + p.p2 - 1) < 1e-12, `${local} vs ${visitante} suma 1`);
  }
});

test('rango de sincronización: de la jornada 1 a la próxima por jugar', () => {
  const jugadas = [
    jornada(1, '2026-09-01', todos('1')),
    jornada(2, '2026-09-08', todos('X')),
    jornada(3, '2026-09-15', todos('2'))
  ];

  assert.deepStrictEqual(A.rangoSincronizacion([]),
    { desde: 1, hasta: 1, proxima: null, motivo: 'sinDatos' });

  // Todas completas: la siguiente que toca jugar.
  assert.deepStrictEqual(A.rangoSincronizacion(jugadas),
    { desde: 1, hasta: 4, proxima: 4, motivo: 'siguiente' });

  // La próxima ya está cargada sin resultados.
  assert.deepStrictEqual(A.rangoSincronizacion(jugadas.concat([jornadaPendiente(6)])),
    { desde: 1, hasta: 6, proxima: 6, motivo: 'pendiente' });

  // Jornada a medio jugar: es la que se está jugando.
  assert.deepStrictEqual(A.rangoSincronizacion(jugadas.concat([jornadaPendiente(5, 9)])),
    { desde: 1, hasta: 5, proxima: 5, motivo: 'pendiente' });

  // Si hay varias pendientes manda la más baja, y una jornada sin equipos se ignora.
  const vacia = { id: 'vacia', numero: 9, partidos: todos('').map(() => ({ local: '', visitante: '', signo: '' })) };
  assert.deepStrictEqual(
    A.rangoSincronizacion([jornadaPendiente(8), ...jugadas, jornadaPendiente(7), vacia]),
    { desde: 1, hasta: 7, proxima: 7, motivo: 'pendiente' });

  // El orden de llegada no cambia el resultado.
  assert.deepStrictEqual(A.rangoSincronizacion(jugadas.slice().reverse()),
    { desde: 1, hasta: 4, proxima: 4, motivo: 'siguiente' });
});

test('normalizarSignos ordena y limpia los signos', () => {
  assert.deepStrictEqual(A.normalizarSignos(['X1', '2x', '', '111', 'x']),
    ['1X', 'X2', '', '1', 'X', '', '', '', '', '', '', '', '', '', '']);
});

test('modelo: sin sorpresas cuando siempre gana el favorito', () => {
  const modelo = A.construirModelo([jornada(1, '2026-09-01', todos('1'))]);
  assert.strictEqual(modelo.resumen.partidos, 15);
  assert.strictEqual(modelo.resumen.jornadas, 1);
  assert.strictEqual(modelo.resumen.sorpresas, 0, 'el favorito local ganó en todos');
  assert.strictEqual(modelo.resumen.mediaSorpresasPorJornada, 0);
  assert.strictEqual(modelo.equipos.Eq1.pj, 1);
  assert.strictEqual(modelo.equipos.Eq1.victorias, 1);
  assert.strictEqual(modelo.equipos.Eq1.comoFavorito, 1);
  assert.strictEqual(modelo.equipos.Eq1.fallosComoFavorito, 0);
});

test('modelo: cuenta sorpresas y victorias sin favoritismo', () => {
  const modelo = A.construirModelo([jornada(1, '2026-09-01', todos('2'))]);
  assert.strictEqual(modelo.resumen.sorpresas, 15);
  assert.strictEqual(modelo.equipos.Eq16.victoriasSinFavoritismo, 1);
  const equipos = A.diagnosticarEquipos(modelo);
  const eq16 = equipos.find(e => e.nombre === 'Eq16');
  assert.strictEqual(eq16.tasaImprevisible, 1);
});

test('modelo: jornada sin resultados queda pendiente', () => {
  const pendiente = {
    id: 'jfutura', numero: 9, fecha: '2026-11-08',
    partidos: Array.from({ length: 15 }, (_, i) => ({ local: 'Eq' + (i + 1), visitante: 'Eq' + (i + 16), signo: '' }))
  };
  const modelo = A.construirModelo([jornada(1, '2026-09-01', todos('1')), pendiente]);
  assert.strictEqual(modelo.resumen.jornadas, 1);
  assert.strictEqual(modelo.resumen.jornadasPendientes, 1);
  assert.strictEqual(modelo.pendientes.jfutura.length, 15);
  const analisis = A.analizarJornadaPendiente(modelo.pendientes.jfutura, modelo);
  assert.strictEqual(analisis.length, 15);
  assert.ok(analisis[0].probs.p1 > 0, 'el local tiene probabilidad');
});

test('evaluar quiniela: pleno, fallo simple y doble', () => {
  const modelo = A.construirModelo([jornada(1, '2026-09-01', todos('1'))]);

  const perfecta = A.evaluarQuiniela({ id: 'q1', jornadaId: 'j1', signos: todos('1'), pleno: { local: 2, visitante: 0 } }, modelo);
  assert.strictEqual(perfecta.aciertos, 15);
  assert.strictEqual(perfecta.fallos, 0);
  assert.strictEqual(perfecta.columnas, 1);
  assert.strictEqual(perfecta.coste, 1.5, 'se cobra el mínimo de dos apuestas');

  const fallo = todos('1');
  fallo[4] = 'X';
  const unaMenos = A.evaluarQuiniela({ id: 'q2', jornadaId: 'j1', signos: fallo, pleno: { local: 2, visitante: 0 } }, modelo);
  assert.strictEqual(unaMenos.aciertos, 14);
  assert.strictEqual(unaMenos.fallos, 1);
  assert.strictEqual(unaMenos.detalle[4].cubierto, false);

  const dobles = todos('1');
  dobles[4] = '1X';
  const conDoble = A.evaluarQuiniela({ id: 'q3', jornadaId: 'j1', signos: dobles, pleno: { local: 2, visitante: 0 } }, modelo);
  assert.strictEqual(conDoble.aciertos, 15);
  assert.strictEqual(conDoble.columnas, 2);
  assert.ok(conDoble.detalle[4].doble);
  assert.ok(conDoble.coberturaProb > 0 && conDoble.coberturaProb <= 1);

  const triple = todos('1');
  triple[0] = '1X2';
  const conTriple = A.evaluarQuiniela({ id: 'q4', jornadaId: 'j1', signos: triple }, modelo);
  assert.strictEqual(conTriple.columnas, 3);
  assert.strictEqual(conTriple.detalle[0].q, 1);
});

test('elige 8: se guarda con la quiniela y se evalúa aparte', () => {
  const modelo = A.construirModelo([jornada(1, '2026-09-01', todos('1'))]);

  const signos = todos('1');
  signos[2] = 'X';
  const conE8 = A.evaluarQuiniela({
    id: 'q-e8', jornadaId: 'j1', signos, elige8: [1, 2, 3, 4, 5, 6, 7, 8]
  }, modelo);
  assert.ok(conE8.elige8, 'lee el Elige 8 guardado');
  assert.deepStrictEqual(conE8.elige8.indices, [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.strictEqual(conE8.elige8.aciertos, 7, 'la casilla 3 falla');
  assert.strictEqual(conE8.elige8.completo, false);
  assert.strictEqual(conE8.elige8.columnas, 1);
  assert.strictEqual(conE8.elige8.coste, 0.5);
  assert.strictEqual(conE8.coste, 0.75, 'con Elige 8 no se aplica el mínimo de dos apuestas');
  assert.strictEqual(conE8.costeTotal, 1.25, '1 simple + Elige 8');

  const conDobleE8 = A.evaluarQuiniela({
    id: 'q-e8-2', jornadaId: 'j1', signos: ['1X', ...todos('1').slice(1)], elige8: [1, 2, 3, 4, 5, 6, 7, 8]
  }, modelo);
  assert.strictEqual(conDobleE8.elige8.columnas, 2);
  assert.strictEqual(conDobleE8.elige8.coste, 1);
  assert.strictEqual(conDobleE8.costeTotal, 2.5);
});

test('pleno al 15: solo cuenta el marcador exacto', () => {
  const modelo = A.construirModelo([jornada(1, '2026-09-01', todos('1'))]);
  const base = { id: 'p', jornadaId: 'j1', signos: todos('1') };

  const exacto = A.evaluarQuiniela({ ...base, pleno: { local: 2, visitante: 0 } }, modelo);
  assert.strictEqual(exacto.aciertos, 15);
  assert.strictEqual(exacto.pleno.exacto, true);
  assert.strictEqual(exacto.columnas, 1, 'el pleno no multiplica columnas');

  const mismoSigno = A.evaluarQuiniela({ ...base, pleno: { local: 3, visitante: 1 } }, modelo);
  assert.strictEqual(mismoSigno.aciertos, 14, 'acertar el signo no da el pleno');
  assert.strictEqual(mismoSigno.pleno.exacto, false);
  assert.strictEqual(mismoSigno.pleno.aciertoSigno, true);

  const sinPleno = A.evaluarQuiniela(base, modelo);
  assert.strictEqual(sinPleno.aciertos, 14);
  assert.strictEqual(sinPleno.sinRellenar, 1, 'cuenta el pleno vacío');
});

test('pleno con M: agrupa 3 o más goles y se lee del texto', () => {
  const partidos = Array.from({ length: 15 }, (_, i) => ({
    local: 'Local' + (i + 1),
    visitante: 'Visitante' + (i + 1),
    signo: '1',
    golesLocal: i === 14 ? 4 : 2,
    golesVisitante: i === 14 ? 1 : 0
  }));
  const modelo = A.construirModelo([{ id: 'jm', numero: 1, fecha: '2026-09-01', partidos }]);
  const base = { id: 'pm', jornadaId: 'jm', signos: todos('1') };

  const conM = A.evaluarQuiniela({ ...base, pleno: { local: 'M', visitante: 1 } }, modelo);
  assert.strictEqual(conM.pleno.exacto, true, 'M-1 acierta un 4-1');
  assert.strictEqual(conM.pleno.texto, 'M-1');

  const conTres = A.evaluarQuiniela({ ...base, pleno: { local: 3, visitante: 1 } }, modelo);
  assert.strictEqual(conTres.pleno.exacto, true, 'un 3 también se juega como M');

  const conDos = A.evaluarQuiniela({ ...base, pleno: { local: 2, visitante: 1 } }, modelo);
  assert.strictEqual(conDos.pleno.exacto, false, '2 no cubre el 4');

  const leido = A.leerBoletoTexto('1 1 1 1 1 1 1 1 1 1 1 1 1 1 M-2');
  assert.deepStrictEqual(leido.pleno, { local: 3, visitante: 2 });
  assert.strictEqual(A.textoPleno(leido.pleno), 'M-2');
  assert.strictEqual(A.leerBoletoTexto('1 1 1 1 1 1 1 1 1 1 1 1 1 1 4-1').pleno.local, 3,
    'cualquier goleada se guarda como M');

  const marcador = A.marcadorProbable('Local15', 'Visitante15', modelo);
  const pM1 = A.probabilidadPleno(marcador, { local: 'M', visitante: 1 });
  const suma = [3, 4, 5, 6].reduce((acc, gl) => acc + marcador.matriz[gl][1], 0);
  assert.ok(Math.abs(pM1 - suma) < 1e-12, 'la M suma los marcadores de 3 o más goles');
  assert.ok(marcador.mejorBoleto && marcador.mejorBoleto.prob >= marcador.mejor.prob - 1e-12,
    'la mejor casilla del boleto no es peor que el mejor marcador exacto');
});

test('marcador probable: el pleno pide un resultado, no un signo', () => {
  const modelo = A.construirModelo([jornada(1, '2026-09-01', todos('1'))]);
  const m = A.marcadorProbable('Eq1', 'Eq16', modelo);
  assert.ok(m.matriz[1][0] > 0, 'hay probabilidad para 1-0');
  const suma = m.matriz.reduce((acc, fila) => acc + fila.reduce((a, b) => a + b, 0), 0);
  assert.ok(Math.abs(suma - 1) < 1e-9, 'la matriz de marcadores suma 1');
  assert.ok(m.mejor.prob > 0.05 && m.mejor.prob < 0.5, 'el marcador más probable no es una certeza');
});

test('diagnóstico: detecta que no se cubre el empate', () => {
  // Jornada con 8 empates y 7 victorias locales.
  const signos = ['X', 'X', 'X', 'X', 'X', 'X', 'X', 'X', '1', '1', '1', '1', '1', '1', '1'];
  const modelo = A.construirModelo([jornada(1, '2026-09-01', signos)]);
  const ev = A.evaluarQuiniela({ id: 'q', jornadaId: 'j1', signos: todos('1') }, modelo);
  const diag = A.diagnosticoGlobal([ev]);
  assert.ok(diag, 'hay diagnóstico');
  assert.strictEqual(diag.cubiertos, 6, 'el pleno no entra en el diagnóstico de signos');
  assert.strictEqual(diag.total, 14, 'el diagnóstico de signos cubre las casillas 1-14');
  assert.ok(diag.frecuencia.X > 0.5);
  assert.ok(diag.elecciones.X < 0.05);
  const ids = diag.debilidades.map(d => d.id);
  assert.ok(ids.includes('empates'), 'detecta el empate infravalorado: ' + ids.join(','));
  assert.ok(diag.titular !== null);
});

test('diagnóstico: las casillas vacías cuentan como fallo y no inflan la cobertura', () => {
  const diag = A.diagnosticoGlobal([{
    detalle: [
      { indice: 1, elegidos: '1', cubierto: true, signo: '1', esPleno: false, probSignoProbable: 0.6, esSorpresa: false },
      { indice: 2, elegidos: '', cubierto: false, signo: 'X', esPleno: false, probSignoProbable: 0.5, esSorpresa: false }
    ],
    pleno: null
  }]);

  assert.strictEqual(diag.total, 2, 'la casilla vacía también es un partido evaluado');
  assert.strictEqual(diag.cubiertos, 1);
  assert.strictEqual(diag.cobertura, 0.5);
  assert.strictEqual(diag.porResultado['1'].n, 1);
  assert.strictEqual(diag.porResultado.X.n, 1, 'el resultado real de la vacía no desaparece');
  assert.strictEqual(diag.porResultado.X.cubiertos, 0);
  assert.strictEqual(diag.porPosicion[1].fallos, 1);
});

test('perfil de equipos: veredicto y mitigación con nombres propios', () => {
  // Tres jornadas donde el favorito local no gana nunca (empates).
  const modelo = A.construirModelo([1, 2, 3].map(n => jornada(n, '2026-09-0' + n, todos('X'))));
  const equipos = A.diagnosticarEquipos(modelo);
  const perfil = A.perfilEquipos(equipos);

  assert.ok(perfil.problematicos.length >= 3, 'hay equipos señalados');
  const eq1 = perfil.problematicos.find(e => e.nombre === 'Eq1');
  assert.strictEqual(eq1.veredicto, 'problematico');
  assert.strictEqual(eq1.fallos, 3);
  assert.strictEqual(eq1.comoFavorito, 3);
  assert.ok(/No lo pongas fijo/.test(eq1.mitigacion), 'aconseja no usarlo como fijo');
  assert.strictEqual(perfil.fiables.length, 0);
  assert.ok(perfil.todos.some(e => e.veredicto === 'sin-datos'), 'los que no fueron favoritos no se juzgan');

  // Ranking y extremos: aquí nadie acierta como favorito.
  assert.strictEqual(perfil.ranking.length, perfil.problematicos.length);
  assert.strictEqual(perfil.ranking[0].puesto, 1);
  assert.strictEqual(perfil.extremos.masFalla.nombre, 'Eq1');
  assert.strictEqual(perfil.extremos.nuncaAcierta.length, 15, 'los 15 favoritos fallaron siempre');
  assert.ok(perfil.extremos.nuncaAcierta.some(e => e.nombre === 'Eq1'));
  assert.strictEqual(perfil.extremos.nuncaFalla.length, 0);
  assert.strictEqual(perfil.extremos.menosFalla.tasaFallo, 1);
  assert.strictEqual(eq1.etiqueta, 'Nunca acierta');
});

test('ranking como favorito: los que nunca fallan salen con su etiqueta', () => {
  const modelo = A.construirModelo([1, 2, 3].map(n => jornada(n, '2026-09-0' + n, todos('1'))));
  const perfil = A.perfilEquipos(A.diagnosticarEquipos(modelo));

  assert.strictEqual(perfil.extremos.nuncaFalla.length, 15, 'los 15 favoritos acertaron siempre');
  assert.ok(perfil.extremos.nuncaFalla.some(e => e.nombre === 'Eq1'));
  assert.strictEqual(perfil.extremos.nuncaAcierta.length, 0);
  assert.strictEqual(perfil.extremos.masFalla.tasaFallo, 0);
  assert.strictEqual(perfil.extremos.menosFalla.nombre, 'Eq1');
  assert.ok(perfil.ranking.every(e => e.etiqueta === 'Nunca falla'));
  assert.strictEqual(perfil.ranking[0].puesto, 1);
});

test('consejo: marca el fijo que no cubre el modelo y propone el boleto corregido', () => {
  const modelo = A.construirModelo([
    jornada(1, '2026-09-01', todos('1')),
    jornada(2, '2026-09-08', todos('1')),
    jornada(3, '2026-09-15', todos('1')),
    jornada(4, '2026-09-22', todos(''))
  ]);
  const partidos = A.analizarJornadaPendiente(modelo.pendientes.j4, modelo);
  const equipos = A.diagnosticarEquipos(modelo);
  const signos = todos('1');
  signos[0] = '2';
  signos[1] = '';
  const mejorPleno = partidos[14].marcador.mejor;

  const consejo = A.aconsejarQuiniela(partidos, signos,
    { local: mejorPleno.local, visitante: mejorPleno.visitante }, { equipos });

  assert.ok(consejo, 'devuelve consejo');
  assert.strictEqual(consejo.casillas.length, 15);
  assert.strictEqual(consejo.casillas[0].nivel, 'mal');
  assert.strictEqual(consejo.casillas[0].cubierto, false);
  assert.ok(/Mételo en 1/.test(consejo.casillas[0].sugerencia), consejo.casillas[0].sugerencia);
  assert.strictEqual(consejo.casillas[1].nivel, 'mal');
  assert.ok(/vacía/.test(consejo.casillas[1].motivos[0]));
  assert.strictEqual(consejo.casillas[2].nivel, 'bien', 'un favorito fiable y cubierto no es riesgo');
  assert.strictEqual(consejo.casillas[14].nivel, 'bien', 'el pleno más probable está bien');
  assert.ok(consejo.resumen.mal >= 2);
  assert.strictEqual(consejo.resumen.columnas, 1);
  assert.strictEqual(consejo.alternativa.signos[0], '1');
  assert.strictEqual(consejo.alternativa.signos[1], '1');
  assert.ok(consejo.alternativa.aciertosEsperados > consejo.resumen.aciertosEsperados,
    'corregir sube los aciertos esperados');
  assert.ok(consejo.correcciones.length >= 2);
});

test('consejo: un signo cercano al del modelo sale como aviso, no como error', () => {
  const partidos = Array.from({ length: 15 }, (_, i) => ({
    indice: i + 1,
    local: 'Local ' + (i + 1),
    visitante: 'Visitante ' + (i + 1),
    probs: i === 0 ? { p1: 0.35, pX: 0.3, p2: 0.35 } : { p1: 0.6, pX: 0.2, p2: 0.2 }
  }));
  const signos = new Array(14).fill('1');
  signos[0] = 'X';

  const consejo = A.aconsejarQuiniela(partidos, signos, null, {});
  const primera = consejo.casillas[0];

  assert.strictEqual(primera.nivel, 'aviso');
  assert.ok(/igualado/i.test(primera.sugerencia), primera.sugerencia);
  assert.strictEqual(primera.abierto, true, 'es un fijo en un partido igualado');
  assert.strictEqual(consejo.resumen.avisos, 1);
  assert.strictEqual(consejo.resumen.mal, 1, 'solo el pleno vacío queda como fallo');
});

test('consejo: la X en un partido abierto se dobla, no se borra', () => {
  const partidos = Array.from({ length: 15 }, (_, i) => ({
    indice: i + 1,
    local: 'Local ' + (i + 1),
    visitante: 'Visitante ' + (i + 1),
    probs: i === 0
      ? { p1: 0.41, pX: 0.32, p2: 0.27 }   // X es el segundo signo
      : (i === 1
        ? { p1: 0.41, pX: 0.28, p2: 0.31 } // X es el tercero, a 3 puntos
        : { p1: 0.6, pX: 0.25, p2: 0.15 })
  }));
  const signos = new Array(14).fill('1');
  signos[0] = 'X';
  signos[1] = 'X';

  const consejo = A.aconsejarQuiniela(partidos, signos, null, {});
  const primera = consejo.casillas[0];

  assert.strictEqual(primera.esSegundoSigno, true);
  assert.strictEqual(primera.nivel, 'arriesgado', 'una X del segundo signo no es un fallo contra el modelo');
  assert.ok(/segundo signo/.test(primera.motivos.join(' ')), primera.motivos.join(' | '));
  assert.ok(/1X/.test(primera.sugerencia) && /sin renunciar al empate/.test(primera.sugerencia), primera.sugerencia);

  const tercera = consejo.casillas[1];
  assert.strictEqual(tercera.esSegundoSigno, false);
  assert.strictEqual(tercera.xCompetitiva, true, 'la X a tres puntos del segundo también cuenta');
  assert.strictEqual(tercera.nivel, 'arriesgado');
  assert.ok(/alternativa real/.test(tercera.motivos.join(' ')), tercera.motivos.join(' | '));

  [1, 2].forEach(indice => {
    const correccion = consejo.correcciones.find(c => c.indice === indice);
    assert.strictEqual(correccion.a, '1X', 'añade el favorito sin quitar la X');
    assert.strictEqual(correccion.columnasExtra, 1);
  });
  assert.strictEqual(consejo.alternativa.signos[0], 'X', 'el boleto corregido conserva la X');
  assert.strictEqual(consejo.alternativa.signos[1], 'X');
  assert.strictEqual(consejo.alternativa.columnas, 1, 'no convierte el boleto en un sistema caro');
});

test('consejo: el partido abierto depende del partido y un doble cubre el riesgo', () => {
  const base = (p1, pX, p2, i) => ({
    indice: i, local: `Local${i}`, visitante: `Visitante${i}`,
    probs: { p1, pX, p2 }, signoProbable: '1'
  });
  const partidos = [base(0.6, 0.2, 0.2, 1), base(0.4, 0.35, 0.25, 2)];
  for (let i = 3; i <= 14; i++) partidos.push(base(0.5, 0.3, 0.2, i));
  const signos = ['2', '2', ...new Array(12).fill('1')];

  const abiertos = A.aconsejarQuiniela(partidos, signos, null, {});
  assert.strictEqual(abiertos.casillas[0].esAbierto, false);
  assert.strictEqual(abiertos.casillas[0].abierto, false, 'un favorito al 60% no es un partido abierto');
  assert.strictEqual(abiertos.casillas[0].nivel, 'mal');
  assert.ok(!/Partido abierto/.test(abiertos.casillas[0].motivos.join(' ')));
  assert.strictEqual(abiertos.casillas[1].esAbierto, true);
  assert.strictEqual(abiertos.casillas[1].abierto, true);
  assert.ok(/Partido abierto/.test(abiertos.casillas[1].motivos.join(' ')));
  assert.strictEqual(abiertos.resumen.abiertos, 1);

  const modelo = A.construirModelo([1, 2, 3].map(n => jornada(n, '2026-09-0' + n, todos('X'))));
  const pendiente = A.analizarJornadaPendiente(jornada(4, '2026-09-10', todos('')).partidos, modelo);
  const conDoble = A.aconsejarQuiniela(pendiente, todos('1X'), null, { equipos: A.diagnosticarEquipos(modelo) });
  assert.strictEqual(conDoble.casillas[0].nivel, 'bien', 'el doble cubre al favorito que falla');
  assert.ok(/lo cubre/.test(conDoble.casillas[0].motivos.join(' ')), 'lo explica');
  assert.strictEqual(conDoble.resumen.arriesgado, 0);
});

test('consejo: avisa del equipo que nunca acierta, de tu historial y del pleno en M', () => {
  const modelo = A.construirModelo([
    jornada(1, '2026-09-01', todos('X')),
    jornada(2, '2026-09-08', todos('X')),
    jornada(3, '2026-09-15', todos('X')),
    jornada(4, '2026-09-22', todos(''))
  ]);
  const partidos = A.analizarJornadaPendiente(modelo.pendientes.j4, modelo);
  const equipos = A.diagnosticarEquipos(modelo);
  const consejo = A.aconsejarQuiniela(partidos, todos('1'), { local: 9, visitante: 9 }, {
    equipos,
    historial: { Eq1: { veces: 2, aciertos: 0 } }
  });

  const primera = consejo.casillas[0];
  assert.strictEqual(primera.nivel, 'arriesgado');
  assert.ok(primera.motivos.some(m => /^Datos de la liga: Eq1 fue favorito en 3 partidos y no ganó ninguno/.test(m)), primera.motivos.join(' | '));
  assert.ok(primera.motivos.some(m => /^En tus quinielas: 0 de 2/.test(m)), 'usa tu historial personal y lo separa de la liga');
  const dobleFijo = consejo.correcciones.find(c => c.indice === 1);
  assert.strictEqual(dobleFijo.a, '12', 'dobla el fijo con el segundo signo, no repite el 1');

  const pleno = consejo.casillas[14];
  assert.strictEqual(pleno.elegidos, 'M-M', '9-9 se juega como M-M');
  assert.notStrictEqual(pleno.nivel, 'bien', 'M-M no es un pleno probable');
  assert.ok(pleno.mejor && pleno.mejor.texto && pleno.sugerencia.includes(pleno.mejor.texto), pleno.sugerencia);
});

test('consejo: calcula el Elige 8 marcado, su coste y el total', () => {
  const partidos = Array.from({ length: 15 }, (_, i) => ({
    indice: i + 1,
    local: 'Local ' + (i + 1),
    visitante: 'Visitante ' + (i + 1),
    probs: i === 0 ? { p1: 0.5, pX: 0.3, p2: 0.2 } : { p1: 0.6, pX: 0.25, p2: 0.15 }
  }));
  const signos = new Array(14).fill('1');

  const conE8 = A.aconsejarQuiniela(partidos, signos, null, { elige8: '1,2,3,4,5,6,7,8' });
  assert.ok(conE8.elige8 && !conE8.elige8.error, 'lee las 8 casillas');
  assert.deepStrictEqual(conE8.elige8.indices, [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.strictEqual(conE8.elige8.columnas, 1);
  assert.strictEqual(conE8.elige8.coste, 0.5);
  assert.ok(conE8.elige8.p8 > 0 && conE8.elige8.p8 < 1);
  assert.strictEqual(conE8.resumen.coste, 0.75);
  assert.strictEqual(conE8.resumen.costeTotal, 1.25);

  const mejores = conE8.elige8.mejores;
  assert.ok(mejores, 'compara con las 8 mejores');
  assert.deepStrictEqual(mejores.indices, [2, 3, 4, 5, 6, 7, 8, 9]);
  assert.strictEqual(mejores.coinciden, 7);
  assert.strictEqual(mejores.cambios.length, 1);
  assert.strictEqual(mejores.cambios[0].sale.indice, 1);
  assert.strictEqual(mejores.cambios[0].entra.indice, 9);
  assert.ok(mejores.p8 > conE8.elige8.p8);
  assert.strictEqual(mejores.coste, 0.5);

  const conDoble = A.aconsejarQuiniela(partidos, ['1X', ...signos.slice(1)], null, { elige8: '1,2,3,4,5,6,7,8' });
  assert.strictEqual(conDoble.elige8.columnas, 2);
  assert.strictEqual(conDoble.elige8.coste, 1);
  assert.strictEqual(conDoble.resumen.coste, 1.5);
  assert.strictEqual(conDoble.resumen.costeTotal, 2.5);

  const invalido = A.aconsejarQuiniela(partidos, signos, null, { elige8: '1,2,3' });
  assert.ok(invalido.elige8.error);
  assert.strictEqual(invalido.resumen.costeTotal, invalido.resumen.coste);

  const yaMejores = A.aconsejarQuiniela(partidos, signos, null, { elige8: '2,3,4,5,6,7,8,9' });
  assert.deepStrictEqual(yaMejores.elige8.mejores.indices, [2, 3, 4, 5, 6, 7, 8, 9]);
  assert.strictEqual(yaMejores.elige8.mejores.cambios.length, 0);
  assert.strictEqual(yaMejores.elige8.mejores.coinciden, 8);

  const conVacia = A.aconsejarQuiniela(partidos, ['', ...signos.slice(1)], null, { elige8: '1,2,3,4,5,6,7,8' });
  assert.strictEqual(conVacia.elige8.sinSigno, 1);
  assert.strictEqual(conVacia.elige8.p8, 0);
  assert.deepStrictEqual(conVacia.elige8.mejores.indices, [2, 3, 4, 5, 6, 7, 8, 9]);
});

test('consejo: la ganancia del doble es la del signo que falta y el Elige 8 usa el boleto corregido', () => {
  const partidos = Array.from({ length: 15 }, (_, i) => ({
    indice: i + 1,
    local: 'Local ' + (i + 1),
    visitante: 'Visitante ' + (i + 1),
    probs: i === 0
      ? { p1: 0.45, pX: 0.2, p2: 0.35 }
      : { p1: 0.6, pX: 0.25, p2: 0.15 }
  }));
  const signos = new Array(14).fill('1');
  signos[0] = '2';
  signos[1] = '2';

  const r = A.aconsejarQuiniela(partidos, signos, null, { elige8: '1,2,3,4,5,6,7,8' });

  const doble1 = r.doblesRecomendados.find(d => d.indice === 1);
  assert.ok(doble1, 'recomienda doblar el segundo signo de un partido abierto');
  assert.strictEqual(doble1.signos, '12');
  assert.ok(Math.abs(doble1.ganancia - 0.45) < 1e-9, 'suma el 45% del favorito, no el 35% de tu 2');
  assert.ok(Math.abs(doble1.q - 0.35) < 1e-9);
  assert.ok(Math.abs(doble1.qDoble - 0.8) < 1e-9);

  assert.ok(r.elige8.corregido, 'calcula el Elige 8 con el boleto corregido');
  assert.strictEqual(r.elige8.corregido.partidos[1].signos, '1', 'corrige la casilla 2');
  assert.ok(r.elige8.corregido.p8 > r.elige8.p8, 'el boleto corregido mejora la probabilidad del 8');
  assert.deepStrictEqual(r.elige8.corregido.indices, [2, 3, 4, 5, 6, 7, 8, 9], 'el Elige 8 corregido usa las 8 casillas más probables');
  assert.ok(r.elige8.mejoraP8 > 0, 'la selección corregida mejora la P(8)');
});

test('consejo: sin aumentar presupuesto no propone dobles y mantiene el coste', () => {
  const partidos = Array.from({ length: 15 }, (_, i) => ({
    indice: i + 1,
    local: 'Local ' + (i + 1),
    visitante: 'Visitante ' + (i + 1),
    probs: i === 0
      ? { p1: 0.45, pX: 0.2, p2: 0.35 }
      : { p1: 0.6, pX: 0.25, p2: 0.15 }
  }));
  const signos = new Array(14).fill('1');
  signos[0] = '2';
  signos[1] = '2';
  const opciones = { elige8: '1,2,3,4,5,6,7,8' };

  const gastar = A.aconsejarQuiniela(partidos, signos, null, { ...opciones, presupuesto: 'aumentar' });
  const ahorro = A.aconsejarQuiniela(partidos, signos, null, { ...opciones, presupuesto: 'sin-aumentar' });

  assert.strictEqual(ahorro.presupuesto, 'sin-aumentar');
  assert.strictEqual(ahorro.dobles.length, 0, 'no propone dobles si no se aumenta el presupuesto');
  assert.strictEqual(ahorro.doblesRecomendados.length, 0);
  assert.ok(ahorro.correcciones.every(c => c.columnasExtra === 0), 'solo cambios gratuitos');
  assert.ok(ahorro.correcciones.some(c => c.indice === 2), 'mantiene la corrección clara de la casilla 2');
  assert.ok(/Mantén/.test(ahorro.casillas[0].sugerencia), ahorro.casillas[0].sugerencia);
  assert.ok(!/Dóblalo/.test(ahorro.casillas[0].sugerencia), 'no manda doblar en modo sin gastar');
  assert.ok(gastar.doblesRecomendados.some(d => d.indice === 1), 'el modo con aumento sí recomienda el doble');
  assert.strictEqual(ahorro.resumen.costeTotal, gastar.resumen.costeTotal);
  assert.strictEqual(ahorro.resumen.costeTotal, 1.25);
  assert.strictEqual(ahorro.alternativa.coste, 0.75);
});

test('plan de dobles: respeta el máximo total con el Elige 8 corregido', () => {
  const abiertos = new Set([0, 1, 2, 8]);
  const partidos = Array.from({ length: 15 }, (_, i) => ({
    indice: i + 1,
    local: 'Local ' + (i + 1),
    visitante: 'Visitante ' + (i + 1),
    probs: abiertos.has(i)
      ? { p1: 0.45, pX: 0.2, p2: 0.35 }
      : { p1: 0.6, pX: 0.25, p2: 0.15 }
  }));
  const signos = new Array(14).fill('1');
  [0, 1, 2, 8].forEach(i => { signos[i] = '2'; });
  const r = A.aconsejarQuiniela(partidos, signos, null, {
    elige8: '1,2,3,4,5,6,7,8',
    presupuesto: 'aumentar'
  });
  const base = r.elige8.corregido.p8;

  const conDos = A.planDoblesConPresupuesto(r, 2);
  assert.ok(conDos && !conDos.imposible);
  assert.strictEqual(conDos.costeTotal, 2);
  assert.deepStrictEqual(conDos.seleccionados.map(d => d.indice), [1], 'con 2 € solo cabe el doble fuera del 8 corregido');
  assert.ok(Math.abs(conDos.p8Plan - base) < 1e-12, 'un doble fuera del 8 no cambia la P(8)');

  const conDosMedio = A.planDoblesConPresupuesto(r, 2.5);
  assert.strictEqual(conDosMedio.costeTotal, 2);
  assert.strictEqual(conDosMedio.costeQuiniela, 1.5);
  assert.strictEqual(conDosMedio.costeElige8, 0.5);
  assert.deepStrictEqual(conDosMedio.seleccionados.map(d => d.indice), [1]);
  assert.ok(Math.abs(conDosMedio.p8Plan - base) < 1e-12);
  assert.ok(conDosMedio.costeTotal <= 2.5);

  const conTresMedio = A.planDoblesConPresupuesto(r, 3.5);
  assert.strictEqual(conTresMedio.costeTotal, 3.5);
  assert.deepStrictEqual(conTresMedio.seleccionados.map(d => d.indice), [1, 2]);
  assert.ok(conTresMedio.costeTotal <= 3.5);

  const conCinco = A.planDoblesConPresupuesto(r, 5);
  assert.strictEqual(conCinco.costeTotal, 3.5);
  assert.strictEqual(conCinco.seleccionados.length, 2);
  assert.ok(conCinco.costeTotal <= 5);

  const imposible = A.planDoblesConPresupuesto(r, 1);
  assert.strictEqual(imposible.imposible, true);
  assert.strictEqual(imposible.costeTotal, 1.25);
});

test('Elige 8: sin aumentar no sube el coste y el máximo limita la selección', () => {
  const partidos = Array.from({ length: 15 }, (_, i) => ({
    indice: i + 1,
    local: 'Local ' + (i + 1),
    visitante: 'Visitante ' + (i + 1),
    probs: i === 9
      ? { p1: 0.45, pX: 0.45, p2: 0.10 }
      : { p1: 0.6, pX: 0.25, p2: 0.15 }
  }));
  const signos = new Array(14).fill('1');
  signos[9] = '1X';
  const opciones = { elige8: '1,2,3,4,5,6,7,8' };

  const ahorro = A.aconsejarQuiniela(partidos, signos, null, { ...opciones, presupuesto: 'sin-aumentar' });
  assert.strictEqual(ahorro.elige8.coste, 0.5);
  assert.strictEqual(ahorro.elige8.corregido.coste, 0.5, 'no sube el coste sin permiso');
  assert.strictEqual(ahorro.elige8.costeSube, false);

  const gastar = A.aconsejarQuiniela(partidos, signos, null, { ...opciones, presupuesto: 'aumentar' });
  assert.strictEqual(gastar.elige8.corregido.coste, 1, 'con permiso puede usar un doble dentro del 8');
  assert.strictEqual(gastar.elige8.costeSube, true);

  const conMaximo = A.aconsejarQuiniela(partidos, signos, null, {
    ...opciones,
    presupuesto: 'aumentar',
    maximoTotal: 2
  });
  assert.strictEqual(conMaximo.elige8.corregido.coste, 0.5, 'el máximo total también limita el 8');
  assert.strictEqual(conMaximo.elige8.costeSube, false);
});

test('mejorar solo Elige 8: cambia la selección sin tocar los signos y respeta el máximo', () => {
  const partidos = Array.from({ length: 15 }, (_, i) => {
    const p1 = i === 8 ? 0.90 : (i < 8 ? 0.60 : 0.50);
    return {
      indice: i + 1,
      local: 'Local ' + (i + 1),
      visitante: 'Visitante ' + (i + 1),
      probs: { p1, pX: (1 - p1) / 2, p2: (1 - p1) / 2 }
    };
  });
  const signos = new Array(14).fill('1');
  const actual = '1,2,3,4,5,6,7,8';

  const r = A.mejorarSoloElige8(partidos, signos, actual, { maximoTotal: 1.25 });
  assert.ok(r);
  assert.deepStrictEqual(r.actual.indices, [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.deepStrictEqual(r.indices, [1, 2, 3, 4, 5, 6, 7, 9]);
  assert.ok(r.p8 > r.actual.p8, 'mejora la probabilidad del 8');
  assert.strictEqual(r.costeTotal, 1.25);
  assert.ok(r.costeTotal <= 1.25 + 1e-9);
  assert.strictEqual(r.costeSube, false);
  assert.ok(r.partidos.every(p => signos[p.indice - 1] === '1'), 'los signos usados no cambian');

  // La casilla 9 pasa a doble: si el máximo no cubre ese coste, no debe usarla.
  const conDoble = signos.slice();
  conDoble[8] = '1X';
  const limitado = A.mejorarSoloElige8(partidos, conDoble, actual, { maximoTotal: 2 });
  assert.ok(limitado.costeTotal <= 2 + 1e-9);
  assert.strictEqual(limitado.costeSube, false);
  assert.ok(!limitado.indices.includes(9), 'no se pasa del máximo para meter el doble');

  const ampliado = A.mejorarSoloElige8(partidos, conDoble, actual, { maximoTotal: 2.5 });
  assert.ok(ampliado.indices.includes(9));
  assert.strictEqual(ampliado.costeTotal, 2.5);
  assert.strictEqual(ampliado.costeSube, true);

  const sinE8 = A.mejorarSoloElige8(partidos, signos, '', { maximoTotal: 1.25 });
  assert.strictEqual(sinE8.actual, null);
  assert.strictEqual(sinE8.indices.length, 8);
  assert.strictEqual(sinE8.costeTotal, 1.25);

  const demasiadoBajo = A.mejorarSoloElige8(partidos, signos, actual, { maximoTotal: 1 });
  assert.ok(demasiadoBajo.error);
});

test('consejo: sin tocar el Elige 8 conserva sus signos y solo mejora fuera', () => {
  const partidos = Array.from({ length: 15 }, (_, i) => ({
    indice: i + 1,
    local: 'Local ' + (i + 1),
    visitante: 'Visitante ' + (i + 1),
    probs: (i === 0 || i === 1 || i === 8)
      ? { p1: 0.45, pX: 0.2, p2: 0.35 }
      : { p1: 0.6, pX: 0.25, p2: 0.15 }
  }));
  const signos = new Array(14).fill('1');
  signos[0] = '2';
  signos[1] = '2';
  signos[8] = '2';
  const e8 = '1,2,3,4,5,6,7,8';

  const r = A.aconsejarQuiniela(partidos, signos, null, {
    elige8: e8,
    presupuesto: 'aumentar',
    bloquearE8: true
  });

  assert.deepStrictEqual(r.elige8.indices, [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.deepStrictEqual(r.elige8.corregido.indices, [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.strictEqual(r.elige8.cambiaSeleccion, false);
  assert.strictEqual(r.elige8.fijado, true);
  assert.strictEqual(r.elige8.p8, r.elige8.corregido.p8);
  [1, 2, 3, 4, 5, 6, 7, 8].forEach(i => {
    assert.strictEqual(r.alternativa.signos[i - 1], signos[i - 1], 'el signo del 8 no se corrige');
    assert.strictEqual(r.casillas[i - 1].bloqueada, true);
  });
  assert.ok(r.correcciones.every(c => !c.bloqueada || c.columnasExtra > 0), 'dentro del 8 no se cambia el signo base; solo se permite doblar');
  assert.ok(r.doblesRecomendados.every(d => d.signos.length > 1));
  assert.ok(r.correcciones.some(c => c.indice === 9), 'sí puede mejorar una casilla de fuera');

  const plan = A.planDoblesConPresupuesto(r, 2);
  assert.ok(plan && !plan.imposible);
  assert.deepStrictEqual(plan.seleccionados.map(d => d.indice), [9]);
  assert.strictEqual(plan.costeTotal, 2);
  assert.ok(plan.seleccionados.every(d => !r.elige8.indices.includes(d.indice)));
});

test('consejo: sin tocar el Elige 8 permite añadir un doble dentro del 8', () => {
  const partidos = Array.from({ length: 15 }, (_, i) => ({
    indice: i + 1,
    local: 'Local ' + (i + 1),
    visitante: 'Visitante ' + (i + 1),
    probs: i === 0
      ? { p1: 0.45, pX: 0.2, p2: 0.35 }
      : { p1: 0.6, pX: 0.25, p2: 0.15 }
  }));
  const signos = new Array(14).fill('1');
  const r = A.aconsejarQuiniela(partidos, signos, null, {
    elige8: '1,2,3,4,5,6,7,8',
    presupuesto: 'aumentar',
    bloquearE8: true
  });

  assert.strictEqual(r.alternativa.signos[0], '1', 'el signo base de la casilla 1 no cambia');
  assert.deepStrictEqual(r.elige8.indices, [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.ok(r.doblesRecomendados.some(d => d.indice === 1), 'propone doblar dentro del 8');

  const plan = A.planDoblesConPresupuesto(r, 2.5);
  assert.ok(plan && !plan.imposible);
  const doble = plan.seleccionados.find(d => d.indice === 1);
  assert.ok(doble, 'el plan puede añadir el doble dentro del 8');
  assert.strictEqual(doble.dentroE8, true);
  assert.strictEqual(plan.costeTotal, 2.5);
  assert.strictEqual(plan.costeElige8, 1);
  assert.ok(plan.costeTotal <= 2.5 + 1e-9);
});

test('carga masiva: lee varias jornadas, salta las que ya tienes y explica los errores', () => {
  const jornadas = [
    { id: 'j1', numero: 1, jugada: true },
    { id: 'j2', numero: 2, jugada: true },
    { id: 'j3', numero: 3, jugada: false },
    { id: 'j4', numero: 4, jugada: true }
  ];
  const signos = new Array(14).fill('1').join(' ');
  const texto = [
    '# mis quinielas',
    `1 | ${signos} | 2-1`,
    `Jornada 2 | ${signos} | 1-0`,
    `2 | ${signos}`,
    `3 | ${signos}`,
    `9 | ${signos}`,
    `4 | 1 2`
  ].join('\n');

  const r = A.interpretarQuinielas(texto, jornadas, ['j1']);

  assert.strictEqual(r.filas.length, 1);
  assert.strictEqual(r.filas[0].jornadaId, 'j2');
  assert.strictEqual(r.filas[0].pleno.local, 1);
  assert.strictEqual(r.filas[0].pleno.visitante, 0);
  assert.strictEqual(r.saltadas.length, 2, 'la jornada 1 ya existía y la 2 estaba repetida');
  assert.strictEqual(r.errores.length, 3, 'pendiente, inexistente y boleto inválido');
  assert.ok(/jornada 3/.test(r.errores[0]), r.errores[0]);

  assert.strictEqual(A.leerBoletoTexto('1 X 2 1 2 1 1 X 1 2 X 1 1 1 2-1').signos.length, 14);
  assert.ok(A.leerBoletoTexto('1 X').error, 'un boleto corto se rechaza');

  const conPrefijo = A.leerBoletoTexto('8 | 1 X 2 1 2 1 1 X 1 2 X 1 1 1 | 1-2');
  assert.strictEqual(conPrefijo.signos.length, 14, 'acepta la línea con el número de jornada delante');
  assert.strictEqual(conPrefijo.jornada, 8);
  assert.strictEqual(conPrefijo.pleno.local, 1);
  assert.strictEqual(conPrefijo.pleno.visitante, 2);
});

test('carga masiva: acepta el Elige 8 opcional y rechaza uno incompleto', () => {
  const jornadas = [
    { id: 'j1', numero: 1, jugada: true },
    { id: 'j2', numero: 2, jugada: true }
  ];
  const signos = new Array(14).fill('1').join(' ');

  const ok = A.interpretarQuinielas(`1 | ${signos} | 2-1 | 1,2,4,5,7,8,10,12`, jornadas, []);
  assert.strictEqual(ok.filas.length, 1);
  assert.deepStrictEqual(ok.filas[0].elige8, [1, 2, 4, 5, 7, 8, 10, 12]);

  const sinE8 = A.interpretarQuinielas(`2 | ${signos}`, jornadas, []);
  assert.strictEqual(sinE8.filas[0].elige8, null);

  const malo = A.interpretarQuinielas(`1 | ${signos} |  | 1,2,3`, jornadas, []);
  assert.strictEqual(malo.filas.length, 0);
  assert.ok(/Elige 8/.test(malo.errores[0]), malo.errores[0]);
});

test('plan de mitigación: cada doble y cada aviso explican el motivo', () => {
  const modelo = A.construirModelo([1, 2, 3].map(n => jornada(n, '2026-09-0' + n, todos('X'))));
  const equipos = A.diagnosticarEquipos(modelo);
  const pendiente = A.analizarJornadaPendiente(jornada(4, '2026-09-10', todos('')).partidos, modelo);
  const optima = A.optimizarQuiniela(pendiente, { columnas: 4 });
  const plan = A.planMitigacion(optima, equipos);

  assert.strictEqual(plan.partidos.length, 14);
  assert.strictEqual(plan.dobles.length, 2);
  assert.ok(plan.dobles.every(p => /no ganó en \d+ de \d+/.test(p.motivo)), 'los dobles citan el historial del equipo');
  assert.ok(plan.avisos.length > 0, 'avisa de los fijos en equipos que fallan');
  assert.ok(plan.avisos.every(p => p.signos.length === 1 && p.aviso));
  assert.ok(plan.avisos.every(p => /siguiente doble/.test(p.motivo)));
  assert.strictEqual(plan.conDatos, 14);
});

test('jornada futura: el pronóstico del proveedor se guarda y no toca el modelo', () => {
  const conPronostico = jornada(9, '2026-11-08', todos('')).partidos.map(p => ({ ...p, pronostico: '2' }));
  const modelo = A.construirModelo([
    jornada(1, '2026-09-01', todos('1')),
    { id: 'jf', numero: 9, fecha: '2026-11-08', partidos: conPronostico }
  ]);

  assert.strictEqual(modelo.pendientes.jf.length, 15);
  assert.strictEqual(modelo.pendientes.jf[0].pronostico, '2', 'se conserva como información');

  const analisis = A.analizarJornadaPendiente(modelo.pendientes.jf, modelo);
  assert.strictEqual(analisis[0].pronostico, '2');
  assert.ok(analisis[0].probs.p1 > 0.5, 'la probabilidad es la del Elo propio, no la del proveedor');

  const sinPronostico = A.analizarJornadaPendiente(jornada(9, '2026-11-08', todos('')).partidos, modelo);
  assert.deepStrictEqual(analisis[0].probs, sinPronostico[0].probs, 'el pronóstico ajeno no altera el cálculo');
  assert.deepStrictEqual(analisis[0].signoProbable, sinPronostico[0].signoProbable);

  const optima = A.optimizarQuiniela(analisis, { columnas: 1 });
  assert.strictEqual(optima.detalle[0].pronostico, '2', 'el optimizador conserva Q15 solo como dato');
  assert.strictEqual(optima.detalle[0].elegidos.length, 1, 'la propuesta sigue saliendo del modelo, no de Q15');
});

test('coste: Elige 8 cobra 0,50 € por combinación de los 8 elegidos', () => {
  assert.deepStrictEqual(A.costeBoleto(1), {
    quiniela: 1.5,
    elige8: 0,
    total: 1.5,
    columnasCobradas: 2,
    minimoAplicado: true,
    bajoMinimo: true
  });
  assert.strictEqual(A.costeBoleto(1, 1).total, 1.25, '1 sencilla + Elige 8');
  assert.strictEqual(A.costeBoleto(1, 1).quiniela, 0.75, 'con Elige 8 se cobra una sola columna');
  assert.strictEqual(A.costeBoleto(2, 1).total, 2, '1 doble fuera de los 8');
  assert.strictEqual(A.costeBoleto(2, 2).total, 2.5, '1 doble dentro de los 8');
  assert.strictEqual(A.costeBoleto(4, 1).total, 3.5, '2 dobles fuera de los 8');
  assert.strictEqual(A.costeBoleto(4, 4).total, 5, '2 dobles dentro de los 8');
  assert.strictEqual(A.costeBoleto(3, 1).total, 2.75, '1 triple fuera');
  assert.strictEqual(A.costeBoleto(3, 3).total, 3.75, '1 triple dentro');
  assert.strictEqual(A.costeBoleto(6, 6).total, 7.5, '1 triple + 1 doble dentro');
  assert.strictEqual(A.costeBoleto(8, 1).total, 6.5, '3 dobles + Elige 8 limpio');
  assert.strictEqual(A.costeBoleto(1, 1).minimoAplicado, false, 'con Elige 8 no hay mínimo de dos apuestas');
  assert.strictEqual(A.costeBoleto(2, 1).minimoAplicado, false);
  assert.strictEqual(A.costeBoleto(1, 1).bajoMinimo, false, 'con Elige 8 la simple sola sí se puede sellar');
  assert.strictEqual(A.costeBoleto(2, 1).total, 2, 'un doble fuera del 8');
  assert.strictEqual(A.costeBoleto(2, 2).total, 2.5, 'un doble dentro del 8');
});

test('Elige 8: elige los 8 partidos más seguros y calcula su probabilidad', () => {
  const modelo = A.construirModelo([jornada(1, '2026-09-01', todos('1'))]);
  const pendiente = A.analizarJornadaPendiente(jornada(2, '2026-09-08', todos('')).partidos, modelo);

  const optima = A.optimizarQuiniela(pendiente, { columnas: 4, elige8: { modo: 'probabilidad' } });
  assert.ok(optima.elige8, 'devuelve la selección del 8');
  assert.strictEqual(optima.elige8.indices.length, 8);
  assert.ok(optima.elige8.p8 > 0 && optima.elige8.p8 < 1);
  assert.strictEqual(optima.costeTotal.total, A.costeBoleto(optima.columnas, optima.elige8.columnas).total);

  const dentro = optima.detalle.filter(d => optima.elige8.indices.includes(d.indice));
  const fuera = optima.detalle.filter(d => !optima.elige8.indices.includes(d.indice));
  assert.strictEqual(dentro.length, 8);
  assert.strictEqual(fuera.length, 6);
  assert.ok(Math.min(...dentro.map(d => d.q)) >= Math.max(...fuera.map(d => d.q)) - 1e-9, 'los 8 son los más cubiertos');

  const sinElige8 = A.optimizarQuiniela(pendiente, { columnas: 4 });
  assert.strictEqual(sinElige8.elige8, null);
  assert.strictEqual(sinElige8.costeTotal.total, sinElige8.coste, 'sin Elige 8 el total es la quiniela');

  const barato = A.optimizarQuiniela(pendiente, { columnas: 4, elige8: { modo: 'barato' } });
  assert.ok(barato.elige8.coste <= optima.elige8.coste, 'el modo barato no cuesta más');
});

test('optimizador: ajuste de empates configurable sin tocar dobles ni coste', () => {
  const partidos = Array.from({ length: 14 }, (_, i) => {
    const p1 = i < 2 ? 0.45 : 0.60;
    const pX = i < 2 ? 0.33 : 0.25;
    return {
      indice: i + 1,
      local: 'Local ' + (i + 1),
      visitante: 'Visitante ' + (i + 1),
      probs: { p1, pX, p2: 1 - p1 - pX }
    };
  });
  partidos.push({
    indice: 15,
    local: 'Local 15',
    visitante: 'Visitante 15',
    probs: { p1: 0.5, pX: 0.25, p2: 0.25 },
    marcador: {
      mejor: { local: 1, visitante: 0, prob: 0.2 },
      mejorBoleto: { local: 1, visitante: 0, prob: 0.2 },
      alternativasBoleto: []
    }
  });

  const base = A.optimizarQuiniela(partidos, { columnas: 1 });
  assert.strictEqual(base.ajusteEmpates, null);
  assert.strictEqual(base.detalle.filter(d => d.elegidos === 'X').length, 0, 'sin ajuste no añade X');
  assert.ok(base.p15 > 0);

  const ajustado = A.optimizarQuiniela(partidos, {
    columnas: 1,
    ajustarEmpates: { activo: true, objetivo: 25 }
  });
  assert.ok(ajustado.ajusteEmpates);
  assert.strictEqual(ajustado.ajusteEmpates.objetivoPartidos, 4, '25% de 14 se redondea a 4 casillas');
  assert.deepStrictEqual(ajustado.ajusteEmpates.partidos, [1, 2, 3, 4], 'elige las X con menos distancia al favorito');
  assert.strictEqual(ajustado.detalle.filter(d => d.elegidos === 'X').length, 4);
  assert.deepStrictEqual(ajustado.signos.slice(0, 4), ['X', 'X', 'X', 'X']);
  assert.ok(ajustado.p15 < base.p15, 'el ajuste no se presenta como una mejora de P(15)');
  assert.strictEqual(ajustado.coste, base.coste, 'cambiar una simple por X no añade columnas');

  const diez = A.optimizarQuiniela(partidos, {
    columnas: 1,
    ajustarEmpates: { activo: true, objetivo: 10 }
  });
  assert.strictEqual(diez.ajusteEmpates.objetivoPartidos, 1);
  assert.deepStrictEqual(diez.ajusteEmpates.partidos, [1]);

  const cero = A.optimizarQuiniela(partidos, {
    columnas: 1,
    ajustarEmpates: { activo: true, objetivo: 0 }
  });
  assert.strictEqual(cero.ajusteEmpates.aplicados, 0);
  assert.strictEqual(cero.detalle.filter(d => d.elegidos === 'X').length, 0);

  const base2 = A.optimizarQuiniela(partidos, { columnas: 2 });
  const doble = base2.detalle.find(d => d.elegidos.length > 1);
  assert.ok(doble, 'con 2 columnas el optimizador conserva un doble');
  const ajustado2 = A.optimizarQuiniela(partidos, {
    columnas: 2,
    ajustarEmpates: { activo: true, objetivo: 25 }
  });
  const dobleAjustado = ajustado2.detalle.find(d => d.elegidos.length > 1);
  assert.strictEqual(dobleAjustado.elegidos, doble.elegidos, 'el ajuste no rehace el doble');
  assert.strictEqual(ajustado2.columnas, base2.columnas);
  assert.strictEqual(ajustado2.ajusteEmpates.xAntes, 1, 'el doble 1X ya cuenta como una X');
  assert.strictEqual(ajustado2.ajusteEmpates.aplicados, 3, 'solo añade las X que faltan');
});

test('distribución de aciertos: suma 1 y casos extremos', () => {
  const seguro = A.distribucionAciertos(new Array(15).fill(1));
  assert.strictEqual(seguro[15], 1);
  assert.ok(Math.abs(A.alMenos(seguro, 15) - 1) < 1e-9);

  const mitad = A.distribucionAciertos(new Array(15).fill(0.5));
  const suma = mitad.reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(suma - 1) < 1e-9);
  assert.ok(A.alMenos(mitad, 12) < A.alMenos(mitad, 10), 'pedir 12 es más difícil que 10');
});

test('optimizador: respeta el presupuesto y mejora la probabilidad de 15', () => {
  const modelo = A.construirModelo([jornada(1, '2026-09-01', todos('1'))]);
  const partidos = A.analizarJornadaPendiente(jornada(2, '2026-09-08', todos('')).partidos, modelo);

  const base = A.optimizarQuiniela(partidos, { columnas: 1 });
  assert.strictEqual(base.columnas, 1);
  assert.strictEqual(base.signos.length, 14, 'solo las casillas 1-14 llevan signos');
  assert.ok(base.pleno, 'propone un marcador para el pleno');
  assert.ok(base.pleno.probabilidad > 0.04 && base.pleno.probabilidad < 0.5);
  assert.ok(base.p15 > 0 && base.p15 < 0.05);

  const cuatro = A.optimizarQuiniela(partidos, { columnas: 4 });
  assert.strictEqual(cuatro.columnas, 4);
  assert.strictEqual(cuatro.coste, 3);
  assert.ok(cuatro.p15 > base.p15, 'con 4 columnas hay más probabilidad de 15');
  assert.ok(cuatro.p14 > cuatro.p15);
  assert.ok(cuatro.p13 >= cuatro.p14);

  const ocho = A.optimizarQuiniela(partidos, { columnas: 8 });
  assert.strictEqual(ocho.columnas, 8);
  assert.ok(ocho.p15 > cuatro.p15);
  assert.ok(ocho.p15 <= 1);
});

test('optimizador: los dobles caen en los partidos más abiertos', () => {
  const modelo = A.construirModelo([jornada(1, '2026-09-01', todos('1'))]);
  const partidos = A.analizarJornadaPendiente(jornada(2, '2026-09-08', todos('')).partidos, modelo);
  const resultado = A.optimizarQuiniela(partidos, { columnas: 4 });
  const doblados = resultado.detalle.filter(d => d.elegidos.length > 1);
  assert.strictEqual(doblados.length, 2);
  const entropias = resultado.detalle.map(d => d.entropia).sort((a, b) => b - a);
  doblados.forEach(d => {
    assert.ok(d.entropia >= entropias[1] - 1e-9, 'los dobles están entre los partidos más inciertos');
  });
});

test('optimizador con presupuesto máximo: elige las columnas que caben en euros', () => {
  const modelo = A.construirModelo([jornada(1, '2026-09-01', todos('1'))]);
  const partidos = A.analizarJornadaPendiente(jornada(2, '2026-09-08', todos('')).partidos, modelo);

  const r = A.optimizarConPresupuesto(partidos, { maximo: 3 });
  assert.ok(!r.error);
  assert.strictEqual(r.columnas, 4, '4 columnas × 0,75 € = 3,00 €');
  assert.strictEqual(r.costeTotal.total, 3);
  assert.strictEqual(r.maximo, 3);
  assert.strictEqual(r.sobra, 0);
  assert.ok(r.p15 > A.optimizarQuiniela(partidos, { columnas: 2 }).p15);

  const r2 = A.optimizarConPresupuesto(partidos, { maximo: 2.5 });
  assert.strictEqual(r2.columnas, 3, 'con 2,50 € caben 3 columnas (2,25 €), no 4 (3,00 €)');
  assert.ok(r2.costeTotal.total <= 2.5 + 1e-9);
  assert.strictEqual(r2.maximo, 2.5);
  assert.ok(Math.abs(r2.sobra - 0.25) < 1e-9);

  const sinMaximo = A.optimizarConPresupuesto(partidos, { maximo: '' });
  assert.ok(sinMaximo.error && /presupuesto/i.test(sinMaximo.error));

  const poco = A.optimizarConPresupuesto(partidos, { maximo: 1 });
  assert.ok(poco.error && /1,50/.test(poco.error), 'el boleto más barato sin Elige 8 cuesta 1,50 €');
  assert.strictEqual(poco.minimo, 1.5);
});

test('optimizador con presupuesto máximo: el Elige 8 entra en el mismo máximo', () => {
  const modelo = A.construirModelo([jornada(1, '2026-09-01', todos('1'))]);
  const partidos = A.analizarJornadaPendiente(jornada(2, '2026-09-08', todos('')).partidos, modelo);

  const maximo = 5;
  const validos = [];
  for (let c = 1; c <= A.CONFIG.MAX_COLUMNAS; c++) {
    const r = A.optimizarQuiniela(partidos, { columnas: c, elige8: { modo: 'probabilidad' } });
    if (r && r.costeTotal.total <= maximo + 1e-9) validos.push(r);
  }
  assert.ok(validos.length > 0);
  let esperado = validos[0];
  validos.forEach(r => {
    if (r.p15 > esperado.p15 + 1e-12) esperado = r;
    else if (Math.abs(r.p15 - esperado.p15) <= 1e-12 && r.elige8.p8 > esperado.elige8.p8 + 1e-12) esperado = r;
    else if (Math.abs(r.p15 - esperado.p15) <= 1e-12 && Math.abs(r.elige8.p8 - esperado.elige8.p8) <= 1e-12
      && r.costeTotal.total < esperado.costeTotal.total - 1e-9) esperado = r;
  });

  const r = A.optimizarConPresupuesto(partidos, { maximo, elige8: { modo: 'probabilidad' } });
  assert.ok(!r.error);
  assert.ok(r.costeTotal.total <= maximo + 1e-9, 'quiniela + Elige 8 dentro del máximo');
  assert.ok(r.elige8, 'incluye Elige 8');
  assert.strictEqual(r.columnas, esperado.columnas);
  assert.strictEqual(r.p15, esperado.p15);
  assert.strictEqual(r.elige8.p8, esperado.elige8.p8);
  assert.strictEqual(r.costeTotal.total, esperado.costeTotal.total);
  assert.ok(r.sobra >= 0);

  // Con «lo más barato» también entra en el máximo.
  const barato = A.optimizarConPresupuesto(partidos, { maximo, elige8: { modo: 'barato' } });
  assert.ok(!barato.error);
  assert.ok(barato.costeTotal.total <= maximo + 1e-9);
  assert.strictEqual(barato.elige8.modo, 'barato');

  const poco = A.optimizarConPresupuesto(partidos, { maximo: 1, elige8: { modo: 'probabilidad' } });
  assert.ok(poco.error && /1,25/.test(poco.error), 'con Elige 8 el mínimo es 1,25 €');
});

test('optimizador con presupuesto máximo: el ajuste de empates entra en la comparación', () => {
  const modelo = A.construirModelo([jornada(1, '2026-09-01', todos('1'))]);
  const partidos = A.analizarJornadaPendiente(jornada(2, '2026-09-08', todos('')).partidos, modelo);
  const maximo = 6;
  const ajuste = { activo: true, objetivo: 30 };

  const r = A.optimizarConPresupuesto(partidos, { maximo, ajustarEmpates: ajuste });
  assert.ok(!r.error);
  assert.ok(r.ajusteEmpates && r.ajusteEmpates.activo, 'el resultado lleva el ajuste aplicado');
  assert.ok(r.ajusteEmpates.xDespues >= r.ajusteEmpates.objetivoPartidos);
  assert.ok(r.costeTotal.total <= maximo + 1e-9, 'el ajuste no cambia el coste');

  const validos = [];
  for (let c = 1; c <= A.CONFIG.MAX_COLUMNAS; c++) {
    const x = A.optimizarQuiniela(partidos, { columnas: c, ajustarEmpates: ajuste });
    if (x && x.costeTotal.total <= maximo + 1e-9) validos.push(x);
  }
  const mejorP15 = Math.max(...validos.map(x => x.p15));
  assert.ok(Math.abs(r.p15 - mejorP15) < 1e-12, 'gana la mayor P(15) ya ajustada');
  const directo = A.optimizarQuiniela(partidos, { columnas: r.columnas, ajustarEmpates: ajuste });
  assert.strictEqual(r.p15, directo.p15);
  assert.strictEqual(r.costeTotal.total, directo.costeTotal.total);
});

test('optimizador: «sin triples» y «sin dobles» limitan las casillas', () => {
  const modelo = A.construirModelo([jornada(1, '2026-09-01', todos('1'))]);
  const partidos = A.analizarJornadaPendiente(jornada(2, '2026-09-08', todos('')).partidos, modelo);

  const normal = A.optimizarQuiniela(partidos, { columnas: 6 });
  assert.strictEqual(normal.sin, null);
  assert.ok(normal.detalle.some(d => d.elegidos.length === 3), 'sin límite puede usar triples');

  const sinTriples = A.optimizarQuiniela(partidos, { columnas: 8, sin: 'triples' });
  assert.strictEqual(sinTriples.sin, 'triples');
  assert.ok(sinTriples.detalle.every(d => d.elegidos.length <= 2), 'ningún triple');
  assert.ok(sinTriples.detalle.some(d => d.elegidos.length === 2), 'usa dobles');
  assert.strictEqual(sinTriples.columnas, 8);

  const sinDobles = A.optimizarQuiniela(partidos, { columnas: 8, sin: 'dobles' });
  assert.strictEqual(sinDobles.sin, 'dobles');
  assert.ok(sinDobles.detalle.every(d => d.elegidos.length !== 2), 'ningún doble');
  assert.ok(sinDobles.detalle.some(d => d.elegidos.length === 3), 'usa triples');
  assert.strictEqual(sinDobles.columnas, 3, 'sin dobles las columnas son potencias de 3');

  // Con Elige 8 marcado, los signos del 8 también respetan el límite.
  const conE8 = A.optimizarQuiniela(partidos, { columnas: 8, sin: 'triples', elige8: { modo: 'probabilidad' } });
  assert.ok(conE8.elige8);
  assert.ok(conE8.elige8.partidos.every(p => p.signos.length <= 2));
  assert.ok(conE8.detalle.every(d => d.elegidos.length <= 2));
});

test('optimizador con presupuesto máximo: el límite de dobles/triples entra en la comparación', () => {
  const modelo = A.construirModelo([jornada(1, '2026-09-01', todos('1'))]);
  const partidos = A.analizarJornadaPendiente(jornada(2, '2026-09-08', todos('')).partidos, modelo);
  const maximo = 6;
  const sin = 'triples';

  const validos = [];
  for (let c = 1; c <= A.CONFIG.MAX_COLUMNAS; c++) {
    const r = A.optimizarQuiniela(partidos, { columnas: c, sin });
    if (r && r.costeTotal.total <= maximo + 1e-9) validos.push(r);
  }
  const mejorP15 = Math.max(...validos.map(r => r.p15));
  const r = A.optimizarConPresupuesto(partidos, { maximo, sin });
  assert.ok(!r.error);
  assert.strictEqual(r.sin, 'triples');
  assert.ok(r.detalle.every(d => d.elegidos.length <= 2), 'ningún triple');
  assert.ok(r.costeTotal.total <= maximo + 1e-9);
  assert.ok(Math.abs(r.p15 - mejorP15) < 1e-12, 'gana la mayor P(15) sin triples');
  // Con 6 € y sin triples caben 8 columnas (3 dobles = 6,00 €).
  assert.strictEqual(r.columnas, 8);
  assert.strictEqual(r.costeTotal.total, 6);

  const libre = A.optimizarConPresupuesto(partidos, { maximo });
  assert.ok(!libre.error);
  assert.strictEqual(libre.sin, null);
  assert.ok(libre.p15 >= r.p15 - 1e-12, 'con la restricción la P(15) no puede ser mayor');

  // Sin dobles, con 6 € caben 3 columnas (un triple = 2,25 €); 9 columnas (9,00 €) no caben.
  const rDobles = A.optimizarConPresupuesto(partidos, { maximo, sin: 'dobles' });
  assert.ok(!rDobles.error);
  assert.strictEqual(rDobles.sin, 'dobles');
  assert.ok(rDobles.detalle.every(d => d.elegidos.length !== 2), 'ningún doble');
  assert.strictEqual(rDobles.columnas, 3);
  assert.ok(rDobles.costeTotal.total <= maximo + 1e-9);
});

test('optimizador con presupuesto máximo: Elige 8 «lo mejor que quepa» aprovecha lo que sobra', () => {
  const modelo = A.construirModelo([jornada(1, '2026-09-01', todos('1'))]);
  const partidos = A.analizarJornadaPendiente(jornada(2, '2026-09-08', todos('')).partidos, modelo);
  const maximo = 4;
  const sin = 'triples';

  const r = A.optimizarConPresupuesto(partidos, { maximo, elige8: { modo: 'cabe' }, sin });
  assert.ok(!r.error);
  assert.strictEqual(r.columnas, 4);
  assert.strictEqual(r.elige8.modo, 'cabe');
  assert.ok(r.costeTotal.total <= maximo + 1e-9);
  // 4 columnas = 3,00 €; quedan 1,00 € para 2 combinaciones de Elige 8.
  assert.strictEqual(r.elige8.maxCombinaciones, 2);
  assert.strictEqual(r.elige8.columnas, 2, 'usa las 2 combinaciones: un doble dentro del 8');
  assert.strictEqual(r.elige8.dobles, 1);
  assert.strictEqual(r.costeTotal.elige8, 1);
  assert.strictEqual(r.costeTotal.total, 4);
  assert.ok(r.detalle.filter(d => d.elegidos.length > 1).length >= 2, 'hay otro doble fuera del 8');

  // Con «lo más barato» gasta menos y su P(8) no puede ser mayor.
  const barato = A.optimizarConPresupuesto(partidos, { maximo, elige8: { modo: 'barato' }, sin });
  assert.strictEqual(barato.columnas, 4);
  assert.ok(r.elige8.p8 >= barato.elige8.p8 - 1e-12);
  assert.ok(r.costeTotal.total >= barato.costeTotal.total - 1e-9);

  // Con 3,50 € solo cabe 1 combinación: Elige 8 de 8 simples.
  const justo = A.optimizarConPresupuesto(partidos, { maximo: 3.5, elige8: { modo: 'cabe' }, sin });
  assert.strictEqual(justo.elige8.columnas, 1);
  assert.strictEqual(justo.elige8.dobles, 0);
  assert.strictEqual(justo.costeTotal.total, 3.5);

  // Sin presupuesto máximo en euros, «lo mejor que quepa» actúa como «más probabilidad».
  const sinMax = A.optimizarQuiniela(partidos, { columnas: 4, elige8: { modo: 'cabe' }, sin });
  const prob = A.optimizarQuiniela(partidos, { columnas: 4, elige8: { modo: 'probabilidad' }, sin });
  assert.strictEqual(sinMax.elige8.modo, 'probabilidad');
  assert.strictEqual(sinMax.elige8.p8, prob.elige8.p8);

  // Si el máximo no llega ni a 1 columna + 1 combinación de Elige 8, avisa.
  const poco = A.optimizarConPresupuesto(partidos, { maximo: 1, elige8: { modo: 'cabe' }, sin });
  assert.ok(poco.error && /1,25/.test(poco.error));
});

test('datos de ejemplo: cargan y generan un modelo coherente', () => {
  const ruta = path.join(__dirname, '..', 'datos', 'ejemplo.json');
  const datos = JSON.parse(fs.readFileSync(ruta, 'utf8'));
  const modelo = A.construirModelo(datos.jornadas);

  assert.strictEqual(modelo.resumen.jornadas, 8);
  assert.strictEqual(modelo.resumen.jornadasPendientes, 1);
  assert.strictEqual(modelo.resumen.partidos, 120);
  assert.strictEqual(modelo.resumen.equipos, 30);
  assert.ok(modelo.resumen.sorpresas > 0, 'hay sorpresas en los datos simulados');

  const signos = ['1', 'X', '2'].map(s => modelo.resumen.signos[s].n);
  assert.strictEqual(signos.reduce((a, b) => a + b, 0), 120);
  assert.ok(modelo.resumen.signos['1'].pct > modelo.resumen.signos['2'].pct, 'el local gana más que el visitante');

  const equipos = A.diagnosticarEquipos(modelo);
  assert.strictEqual(equipos.length, 30);
  assert.ok(equipos.some(e => e.comoFavorito >= A.CONFIG.MIN_FAVORITO && e.tasaFallo !== null));

  const ultimaPendiente = Object.keys(modelo.pendientes)[0];
  const analisis = A.analizarJornadaPendiente(modelo.pendientes[ultimaPendiente], modelo);
  const optima = A.optimizarQuiniela(analisis, { columnas: 8 });
  assert.strictEqual(optima.columnas, 8);
  assert.ok(optima.p15 > 0);

  const quiniela = { id: 'demo', jornadaId: 'demo-3', signos: analisis.map(p => p.signoProbable) };
  const ev = A.evaluarQuiniela(quiniela, modelo);
  assert.strictEqual(ev.total, 15);
  assert.ok(ev.aciertos >= 0 && ev.aciertos <= 15);
});

test('valida una jornada completa y rechaza huecos, sin signo y goles a medias', () => {
  const completa = Array.from({ length: 15 }, (_, i) => ({
    local: 'Local ' + (i + 1),
    visitante: 'Visitante ' + (i + 1),
    signo: ['1', 'X', '2'][i % 3],
    golesLocal: 1,
    golesVisitante: 0
  }));

  assert.deepStrictEqual(A.validarJornadaResultados({ partidos: completa }), { ok: true });
  assert.ok(/15/.test(A.validarJornadaResultados({ partidos: completa.slice(0, 14) }).error));

  const sinSigno = completa.map((p, i) => i === 0 ? { ...p, signo: '' } : p);
  assert.ok(/casillas 1/.test(A.validarJornadaResultados({ partidos: sinSigno }).error));

  const golesAMedias = completa.map((p, i) => i === 0 ? { ...p, golesLocal: '', golesVisitante: 0 } : p);
  assert.ok(/goles/.test(A.validarJornadaResultados({ partidos: golesAMedias }).error));
});

test('fase 2: las fichas bajan el Elo del equipo en la jornada futura', () => {
  const modelo = { ratingsFinales: { Fuerte: 1650, Flojo: 1500 } };
  const partidos = [{ local: 'Fuerte', visitante: 'Flojo' }];
  const sinFichas = A.analizarJornadaPendiente(partidos, modelo);
  const fichas = [
    { partido: 'Fuerte vs Flojo', equipo: 'Fuerte', futbolista: 'Uno', estado: 'baja', verificado: true },
    { partido: 'Fuerte vs Flojo', equipo: 'Fuerte', futbolista: 'Dos', estado: 'duda', verificado: false },
    { partido: 'Fuerte vs Flojo', equipo: 'Flojo', futbolista: 'Tres', estado: 'alta', verificado: true }
  ];
  const conFichas = A.analizarJornadaPendiente(partidos, modelo, fichas);

  assert.strictEqual(sinFichas[0].ajuste.local.puntos, 0);
  assert.strictEqual(conFichas[0].ajuste.local.puntos, 47.5); // 40 + 15 × 0,5
  assert.strictEqual(conFichas[0].ajuste.visitante.puntos, 0); // «alta» no suma
  assert.ok(conFichas[0].probs.p1 < sinFichas[0].probs.p1);
  assert.strictEqual(conFichas[0].ratingLocal, 1650 - 47.5);
  assert.strictEqual(conFichas[0].ratingBaseLocal, 1650);
});

test('fase 2: el ajuste por equipo se limita a 120 puntos y no cruza partidos', () => {
  const modelo = { ratingsFinales: { Fuerte: 1650, Flojo: 1500 } };
  const partidos = [
    { local: 'Fuerte', visitante: 'Flojo' },
    { local: 'Otro', visitante: 'Tercero' }
  ];
  const cincoBajas = Array.from({ length: 5 }, (_, i) => ({
    partido: 'Fuerte vs Flojo', equipo: 'Fuerte', futbolista: 'Jugador ' + i, estado: 'baja', verificado: true
  }));
  const ajeno = { partido: 'Otro vs Tercero', equipo: 'Fuerte', futbolista: 'Jugador X', estado: 'baja', verificado: true };
  const analisis = A.analizarJornadaPendiente(partidos, modelo, cincoBajas.concat([ajeno]));

  assert.strictEqual(analisis[0].ajuste.local.puntos, 120);
  assert.strictEqual(analisis[1].ajuste.local.puntos, 0);
  assert.strictEqual(A.ajusteFase2(cincoBajas, 'Fuerte vs Flojo', 'Fuerte').aplicadas.length, 5);
});

test('fase 2: las bajas también cambian los goles esperados del pleno', () => {
  const modelo = { ratingsFinales: {} };
  const base = A.marcadorProbable('Fuerte', 'Flojo', modelo);
  const conBaja = A.marcadorProbable('Fuerte', 'Flojo', modelo, { local: 120, visitante: 0 });

  assert.ok(Math.abs(base.lambdaLocal - 1.4) < 1e-9);
  assert.ok(Math.abs(conBaja.lambdaLocal - 0.98) < 1e-9); // 1,4 × 0,7
  assert.ok(Math.abs(conBaja.lambdaVisitante - 1.265) < 1e-9); // 1,1 × 1,15
  assert.ok(conBaja.lambdaLocal < base.lambdaLocal);
  assert.ok(conBaja.lambdaVisitante > base.lambdaVisitante);
});

test('fase 2: el pleno de la jornada pendiente usa el ajuste de las fichas', () => {
  const modelo = { ratingsFinales: {} };
  const partidos = Array.from({ length: 15 }, (_, i) => ({ local: 'L' + i, visitante: 'V' + i }));
  const fichas = [{ partido: 'L14 vs V14', equipo: 'L14', futbolista: 'Uno', estado: 'baja', verificado: true }];
  const analisis = A.analizarJornadaPendiente(partidos, modelo, fichas);

  assert.strictEqual(analisis[0].marcador, null);
  assert.strictEqual(analisis[14].ajuste.local.puntos, 40);
  assert.ok(Math.abs(analisis[14].marcador.lambdaLocal - 1.26) < 1e-9); // 1,4 × 0,9
  assert.ok(Math.abs(analisis[14].marcador.lambdaVisitante - 1.155) < 1e-9); // 1,1 × 1,05
});

test('fase 2: el detalle del optimizador guarda el ajuste y la probabilidad anterior', () => {
  const modelo = {
    ratingsFinales: { Fuerte: 1600, Flojo: 1500 },
    equipos: {},
    resumen: { liga: { mediaCasa: 1.4, mediaFuera: 1.1, partidos: 0 } }
  };
  const partidos = Array.from({ length: 15 }, () => ({ local: 'Fuerte', visitante: 'Flojo' }));
  const fichas = [{ partido: 'Fuerte vs Flojo', equipo: 'Fuerte', futbolista: 'Uno', estado: 'baja', verificado: true }];
  const analisis = A.analizarJornadaPendiente(partidos, modelo, fichas);
  const optima = A.optimizarQuiniela(analisis, { columnas: 4 });

  const fila = optima.detalle[0];
  assert.strictEqual(fila.ajuste.local.puntos, 40);
  assert.strictEqual(fila.ajuste.local.aplicadas[0].futbolista, 'Uno');
  assert.strictEqual(fila.ratingBaseLocal, 1600);
  assert.strictEqual(fila.ratingLocal, 1560);
  assert.ok(fila.probsBase.p1 > fila.probs.p1);

  assert.strictEqual(optima.pleno.ajuste.local.puntos, 40);
  assert.ok(optima.pleno.marcadorBase.lambdaLocal > optima.pleno.lambdas.local);
  assert.ok(optima.pleno.lambdas.visitante > optima.pleno.marcadorBase.lambdaVisitante);
});

test('fase 2: el contexto suma y resta Elo según el % de victorias en casa o fuera', () => {
  const modelo = { ratingsFinales: { Fuerte: 1500, Flojo: 1500 } };
  const partidos = [{ local: 'Fuerte', visitante: 'Flojo' }];
  const base = A.analizarJornadaPendiente(partidos, modelo);
  const contexto = {
    fecha: '2026-12-20',
    equipos: [
      { partido: 'Fuerte vs Flojo', equipo: 'Fuerte', condicion: 'casa', porcentaje_victoria: 70, partidos: 10, otras_competiciones: [] },
      { partido: 'Fuerte vs Flojo', equipo: 'Flojo', condicion: 'fuera', porcentaje_victoria: 30, partidos: 10, otras_competiciones: [] }
    ]
  };
  const con = A.analizarJornadaPendiente(partidos, modelo, [], contexto)[0];

  assert.strictEqual(con.ajuste.local.contexto.elo, 4);
  assert.strictEqual(con.ajuste.local.contexto.puntos, -4);
  assert.strictEqual(con.ajuste.local.puntos, 0); // sin fichas
  assert.strictEqual(con.ajuste.local.total, -4);
  assert.strictEqual(con.ajuste.visitante.contexto.elo, -4);
  assert.strictEqual(con.ratingLocal, 1504);
  assert.strictEqual(con.ratingVisitante, 1496);
  assert.ok(con.probs.p1 > base[0].probs.p1);
  assert.ok(con.probs.p2 < base[0].probs.p2);
});

test('fase 2: el % de victorias tiene tope ±10 y exige al menos 5 partidos', () => {
  const aju = (porcentaje, partidos) => A.ajusteContextoFase2({
    fecha: '2026-12-20',
    equipos: [{ partido: 'A vs B', equipo: 'A', condicion: 'casa', porcentaje_victoria: porcentaje, partidos, otras_competiciones: [] }]
  }, 'A vs B', 'A');

  assert.strictEqual(aju(100, 10).elo, 10);
  assert.strictEqual(aju(0, 10).elo, -10);
  assert.strictEqual(aju(80, 10).elo, 6);
  assert.strictEqual(aju(40, 10).elo, -2);
  assert.strictEqual(aju(55, 10).elo, 1);
  assert.strictEqual(aju(52, 10).elo, 0);
  assert.strictEqual(aju(70, 5).elo, 4);
  assert.strictEqual(aju(70, 4).elo, 0); // menos de 5 partidos no cuenta
  assert.strictEqual(aju(70, null).elo, 0);
  assert.strictEqual(aju(null, 10).elo, 0);
  assert.strictEqual(A.ajusteContextoFase2(null, 'A vs B', 'A').elo, 0);
  assert.strictEqual(A.ajusteContextoFase2({ fecha: '2026-12-20', equipos: [] }, 'A vs B', 'A').elo, 0);
});

test('fase 2: cada otra competición con partido cerca resta 5 de Elo, con tope de 10', () => {
  const conComps = comps => A.ajusteContextoFase2({
    fecha: '2026-12-20',
    equipos: [{ partido: 'A vs B', equipo: 'A', condicion: 'casa', porcentaje_victoria: null, partidos: null, otras_competiciones: comps }]
  }, 'A vs B', 'A');
  const comp = (competicion, ultimo_partido, proximo_partido) => ({ competicion, ultimo_partido, proximo_partido });

  // Cuentan 7 días antes y 7 días después; 8 días ya no.
  assert.strictEqual(conComps([comp('Champions League', '2026-12-13', null)]).elo, -5);
  assert.strictEqual(conComps([comp('Champions League', null, '2026-12-27')]).elo, -5);
  assert.strictEqual(conComps([comp('Champions League', '2026-12-12', null)]).elo, 0);
  assert.strictEqual(conComps([comp('Champions League', null, '2026-12-28')]).elo, 0);
  // La misma competición cuenta una vez aunque tenga los dos partidos cerca o venga repetida.
  assert.strictEqual(conComps([comp('Champions League', '2026-12-17', '2026-12-23')]).elo, -5);
  assert.strictEqual(conComps([comp('Champions League', '2026-12-17', null), comp('Champions League', null, '2026-12-23')]).elo, -5);
  // Tres competiciones cerca: tope −10.
  const tres = conComps([
    comp('Champions League', '2026-12-17', null),
    comp('Copa del Rey', null, '2026-12-23'),
    comp('Liga nacional', '2026-12-19', null)
  ]);
  assert.strictEqual(tres.elo, -10);
  assert.strictEqual(tres.puntos, 10);
  assert.strictEqual(tres.motivos.length, 1);
  // Sin fecha de referencia o con fechas raras no hay ajuste por competiciones.
  const sinFecha = A.ajusteContextoFase2({
    equipos: [{ partido: 'A vs B', equipo: 'A', otras_competiciones: [comp('Champions League', '2026-12-17', null)] }]
  }, 'A vs B', 'A');
  assert.strictEqual(sinFecha.elo, 0);
  assert.strictEqual(conComps([comp('Champions League', '17/12/2026', null)]).elo, 0);
});

test('fase 2: cada motivo del contexto guarda su fuente', () => {
  const base = {
    partido: 'A vs B', equipo: 'A', condicion: 'casa', porcentaje_victoria: 70, partidos: 10,
    otras_competiciones: [{ competicion: 'Champions League', ultimo_partido: '2026-12-17', proximo_partido: null }],
    fuente: 'https://ejemplo.test/a-estadisticas'
  };
  const aju = A.ajusteContextoFase2({
    fecha: '2026-12-20',
    equipos: [{ ...base, fuente_calendario: 'https://ejemplo.test/a-calendario' }]
  }, 'A vs B', 'A');

  assert.strictEqual(aju.motivos.find(m => m.tipo === 'porcentaje').fuente, 'https://ejemplo.test/a-estadisticas');
  assert.strictEqual(aju.motivos.find(m => m.tipo === 'competicion').fuente, 'https://ejemplo.test/a-calendario');
  assert.strictEqual(aju.fuente, 'https://ejemplo.test/a-estadisticas');
  assert.strictEqual(aju.fuenteCalendario, 'https://ejemplo.test/a-calendario');

  // Sin fuente_calendario, las competiciones usan la fuente del equipo.
  const sinCal = A.ajusteContextoFase2({ fecha: '2026-12-20', equipos: [base] }, 'A vs B', 'A');
  assert.strictEqual(sinCal.motivos.find(m => m.tipo === 'competicion').fuente, 'https://ejemplo.test/a-estadisticas');
  assert.strictEqual(sinCal.fuenteCalendario, '');
  assert.strictEqual(A.ajusteContextoFase2(null, 'A vs B', 'A').fuenteCalendario, '');
});

test('fase 2: el contexto se suma a las fichas, tiene tope y llega al pleno', () => {
  const modelo = { ratingsFinales: { Fuerte: 1600, Flojo: 1500 } };
  const fichas = [{ partido: 'Fuerte vs Flojo', equipo: 'Fuerte', futbolista: 'Uno', estado: 'baja', verificado: true }];
  const contexto = {
    fecha: '2026-12-20',
    equipos: [
      { partido: 'Fuerte vs Flojo', equipo: 'Fuerte', condicion: 'casa', porcentaje_victoria: 0, partidos: 10,
        otras_competiciones: [
          { competicion: 'Champions League', ultimo_partido: '2026-12-17', proximo_partido: null },
          { competicion: 'Copa del Rey', ultimo_partido: null, proximo_partido: '2026-12-23' }
        ] },
      { partido: 'Fuerte vs Flojo', equipo: 'Flojo', condicion: 'fuera', porcentaje_victoria: 80, partidos: 10, otras_competiciones: [] }
    ]
  };
  const partidos = Array.from({ length: 15 }, () => ({ local: 'Fuerte', visitante: 'Flojo' }));
  const a = A.analizarJornadaPendiente(partidos, modelo, fichas, contexto);
  const soloFichas = A.analizarJornadaPendiente(partidos, modelo, fichas);

  // Fuerte: 0 % → −10 y dos competiciones → −10; el tope deja el contexto en −15 de Elo.
  assert.strictEqual(a[0].ajuste.local.contexto.elo, -15);
  assert.strictEqual(a[0].ajuste.local.contexto.puntos, 15);
  assert.strictEqual(a[0].ajuste.local.puntos, 40); // las fichas no cambian
  assert.strictEqual(a[0].ajuste.local.total, 55);
  assert.strictEqual(a[0].ratingLocal, 1600 - 55);
  // Flojo: 80 % → +6 de Elo.
  assert.strictEqual(a[0].ajuste.visitante.contexto.elo, 6);
  assert.strictEqual(a[0].ratingVisitante, 1506);
  // El pleno usa el total: Fuerte pierde más Elo que con las fichas solas y marca menos.
  assert.ok(a[14].marcador.lambdaLocal < soloFichas[14].marcador.lambdaLocal);
  assert.ok(a[14].marcadorBase);
});

test('fase 2: un contexto con Elo a favor también cambia los goles esperados del pleno', () => {
  const modelo = { ratingsFinales: {} };
  const partidos = Array.from({ length: 15 }, () => ({ local: 'Fuerte', visitante: 'Flojo' }));
  const contexto = {
    fecha: '2026-12-20',
    equipos: [{ partido: 'Fuerte vs Flojo', equipo: 'Fuerte', condicion: 'casa', porcentaje_victoria: 80, partidos: 10, otras_competiciones: [] }]
  };
  const base = A.analizarJornadaPendiente(partidos, modelo);
  const con = A.analizarJornadaPendiente(partidos, modelo, [], contexto);

  assert.strictEqual(con[14].ajuste.local.contexto.elo, 6);
  assert.ok(con[14].marcador.lambdaLocal > base[14].marcador.lambdaLocal);
  assert.ok(con[14].marcador.lambdaVisitante < base[14].marcador.lambdaVisitante);
  assert.ok(con[14].marcadorBase);

  // El detalle del optimizador y el pleno guardan el contexto para la columna «Fase 2».
  const optima = A.optimizarQuiniela(con, { columnas: 2 });
  assert.strictEqual(optima.detalle[0].ajuste.local.contexto.elo, 6);
  assert.strictEqual(optima.pleno.ajuste.local.contexto.elo, 6);
});

/* ------------------------------------------------------------------ */
/* Pronóstico guardado con Fase 2                                      */
/* ------------------------------------------------------------------ */

test('pronóstico: guarda signos y pleno con y sin Fase 2', () => {
  const modelo = {
    ratingsFinales: { Fuerte: 1600, Flojo: 1450 },
    equipos: {},
    resumen: { liga: { mediaCasa: 1.4, mediaFuera: 1.1, partidos: 0 } }
  };
  const partidos = Array.from({ length: 15 }, () => ({ local: 'Fuerte', visitante: 'Flojo' }));
  const fichas = [{ partido: 'Fuerte vs Flojo', equipo: 'Fuerte', futbolista: 'Uno', estado: 'baja', verificado: true, fuente: 'https://ejemplo.test/uno' }];
  const pr = A.crearPronostico(partidos, modelo, fichas, null, {
    jornadaId: 'cal-31', jornadaNumero: 31, fechaGuardado: '2026-12-18T10:00:00.000Z'
  });

  assert.strictEqual(pr.jornadaId, 'cal-31');
  assert.strictEqual(pr.jornadaNumero, 31);
  assert.strictEqual(pr.fechaGuardado, '2026-12-18T10:00:00.000Z');
  assert.strictEqual(pr.partidos.length, 15);
  const primero = pr.partidos[0];
  assert.strictEqual(primero.signo, '1');
  assert.strictEqual(primero.signoBase, '1');
  assert.ok(primero.probs.p1 < primero.probsBase.p1, 'la baja de Fase 2 reduce la probabilidad del local');
  assert.strictEqual(primero.ajuste.local.total, 40);
  assert.strictEqual(primero.ajuste.local.aplicadas[0].futbolista, 'Uno');
  const pleno = pr.partidos[14];
  assert.strictEqual(pleno.esPleno, true);
  assert.ok(pleno.marcador && pleno.marcador.prob > 0);
  assert.ok(pleno.marcadorBase && pleno.marcadorBase.prob > 0);
  assert.strictEqual(pleno.ajuste.local.total, 40);

  // Sin Fase 2, las probabilidades guardadas son iguales a las base.
  const sin = A.crearPronostico(partidos, modelo, [], null, { jornadaId: 'x', jornadaNumero: null });
  assert.strictEqual(sin.partidos[0].probs.p1, sin.partidos[0].probsBase.p1);
  assert.strictEqual(sin.jornadaNumero, null);
});

test('pronóstico: evalúa aciertos, pleno y efecto de la Fase 2', () => {
  const pr = {
    jornadaId: 'j31',
    jornadaNumero: 31,
    partidos: [
      // La Fase 2 cambia el signo de 1 a X y acierta (el base fallaba) → ayuda.
      { indice: 1, local: 'A', visitante: 'B', esPleno: false, signo: 'X', signoBase: '1', probSigno: 0.38, probSignoBase: 0.45,
        probs: {}, probsBase: {}, ajuste: { local: { total: 20 }, visitante: { total: 0 } } },
      // La Fase 2 no cambia el signo (1) y acierta → acierto igual.
      { indice: 2, local: 'C', visitante: 'D', esPleno: false, signo: '1', signoBase: '1', probSigno: 0.6, probSignoBase: 0.62,
        probs: {}, probsBase: {}, ajuste: { local: { total: 0 }, visitante: { total: 10 } } },
      // La Fase 2 cambia el signo de 1 a 2 y falla (el base acertaba) → perjuicio.
      { indice: 3, local: 'E', visitante: 'F', esPleno: false, signo: '2', signoBase: '1', probSigno: 0.4, probSignoBase: 0.5,
        probs: {}, probsBase: {}, ajuste: { local: { total: 35 }, visitante: { total: 0 } } },
      // Sin Fase 2 y falla.
      { indice: 4, local: 'G', visitante: 'H', esPleno: false, signo: '1', signoBase: '1', probSigno: 0.5, probSignoBase: 0.5,
        probs: {}, probsBase: {}, ajuste: { local: { total: 0 }, visitante: { total: 0 } } },
      // Pleno: la Fase 2 cambia el marcador de M-1 a 2-0 y acierta.
      { indice: 15, local: 'I', visitante: 'J', esPleno: true, signo: '1', signoBase: '1',
        marcador: { local: 2, visitante: 0, prob: 0.14 },
        marcadorBase: { local: 3, visitante: 1, prob: 0.12 },
        ajuste: { local: { total: 20 }, visitante: { total: 0 } } }
    ]
  };
  const jugados = [
    { indice: 1, local: 'A', visitante: 'B', signo: 'X' },
    { indice: 2, local: 'C', visitante: 'D', signo: '1' },
    { indice: 3, local: 'E', visitante: 'F', signo: '1' },
    { indice: 4, local: 'G', visitante: 'H', signo: '2' },
    { indice: 15, local: 'I', visitante: 'J', signo: '1', golesLocal: 2, golesVisitante: 0 }
  ];
  const ev = A.evaluarPronostico(pr, jugados);

  assert.strictEqual(ev.totalSignos, 4);
  assert.strictEqual(ev.aciertos, 2);      // partidos 1 y 2
  assert.strictEqual(ev.aciertosBase, 2);  // partidos 2 y 3
  assert.strictEqual(ev.fase2.partidos, 3);
  assert.strictEqual(ev.fase2.ayudas, 1);
  assert.strictEqual(ev.fase2.perjuicios, 1);
  assert.strictEqual(ev.fase2.aciertosIguales, 1);
  assert.strictEqual(ev.fase2.fallosIguales, 0);
  assert.strictEqual(ev.pleno.disponible, true);
  assert.strictEqual(ev.pleno.acertado, true);
  assert.strictEqual(ev.pleno.acertadoBase, false);
  assert.strictEqual(ev.detalle.length, 5);
  assert.strictEqual(ev.detalle[0].efecto, 'ayuda');
  assert.strictEqual(ev.detalle[2].efecto, 'perjuicio');
  assert.strictEqual(ev.detalle[3].efecto, 'sin-fase2');
  assert.strictEqual(ev.detalle[4].efecto, 'ayuda');

  // Pleno con M: un 4-1 real y un M-1 guardado cuentan como acierto.
  const conM = A.evaluarPronostico(
    { ...pr, partidos: [{ ...pr.partidos[4], marcador: { local: 3, visitante: 1, prob: 0.1 } }] },
    [{ indice: 15, local: 'I', visitante: 'J', golesLocal: 4, golesVisitante: 1 }]
  );
  assert.strictEqual(conM.pleno.acertado, true);

  // Sin resultados: nada evaluado y el pronóstico queda pendiente.
  const pendiente = A.evaluarPronostico(pr, []);
  assert.strictEqual(pendiente.totalSignos, 0);
  assert.strictEqual(pendiente.aciertos, 0);
  assert.strictEqual(pendiente.pleno.disponible, false);
  assert.strictEqual(pendiente.pleno.acertado, null);
});
