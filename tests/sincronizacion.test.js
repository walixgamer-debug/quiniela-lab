/* Tests de la sincronización: parser de quiniela15, API y cadena de respaldo.
   No tocan la red real: levantan servidores locales que imitan cada fuente. */
const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
const S = require('../sincronizacion/proveedores.js');

/* ------------------------------------------------------------------ */
/* Fixtures                                                            */
/* ------------------------------------------------------------------ */

function filaHtml(posicion, local, visitante, golesLocal, golesVisitante, opciones) {
  const o = opciones || {};
  const signo = golesLocal > golesVisitante ? '1' : golesLocal === golesVisitante ? 'X' : '2';
  const textoSigno = o.textoSigno === undefined ? signo : o.textoSigno;
  const sufijoGoles = o.sufijoGoles || '';
  return `<tr class="hover:bg-gray-50 transition-colors divide-x divide-gray-100">
      <td class="tnum px-1 md:px-2 py-1 md:py-2 text-center align-middle font-bold text-gray-500 text-[10px] md:text-sm">${posicion}</td>
      <td class="px-1 md:px-2 py-1 md:py-2 text-center align-middle">
          <div class="flex flex-col lg:flex-row items-center justify-center gap-1 lg:gap-3">
              <div class="flex flex-col items-center min-w-[60px]">
                  <span class="block font-medium text-slate-800 leading-tight text-[11px] md:text-base">${local}</span>
                  <span class="block text-[8px] md:text-xs text-gray-600">(1673.0)</span>
              </div>
              <span class="text-gray-300 font-bold hidden lg:block">-</span>
              <div class="flex flex-col items-center min-w-[60px]">
                  <span class="block font-medium text-slate-800 leading-tight text-[11px] md:text-base">${visitante}</span>
                  <span class="block text-[8px] md:text-xs text-gray-600">(1646.1)</span>
              </div>
          </div>
      </td>
      <td class="px-0 md:px-2 py-1 md:py-2 text-center align-middle font-bold text-sm md:text-xl text-slate-900 bg-gray-50/10">
          <span > ${o.sinMarcador ? '' : `${golesLocal} - ${golesVisitante}${sufijoGoles}`} </span>
      </td>
      <td class="px-1 md:px-2 py-1 md:py-2 text-center align-middle">
          <span class="inline-flex flex-col items-center">${textoSigno}</span>
      </td>
      <td colspan="3" class="px-2 py-1 md:py-2 text-center align-middle">
          <div class="font-bold text-base md:text-2xl">X</div>
          <div class="hidden md:flex justify-center gap-1 text-[10px] text-gray-500 mt-1 font-medium">
              <span class="w-8">36%</span><span class="text-gray-300">|</span><span class="w-8">39%</span>
          </div>
      </td>
  </tr>
  <tr class="matchinfo bg-gray-50/80 hidden border-y border-gray-100" id="forecastDetails${posicion}">
      <td class="px-2 py-4 border-r border-gray-100">&nbsp;</td>
      <td colspan="8" class="px-4 py-2 align-top">
          <div class="flex items-center gap-2 text-xs text-slate-700"><span class="font-bold">45'</span></div>
      </td>
  </tr>`;
}

const MARCADORES = [[1, 2], [2, 2], [3, 0], [0, 1], [1, 1]];

function paginaHtml(numero, cantidad) {
  const filas = [];
  for (let i = 1; i <= cantidad; i++) {
    const [golesLocal, golesVisitante] = MARCADORES[(i - 1) % MARCADORES.length];
    filas.push(filaHtml(i, 'Equipo' + i, 'Rival' + i, golesLocal, golesVisitante));
  }
  return `<!DOCTYPE html><html><body>
    <h1>Resultados quiniela jornada ${numero}</h1>
    <table class="min-w-full divide-y divide-gray-200">
      <thead><tr><th>#</th><th>Partido</th><th>Goles</th><th>SIGNO</th></tr></thead>
      <tbody class="bg-white divide-y divide-gray-200 text-sm md:text-base">
        ${filas.join('\n')}
      </tbody>
    </table>
  </body></html>`;
}

function filaCalendario(posicion, local, visitante) {
  return `<tr class="hover:bg-gray-50 transition-colors divide-x divide-gray-100">
      <td class="tnum px-0.5 md:px-2 py-1 md:py-2 text-center align-middle font-light text-gray-600">${posicion}</td>
      <td class="px-0.5 md:px-2 py-1 md:py-2 text-center align-middle">
          <span class="block font-normal text-slate-800 leading-tight text-[11px] md:text-base">${local}</span>
          <span class="block text-[8px] md:text-xs text-gray-600">(1622.8)</span>
      </td>
      <td class="px-0.5 md:px-2 py-1 md:py-2 text-center align-middle">
          <span class="block font-normal text-slate-800 leading-tight text-[11px] md:text-base">${visitante}</span>
          <span class="block text-[8px] md:text-xs text-gray-600">(1655.4)</span>
      </td>
      <td class="hidden md:table-cell px-2 py-1 md:py-2 text-center align-middle text-gray-500 font-medium">14</td>
      <td class="px-0.5 md:px-2 py-1 md:py-2 text-center align-middle">
          <span class="text-base md:text-xl font-bold text-slate-800">X</span>
      </td>
  </tr>
  <tr class="matchinfo bg-gray-50/80 hidden"><td colspan="8">&nbsp;</td></tr>`;
}

function paginaCalendario(numero, cantidad) {
  const filas = [];
  for (let i = 1; i <= cantidad; i++) filas.push(filaCalendario(i, 'Local' + i, 'Visita' + i));
  return `<!DOCTYPE html><html><body>
    <h1>Jornada ${numero}</h1>
    <table>
      <thead><tr><th>#</th><th>Local</th><th>Visita</th><th>Histórico</th><th>Pronósticos</th></tr></thead>
      <tbody>${filas.join('\n')}</tbody>
    </table>
  </body></html>`;
}

function sorteoApi(numero, fecha) {
  return {
    drawId: 'D' + numero,
    drawDate: fecha,
    numero,
    resultData: {
      partidos: Array.from({ length: 15 }, (_, i) => ({
        posicion: i + 1,
        local: 'Local ' + i,
        visitante: 'Visitante ' + i,
        signo: ['1', 'X', '2'][i % 3],
        marcador: i % 3 === 0 ? '2 - 0' : (i % 3 === 1 ? '1 - 1' : '0 - 3')
      }))
    }
  };
}

/* Servidor de pruebas que imita a los dos proveedores. */
function levantarMock() {
  const estado = {
    apiModo: 'ok',
    webModo: 'ok',
    maxJornada: 3,
    llamadasApi: 0,
    llamadasWeb: 0
  };

  const servidor = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');

    if (url.pathname.endsWith('/results/quiniela/range')) {
      estado.llamadasApi += 1;
      if (req.headers['x-api-key'] !== 'clave-de-prueba') {
        res.writeHead(401).end('sin clave');
        return;
      }
      if (estado.apiModo === 'error') {
        res.writeHead(500).end('boom');
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true, data: [sorteoApi(1, '2026-09-13'), sorteoApi(2, '2026-09-20')] }));
      return;
    }

    if (url.pathname.startsWith('/resultados-quiniela/')) {
      estado.llamadasWeb += 1;
      const numero = Number(url.pathname.split('/').pop());
      if (estado.webModo === 'error') {
        res.writeHead(503).end('caido');
        return;
      }
      if (numero > estado.maxJornada) {
        res.writeHead(404).end('no existe');
        return;
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(paginaHtml(numero, 15));
      return;
    }

    res.writeHead(404).end('no');
  });

  return new Promise(resolver => {
    servidor.listen(0, '127.0.0.1', () => {
      const base = 'http://127.0.0.1:' + servidor.address().port;
      resolver({ servidor, base, estado });
    });
  });
}

function rutaCacheTemporal() {
  return path.join(os.tmpdir(), 'quiniela-cache-' + process.pid + '-' + Math.random().toString(36).slice(2) + '.json');
}

/* ------------------------------------------------------------------ */
/* Parser de quiniela15                                                */
/* ------------------------------------------------------------------ */

test('interpretarQuiniela15: 15 partidos, signos por marcador y filas ocultas ignoradas', () => {
  const html = paginaHtml(7, 15);
  const jornada = S.interpretarQuiniela15(html, 7);

  assert.ok(jornada, 'devuelve una jornada');
  assert.strictEqual(jornada.numero, 7);
  assert.strictEqual(jornada.partidos.length, 15, 'ignora la fila matchinfo de cada partido');
  assert.strictEqual(jornada.partidos[0].local, 'Equipo1');
  assert.strictEqual(jornada.partidos[0].visitante, 'Rival1');
  // Equipo1 1 - 2 Rival1 -> gana el visitante
  assert.strictEqual(jornada.partidos[0].signo, '2');
  assert.strictEqual(jornada.partidos[0].golesLocal, 1);
  assert.strictEqual(jornada.partidos[0].golesVisitante, 2);
  assert.strictEqual(jornada.partidos[1].signo, 'X', 'empate 2-2');
  assert.strictEqual(jornada.partidos[2].signo, '1', 'victoria local 3-0');
  assert.strictEqual(jornada.partidos[3].signo, '2', 'victoria visitante 0-1');
});

test('interpretarQuiniela15: partido sorteado y celda de signo con el marcador', () => {
  const filas = [];
  for (let i = 1; i <= 15; i++) {
    const [gl, gv] = (i === 1 || i === 3) ? [0, 0] : MARCADORES[(i - 1) % MARCADORES.length];
    let opciones = {};
    if (i === 1) opciones = { sufijoGoles: '* * sorteado', textoSigno: 'X* * sorteado' };
    if (i === 2) opciones = { textoSigno: `${gl}-${gv}` };
    if (i === 3) opciones = { sufijoGoles: '* * sorteado', textoSigno: '1* * sorteado' };
    filas.push(filaHtml(i, 'Equipo' + i, 'Rival' + i, gl, gv, opciones));
  }
  const jornada = S.interpretarQuiniela15(`<table><tbody>${filas.join('')}</tbody></table>`, 1);

  assert.ok(jornada);
  assert.strictEqual(jornada.partidos.length, 15, 'el partido aplazado no se pierde');
  assert.strictEqual(jornada.partidos[0].signo, 'X', 'signo sorteado X con 0-0');
  assert.strictEqual(jornada.partidos[0].golesLocal, 0);
  assert.strictEqual(jornada.partidos[0].golesVisitante, 0);
  assert.strictEqual(jornada.partidos[1].signo, 'X', 'celda "2-2" -> se deduce empate');
  assert.strictEqual(jornada.partidos[2].signo, '1', 'manda el signo oficial sorteado');
});

test('interpretarQuiniela15: sin marcador no hay resultado (no confunde pronóstico)', () => {
  const filas = [];
  for (let i = 1; i <= 15; i++) {
    const [gl, gv] = MARCADORES[(i - 1) % MARCADORES.length];
    filas.push(i === 15
      ? filaHtml(i, 'Equipo15', 'Rival15', 0, 0, { sinMarcador: true, textoSigno: '1' })
      : filaHtml(i, 'Equipo' + i, 'Rival' + i, gl, gv));
  }
  const jornada = S.interpretarQuiniela15(`<table><tbody>${filas.join('')}</tbody></table>`, 2);

  assert.ok(jornada);
  assert.strictEqual(jornada.partidos.length, 15, 'mantiene las 15 casillas');
  assert.strictEqual(jornada.partidos[14].signo, '', 'sin marcador el signo queda vacío');
  assert.strictEqual(jornada.partidos[14].golesLocal, '');
});

test('interpretarQuiniela15: jornada a medias no se importa', () => {
  const filas = [];
  for (let i = 1; i <= 15; i++) {
    const [gl, gv] = MARCADORES[(i - 1) % MARCADORES.length];
    filas.push(filaHtml(i, 'Equipo' + i, 'Rival' + i, gl, gv, i > 5 ? { sinMarcador: true, textoSigno: '1' } : {}));
  }
  assert.strictEqual(S.interpretarQuiniela15(`<table><tbody>${filas.join('')}</tbody></table>`, 3), null);
});

test('interpretarQuiniela15: descarta páginas sin tabla de resultados', () => {
  assert.strictEqual(S.interpretarQuiniela15('<html><body>sin tabla</body></html>', 1), null);
  assert.strictEqual(S.interpretarQuiniela15(paginaHtml(1, 4), 1), null, 'menos de 10 partidos');
});

test('interpretarCalendario: saca los 15 partidos de una jornada sin jugar', () => {
  const jornada = S.interpretarCalendario(paginaCalendario(20, 15), 20);
  assert.ok(jornada);
  assert.strictEqual(jornada.id, 'cal-20');
  assert.strictEqual(jornada.numero, 20);
  assert.strictEqual(jornada.partidos.length, 15);
  assert.deepStrictEqual(
    [jornada.partidos[0].local, jornada.partidos[0].visitante],
    ['Local1', 'Visita1']
  );
  assert.ok(jornada.partidos.every(p => p.signo === '' && p.golesLocal === ''), 'sin resultados no hay signo');
  assert.strictEqual(jornada.partidos[0].pronostico, 'X', 'guarda el pronóstico del proveedor como dato aparte');
  assert.strictEqual(jornada.partidos[0].signo, '', 'pero no lo convierte en resultado');
  assert.ok(jornada.partidos.every(p => /^[1X2]$/.test(p.pronostico)), 'un pronóstico limpio por partido');
});

test('interpretarCalendario: no confunde una jornada jugada con un calendario', () => {
  assert.strictEqual(S.interpretarCalendario(paginaHtml(7, 15), 7), null);
  assert.strictEqual(S.interpretarCalendario(paginaCalendario(21, 4), 21), null, 'menos de 10 partidos');
});

test('proveedorCalendario: devuelve la primera jornada no jugada', async () => {
  const servidor = http.createServer((req, res) => {
    const numero = Number(new URL(req.url, 'http://localhost').pathname.split('/').pop());
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(numero >= 4 ? paginaCalendario(numero, 15) : paginaHtml(numero, 15));
  });
  await new Promise(resolver => servidor.listen(0, '127.0.0.1', resolver));
  const base = 'http://127.0.0.1:' + servidor.address().port;
  try {
    const jornada = await S.proveedorCalendario({
      desdeJornada: 3,
      hastaJornada: 7,
      config: { urlQuiniela15: base + '/resultados-quiniela/', pausa: 0 }
    });
    assert.strictEqual(jornada.numero, 4, 'la 3 ya está jugada, la 4 es la próxima');
    assert.strictEqual(jornada.partidos.length, 15);
  } finally {
    servidor.close();
  }
});

/* ------------------------------------------------------------------ */
/* Normalización de la API                                             */
/* ------------------------------------------------------------------ */

test('API: normaliza sorteos y saca goles del marcador', () => {
  const jornada = S.normalizarSorteo(sorteoApi(5, '2026-10-04'));
  assert.ok(jornada);
  assert.strictEqual(jornada.numero, 5);
  assert.strictEqual(jornada.fecha, '2026-10-04');
  assert.strictEqual(jornada.partidos.length, 15);
  assert.deepStrictEqual(
    { local: jornada.partidos[0].local, signo: jornada.partidos[0].signo, gl: jornada.partidos[0].golesLocal },
    { local: 'Local 0', signo: '1', gl: 2 }
  );
});

test('API: acepta respuestas con formas distintas', () => {
  const suelto = S.extraerSorteos(sorteoApi(1, '2026-09-13'));
  assert.strictEqual(suelto.length, 1);

  const array = S.extraerSorteos({ data: [sorteoApi(1, '2026-09-13'), sorteoApi(2, '2026-09-20')] });
  assert.strictEqual(array.length, 2);

  const anidado = S.extraerSorteos({ data: { results: [sorteoApi(3, '2026-09-27')] } });
  assert.strictEqual(anidado.length, 1);
  assert.strictEqual(anidado[0].numero, 3);

  const sinPartidos = S.normalizarSorteo({ drawId: 'x', resultData: { partidos: [] } });
  assert.strictEqual(sinPartidos, null);
});

/* ------------------------------------------------------------------ */
/* Cadena de proveedores                                               */
/* ------------------------------------------------------------------ */

test('sincronizar: usa la web pública cuando no hay clave de API', async () => {
  const { servidor, base, estado } = await levantarMock();
  try {
    const resultado = await S.sincronizar({
      desdeJornada: 1,
      hastaJornada: 3,
      config: {
        claveLoterias: '',
        urlQuiniela15: base + '/resultados-quiniela/',
        rutaCache: rutaCacheTemporal(),
        pausa: 0
      }
    });
    assert.strictEqual(resultado.ok, true);
    assert.strictEqual(resultado.origen, 'quiniela15');
    assert.strictEqual(resultado.jornadas.length, 3);
    assert.strictEqual(resultado.informe.length, 1, 'sin clave no se intenta la API');
    assert.strictEqual(estado.llamadasApi, 0);
    assert.strictEqual(estado.llamadasWeb, 3);
    assert.deepStrictEqual(resultado.jornadas.map(j => j.numero), [1, 2, 3]);
  } finally {
    servidor.close();
  }
});

test('sincronizar: prefiere la API cuando hay clave', async () => {
  const { servidor, base, estado } = await levantarMock();
  try {
    const resultado = await S.sincronizar({
      desdeJornada: 1,
      hastaJornada: 3,
      config: {
        claveLoterias: 'clave-de-prueba',
        baseLoterias: base + '/api/v1',
        urlQuiniela15: base + '/resultados-quiniela/',
        rutaCache: rutaCacheTemporal(),
        pausa: 0
      },
      desdeFecha: '2026-08-01',
      hastaFecha: '2026-11-01'
    });
    assert.strictEqual(resultado.origen, 'loterias-api');
    assert.strictEqual(resultado.jornadas.length, 2);
    assert.strictEqual(estado.llamadasApi, 1);
    assert.strictEqual(estado.llamadasWeb, 0, 'no hace falta la web si la API responde');
  } finally {
    servidor.close();
  }
});

test('sincronizar: si la API falla, cae a la web pública', async () => {
  const { servidor, base, estado } = await levantarMock();
  estado.apiModo = 'error';
  try {
    const resultado = await S.sincronizar({
      desdeJornada: 1,
      hastaJornada: 2,
      config: {
        claveLoterias: 'clave-de-prueba',
        baseLoterias: base + '/api/v1',
        urlQuiniela15: base + '/resultados-quiniela/',
        rutaCache: rutaCacheTemporal(),
        pausa: 0
      }
    });
    assert.strictEqual(resultado.ok, true);
    assert.strictEqual(resultado.origen, 'quiniela15');
    assert.strictEqual(resultado.jornadas.length, 2);
    const api = resultado.informe.find(i => i.proveedor === 'loterias-api');
    assert.strictEqual(api.ok, false);
    assert.match(api.motivo, /HTTP 500/);
  } finally {
    servidor.close();
  }
});

test('sincronizar: para en la última jornada publicada (404)', async () => {
  const { servidor, base } = await levantarMock();
  try {
    const resultado = await S.sincronizar({
      desdeJornada: 1,
      hastaJornada: 10,
      config: { claveLoterias: '', urlQuiniela15: base + '/resultados-quiniela/', rutaCache: rutaCacheTemporal(), pausa: 0 }
    });
    assert.strictEqual(resultado.jornadas.length, 3, 'solo existen 3 jornadas en el mock');
    assert.strictEqual(resultado.informe[0].parcial, false);
  } finally {
    servidor.close();
  }
});

test('sincronizar: si todo falla, devuelve la última copia guardada', async () => {
  const cache = rutaCacheTemporal();
  const { servidor, base, estado } = await levantarMock();
  try {
    const config = { claveLoterias: '', urlQuiniela15: base + '/resultados-quiniela/', rutaCache: cache, pausa: 0 };
    const primera = await S.sincronizar({ desdeJornada: 1, hastaJornada: 2, config });
    assert.strictEqual(primera.jornadas.length, 2);
    assert.ok(fs.existsSync(cache), 'guarda la copia buena');

    estado.webModo = 'error';
    const segunda = await S.sincronizar({ desdeJornada: 1, hastaJornada: 2, config });
    assert.strictEqual(segunda.ok, true);
    assert.strictEqual(segunda.origen, 'cache');
    assert.strictEqual(segunda.desdeCache, true);
    assert.strictEqual(segunda.jornadas.length, 2);
    assert.ok(segunda.informe.some(i => i.proveedor === 'cache' && i.ok));
  } finally {
    servidor.close();
    if (fs.existsSync(cache)) fs.unlinkSync(cache);
  }
});

test('estadoProveedores: informa sin exponer la clave', () => {
  const anterior = process.env.LOTERIAS_API_KEY;
  process.env.LOTERIAS_API_KEY = 'secreto-que-no-debe-salir';
  try {
    const estado = S.estadoProveedores();
    assert.strictEqual(estado.api.configurado, true);
    const texto = JSON.stringify(estado);
    assert.ok(!texto.includes('secreto-que-no-debe-salir'), 'la clave no aparece en el estado');
    assert.ok(texto.includes('quiniela15'));
  } finally {
    if (anterior === undefined) delete process.env.LOTERIAS_API_KEY;
    else process.env.LOTERIAS_API_KEY = anterior;
  }
});
