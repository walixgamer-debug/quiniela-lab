/* Genera datos de ejemplo SIMULADOS para probar la app sin datos reales.
   Uso: node scripts/generar-ejemplo.mjs
   Salida: datos/ejemplo.json y js/ejemplo.js                        */
import { writeFileSync, mkdirSync } from 'node:fs';

function mulberry32(semilla) {
  let a = semilla >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rnd = mulberry32(20261104);

// nombre, ataque (multiplicador de goles a favor), defensa (multiplicador de goles en contra)
const EQUIPOS = [
  ['Real Madrid', 1.55, 0.80], ['Barcelona', 1.50, 0.82], ['Atlético de Madrid', 1.20, 0.72],
  ['Athletic Club', 1.05, 0.88], ['Villarreal', 1.18, 0.95], ['Real Betis', 1.10, 0.95],
  ['Real Sociedad', 1.00, 0.92], ['Sevilla', 0.95, 1.00], ['Valencia', 0.92, 1.00],
  ['Celta de Vigo', 0.98, 1.02], ['Rayo Vallecano', 0.88, 1.00], ['Osasuna', 0.85, 0.98],
  ['Getafe', 0.80, 0.95], ['Mallorca', 0.82, 0.98], ['Alavés', 0.80, 1.00],
  ['Espanyol', 0.82, 1.05], ['Girona', 0.90, 1.08], ['Elche', 0.78, 1.05],
  ['Levante', 0.75, 1.15], ['Real Oviedo', 0.72, 1.15], ['Racing de Santander', 0.95, 1.05],
  ['Sporting de Gijón', 0.85, 1.08], ['Real Zaragoza', 0.82, 1.10], ['Almería', 0.88, 1.05],
  ['Granada', 0.80, 1.10], ['Cádiz', 0.75, 1.08], ['Huesca', 0.74, 1.12],
  ['Leganés', 0.78, 1.06], ['Deportivo de La Coruña', 0.86, 1.08], ['Málaga', 0.76, 1.10]
];

function poisson(lambda, u) {
  let L = Math.exp(-lambda);
  let k = 0;
  let p = 1;
  do {
    k++;
    p *= u();
  } while (p > L);
  return k - 1;
}

// Calendario round-robin (método del círculo) para 30 equipos: 15 partidos por jornada.
function calendario(equipos, jornadas) {
  const lista = equipos.slice();
  const n = lista.length;
  const rondas = [];
  for (let r = 0; r < jornadas; r++) {
    const partidos = [];
    for (let i = 0; i < n / 2; i++) {
      const a = lista[i];
      const b = lista[n - 1 - i];
      partidos.push(r % 2 === 0 ? [a[0], b[0]] : [b[0], a[0]]);
    }
    rondas.push(partidos);
    // rotar manteniendo el primero fijo
    lista.splice(1, 0, lista.pop());
  }
  return rondas;
}

const fuerza = Object.fromEntries(EQUIPOS.map(([n, a, d]) => [n, { ataque: a, defensa: d }]));
const rondas = calendario(EQUIPOS, 9);
const fechas = ['2026-09-13', '2026-09-20', '2026-09-27', '2026-10-04', '2026-10-11',
  '2026-10-18', '2026-10-25', '2026-11-01', '2026-11-08'];

const jornadas = rondas.map((partidos, idx) => {
  const jugada = idx < 8; // la novena queda pendiente, para el optimizador
  const filas = partidos.map(([local, visitante]) => {
    if (!jugada) return { local, visitante, signo: '', golesLocal: '', golesVisitante: '' };
    const fl = fuerza[local];
    const fv = fuerza[visitante];
    const lambdaLocal = 1.42 * fl.ataque * fv.defensa;
    const lambdaVisitante = 1.10 * fv.ataque * fl.defensa;
    const gl = poisson(lambdaLocal, rnd);
    const gv = poisson(lambdaVisitante, rnd);
    return {
      local,
      visitante,
      signo: gl > gv ? '1' : (gl === gv ? 'X' : '2'),
      golesLocal: gl,
      golesVisitante: gv
    };
  });
  return {
    id: 'demo-' + (idx + 1),
    numero: 12 + idx,
    fecha: fechas[idx],
    partidos: filas
  };
});

const datos = {
  aviso: 'Datos SIMULADOS de ejemplo (8 jornadas jugadas + 1 pendiente). No son resultados reales: sirven para probar la app. Impórtalos o cárgalos desde el botón "Datos de ejemplo".',
  jornadas
};

mkdirSync('datos', { recursive: true });
writeFileSync('datos/ejemplo.json', JSON.stringify(datos, null, 2) + '\n', 'utf8');
mkdirSync('js', { recursive: true });
writeFileSync('js/ejemplo.js', 'window.QUNIELA_EJEMPLO = ' + JSON.stringify(datos) + ';\n', 'utf8');

const partidos = jornadas.reduce((acc, j) => acc + j.partidos.length, 0);
console.log(`OK: ${jornadas.length} jornadas, ${partidos} partidos, ${EQUIPOS.length} equipos`);
