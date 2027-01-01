/* =====================================================================
   Quiniela Lab · interfaz
   ===================================================================== */
(function () {
  'use strict';

  const A = window.Analisis;
  const F2 = window.Fase2;
  const PRECIO = A.CONFIG.PRECIO_COLUMNA;

  let usuarioActual = null;       // { id, nombre, rol: 'admin' | 'usuario' }
  function esAdmin() { return Boolean(usuarioActual && usuarioActual.rol === 'admin'); }

  let estado = { jornadas: [], quinielas: [], actualizado: '' };
  let modelo = A.construirModelo([]);
  let equipos = [];
  let evaluaciones = [];
  let diagnostico = null;
  let consejo = null;             // { jornadaId, resultado } de la última revisión

  let editor = null;               // { jornadaId, signos: [] }
  let resultadoOptimizador = null;
  let fase2 = { jornadaId: '', fechaCierre: '', jornadaNumero: null, prompts: [], respuestas: {} };
  let filtroFase2 = 'todas';
  let pronosticos = [];           // pronósticos guardados (solo administrador)
  const ESTADO_FASE2 = {
    baja: { texto: 'baja', clase: 'etiqueta-fallo' },
    duda: { texto: 'duda', clase: 'etiqueta-sorpresa' },
    sancionada: { texto: 'sanción', clase: 'etiqueta-fallo' },
    seleccion: { texto: 'selección', clase: 'etiqueta-sorpresa' },
    alta: { texto: 'alta', clase: 'etiqueta-acierto' }
  };
  const seleccion = { orden: 'riesgo', jornadaQ: '', pendiente: '' };

  /* ------------------------------ utilidades ------------------------- */
  const $ = (sel, raiz) => (raiz || document).querySelector(sel);

  function esc(valor) {
    return String(valor === null || valor === undefined ? '' : valor)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function fechaTexto(fecha) {
    if (!fecha) return 'sin fecha';
    const partes = String(fecha).split('-');
    if (partes.length !== 3) return String(fecha);
    return `${partes[2]}/${partes[1]}/${partes[0]}`;
  }

  function etiquetaJornada(jornada) {
    if (!jornada) return 'Jornada';
    const numero = jornada.numero;
    if (numero !== '' && numero !== null && numero !== undefined) return 'Jornada ' + numero;
    return 'Jornada del ' + fechaTexto(jornada.fecha);
  }

  function pct(valor, decimales) {
    if (valor === null || valor === undefined || Number.isNaN(valor)) return '—';
    return (valor * 100).toFixed(decimales === undefined ? 0 : decimales) + '%';
  }

  function plural(n, uno, varios) {
    return Number(n) === 1 ? uno : varios;
  }

  function num(valor) {
    return Number(valor || 0).toLocaleString('es-ES', { maximumFractionDigits: 2 });
  }

  function euros(valor) {
    return Number(valor || 0).toLocaleString('es-ES', {
      style: 'currency', currency: 'EUR', maximumFractionDigits: 2
    });
  }

  function probTexto(p) {
    if (!Number.isFinite(p) || p <= 0) return '0%';
    if (p >= 0.99995) return '≈100%';
    if (p >= 0.01) return (p * 100).toFixed(2) + '%';
    if (p >= 0.0001) return (p * 100).toFixed(4) + '%';
    return '1 entre ' + Math.round(1 / p).toLocaleString('es-ES');
  }

  function vecesTexto(p) {
    if (!Number.isFinite(p) || p <= 0) return '—';
    return '1 de cada ' + Math.round(1 / p).toLocaleString('es-ES');
  }

  function signoHtml(signo) {
    if (!signo) return '<span class="signo" style="opacity:.35">–</span>';
    return `<span class="signo signo-${esc(signo)}">${esc(signo)}</span>`;
  }

  function fijarSelect(select, valor) {
    if (valor) select.value = valor;
    if (!select.value && select.options.length) select.selectedIndex = 0;
    return select.value;
  }

  /* ------------------------------ almacenamiento --------------------- */
  // Los datos viven en la base SQLite del servidor local (datos/quiniela.db).
  // La sesión va en una cookie HttpOnly: el JavaScript de la página no la ve.
  let cambiosLocales = 0;
  let guardandoServidor = false;
  let pendienteServidor = false;
  let avisoFalloGuardado = false;

  function ponerEstadoGuardado(texto) {
    const aviso = $('#estado-guardado');
    if (aviso) aviso.textContent = texto;
  }

  function pedirJson(url) {
    return fetch(url, { cache: 'no-store' }).then(respuesta => {
      if (!respuesta.ok) throw new Error('HTTP ' + respuesta.status);
      return respuesta.json();
    });
  }

  function enviarJson(url, cuerpo, metodo) {
    return fetch(url, {
      method: metodo || 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(cuerpo),
      cache: 'no-store'
    }).then(async respuesta => {
      const datos = await respuesta.json().catch(() => ({}));
      if (!respuesta.ok) throw new Error(datos.error || ('HTTP ' + respuesta.status));
      return datos;
    });
  }

  /** Guarda en la base local: el administrador sube jornadas y quinielas; un usuario, solo sus quinielas. */
  function guardarEstadoServidor() {
    if (location.protocol === 'file:' || !usuarioActual) return;
    if (guardandoServidor) {
      pendienteServidor = true;
      return;
    }
    guardandoServidor = true;
    const sello = estado.actualizado;
    const tareas = [enviarJson('/api/quinielas', { quinielas: estado.quinielas, actualizado: sello })];
    if (esAdmin()) {
      tareas.push(enviarJson('/api/jornadas', { jornadas: estado.jornadas, actualizado: sello }));
    }
    Promise.all(tareas).then(() => {
      avisoFalloGuardado = false;
      const vacio = !estado.jornadas.length && !estado.quinielas.length;
      ponerEstadoGuardado(vacio ? 'Sin datos guardados' : 'Guardado en la base local');
    }).catch(error => {
      if (!avisoFalloGuardado) {
        console.warn('No se pudo guardar en la base local:', error);
        avisoFalloGuardado = true;
      }
      ponerEstadoGuardado('No se pudo guardar: ' + error.message);
    }).finally(() => {
      guardandoServidor = false;
      if (pendienteServidor) {
        pendienteServidor = false;
        guardarEstadoServidor();
      }
    });
  }

  function guardarEstado() {
    cambiosLocales += 1;
    estado.actualizado = new Date().toISOString();
    ponerEstadoGuardado('Guardando en la base local…');
    guardarEstadoServidor();
    return true;
  }

  /** Lee de la base local las jornadas comunes y las quinielas de la sesión. */
  async function cargarEstadoServidor() {
    const [datosJornadas, datosQuinielas] = await Promise.all([
      pedirJson('/api/jornadas'),
      pedirJson('/api/quinielas')
    ]);
    if (!datosJornadas || !Array.isArray(datosJornadas.jornadas) ||
        !datosQuinielas || !Array.isArray(datosQuinielas.quinielas)) {
      throw new Error('El servidor no devolvió jornadas y quinielas.');
    }
    estado = {
      jornadas: datosJornadas.jornadas,
      quinielas: datosQuinielas.quinielas,
      actualizado: new Date().toISOString()
    };
    editor = null;
    resultadoOptimizador = null;
    consejo = null;
  }

  function recalcular() {
    modelo = A.construirModelo(estado.jornadas);
    equipos = A.diagnosticarEquipos(modelo);
    estado.quinielas = estado.quinielas.filter(q => (modelo.porJornada[q.jornadaId] || []).length > 0);
    evaluaciones = estado.quinielas
      .map(q => A.evaluarQuiniela(q, modelo))
      .filter(Boolean);
    diagnostico = A.diagnosticoGlobal(evaluaciones.filter(evaluacionPropia));
  }

  function refrescar() {
    recalcular();
    render();
  }

  /* ------------------------------ render general --------------------- */
  function render() {
    renderJornadas();
    renderRangoSync();
    renderEquipos();
    renderQuinielas();
    renderMetodos();
    const r = modelo.resumen;
    $('#chip-datos').textContent = r.partidos
      ? `${r.jornadas} jornadas · ${r.partidos} partidos`
      : 'Sin datos';
    $('#chip-datos').className = r.partidos ? 'chip' : 'chip neutro';
  }

  /* ------------------------------ pestañas --------------------------- */
  function activarTab(nombre) {
    Array.from(document.querySelectorAll('.tab')).forEach(b => {
      b.classList.toggle('activo', b.dataset.tab === nombre);
    });
    Array.from(document.querySelectorAll('.panel')).forEach(p => {
      p.classList.toggle('activo', p.id === 'panel-' + nombre);
    });
  }

  /* ------------------------------ jornadas --------------------------- */
  function renderJornadas() {
    const r = modelo.resumen;
    const cont = $('#lista-jornadas');

    if (!r.partidos && r.jornadasPendientes === 0) {
      $('#resumen-datos').innerHTML = '<div class="vacio">Aún no hay datos. Carga el ejemplo o importa tus jornadas.</div>';
    } else {
      $('#resumen-datos').innerHTML = [
        dato('Jornadas jugadas', num(r.jornadas), 'con resultados'),
        dato('Partidos', num(r.partidos), 'analizados'),
        dato('Equipos', num(r.equipos), 'con datos'),
        dato('Sorpresas por jornada', num(r.mediaSorpresasPorJornada), `${pct(r.tasaSorpresa)} de los partidos`, 'aviso')
      ].join('');
    }

    const ordenadas = estado.jornadas.slice().sort((a, b) => {
      const f = String(a.fecha || '').localeCompare(String(b.fecha || ''));
      return f !== 0 ? f : (Number(a.numero) || 0) - (Number(b.numero) || 0);
    });

    if (!ordenadas.length) {
      cont.innerHTML = '<div class="vacio">No hay jornadas todavía. Usa «Cargar datos de ejemplo» para ver la app funcionando.</div>';
      return;
    }

    cont.innerHTML = ordenadas.map(tarjetaJornada).join('');
  }

  function dato(etiqueta, valor, detalle, clase) {
    return `<div class="dato ${clase || ''}">
      <div class="etiqueta">${esc(etiqueta)}</div>
      <div class="valor">${esc(valor)}</div>
      ${detalle ? `<div class="detalle">${esc(detalle)}</div>` : ''}
    </div>`;
  }

  function tarjetaJornada(jornada) {
    const jugados = modelo.porJornada[jornada.id] || [];
    const porIndice = new Map(jugados.map(p => [p.indice, p]));
    const sorpresas = jugados.filter(p => p.esSorpresa).length;
    const pendiente = jugados.length === 0;

    const filas = (jornada.partidos || [])
      .map((m, i) => ({ m, indice: i + 1, modelo: porIndice.get(i + 1) }))
      .filter(f => f.m && f.m.local && f.m.visitante)
      .map(f => {
        const p = f.modelo;
        const signo = p ? p.signo : String(f.m.signo || '').toUpperCase();
        const goles = p && p.golesLocal !== null && p.golesVisitante !== null
          ? `${p.golesLocal}-${p.golesVisitante}`
          : '—';
        const prediccion = p
          ? `<span class="signo-texto">${esc(p.signoProbable)}</span> <span style="color:var(--tenue)">${pct(p.probSignoProbable)}</span>`
          : '<span style="color:var(--tenue)">—</span>';
        return `<tr>
          <td class="num" style="color:var(--tenue);width:34px">${f.indice}</td>
          <td><span class="equipo">${esc(f.m.local)}</span> <span style="color:var(--tenue)">vs</span> ${esc(f.m.visitante)}</td>
          <td>${signoHtml(signo)}${f.indice >= 15 ? ' <span class="etiqueta-mini" style="background:rgba(47,208,122,.14);color:#a9f5c9">pleno</span>' : ''}</td>
          <td class="num">${esc(goles)}</td>
          <td class="num">${prediccion}</td>
          <td style="width:90px">${p && p.esSorpresa ? '<span class="etiqueta-mini etiqueta-sorpresa">sorpresa</span>' : ''}</td>
        </tr>`;
      }).join('');

    return `<article class="tarjeta">
      <div class="cabecera-tarjeta">
        <div>
          <div class="titulo">${esc(etiquetaJornada(jornada))}</div>
          <div class="sub">${jugados.length} partidos analizados${pendiente ? ' · pendiente de jugar' : ''}</div>
        </div>
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
          ${pendiente ? '<span class="chip neutro">pendiente</span>' : ''}
          ${!pendiente && sorpresas ? `<span class="chip ambar">${sorpresas} sorpresas</span>` : ''}
          ${!pendiente ? `<span class="chip neutro">${pct(jugados.length ? sorpresas / jugados.length : 0)} sorpresas</span>` : ''}
          <button class="boton peligro" data-accion="borrar-jornada" data-id="${esc(jornada.id)}">Eliminar</button>
        </div>
      </div>
      <div class="tabla-scroll">
        <table class="tabla">
          <thead><tr><th></th><th>Partido</th><th>Resultado</th><th class="num">Goles</th><th class="num">Elo propio</th><th></th></tr></thead>
          <tbody>${filas}</tbody>
        </table>
      </div>
      <p class="nota" style="margin:10px 4px 0">
        «Resultado» y «Goles» vienen de quiniela15. «Elo propio» es el pronóstico de esta app,
        calculado solo con los resultados anteriores al partido. No son los pronósticos de quiniela15.
      </p>
    </article>`;
  }

  /* ------------------------------ equipos ---------------------------- */
  const COMPARADORES = {
    riesgo: (a, b) => b.riesgo - a.riesgo,
    fallo: (a, b) => (b.tasaFallo === null ? -1 : b.tasaFallo) - (a.tasaFallo === null ? -1 : a.tasaFallo),
    imprevisible: (a, b) => b.tasaImprevisible - a.tasaImprevisible,
    derrotas: (a, b) => b.derrotas - a.derrotas,
    rating: (a, b) => b.rating - a.rating,
    nombre: (a, b) => a.nombre.localeCompare(b.nombre, 'es')
  };

  function renderEquipos() {
    const select = $('#orden-equipos');
    select.value = seleccion.orden;
    const orden = select.value || 'riesgo';

    if (!equipos.length) {
      $('#resumen-equipos').innerHTML = '<div class="vacio">Carga jornadas jugadas para ver qué equipos fallan más.</div>';
      $('#tabla-equipos').querySelector('tbody').innerHTML = '';
      $('#chip-ranking').textContent = 'sin muestra';
      $('#extremos-favoritos').innerHTML = '';
      $('#ranking-favoritos').innerHTML = '<div class="vacio">Sin equipos con muestra suficiente.</div>';
      return;
    }

    const lista = equipos.slice().sort(COMPARADORES[orden] || COMPARADORES.riesgo);
    const conMuestra = equipos.filter(e => e.comoFavorito >= A.CONFIG.MIN_FAVORITO && e.tasaFallo !== null);
    const masFalla = conMuestra.slice().sort((a, b) => b.tasaFallo - a.tasaFallo)[0];
    const masRompe = equipos.slice().sort((a, b) => b.tasaImprevisible - a.tasaImprevisible)[0];
    const masFiable = conMuestra.slice().sort((a, b) => a.tasaFallo - b.tasaFallo)[0];

    $('#resumen-equipos').innerHTML = [
      masFalla ? dato('Más falla como favorito', masFalla.nombre, `${pct(masFalla.tasaFallo)} (${masFalla.fallosComoFavorito} de ${masFalla.comoFavorito})`, 'malo') : '',
      masRompe ? dato('Más rompequinielas', masRompe.nombre, `${masRompe.victoriasSinFavoritismo} victorias sin ser favorito`, 'aviso') : '',
      masFiable ? dato('Más fiable como favorito', masFiable.nombre, `${pct(masFiable.tasaFallo)} de fallo`, 'bueno') : ''
    ].join('');

    $('#tabla-equipos').querySelector('tbody').innerHTML = lista.map(e => {
      const fallo = e.tasaFallo === null ? '<span style="color:var(--tenue)">—</span>' : pct(e.tasaFallo);
      return `<tr>
        <td class="equipo">${esc(e.nombre)}</td>
        <td class="num">${e.pj}</td>
        <td class="num">${e.victorias}</td>
        <td class="num">${e.empates}</td>
        <td class="num">${e.derrotas}</td>
        <td class="num">${e.golesFavor}</td>
        <td class="num">${e.golesContra}</td>
        <td class="num">${e.comoFavorito}</td>
        <td class="num">${e.fallosComoFavorito}</td>
        <td class="num">${fallo}</td>
        <td class="num">${e.victoriasSinFavoritismo}</td>
        <td class="num">${e.riesgo.toFixed(2)}</td>
      </tr>`;
    }).join('');

    renderRankingFavoritos();
  }

  /** Ranking completo como favorito: extremos, nunca falla / nunca acierta. */
  function renderRankingFavoritos() {
    const perfil = A.perfilEquipos(equipos);
    const ext = perfil.extremos;
    const lista = (listaEquipos, max) => {
      const nombres = listaEquipos.slice(0, max).map(e => e.nombre).join(', ');
      return listaEquipos.length > max ? `${nombres} y ${listaEquipos.length - max} más` : nombres;
    };

    $('#chip-ranking').textContent = perfil.ranking.length
      ? `${perfil.ranking.length} equipos con 3+ como favorito`
      : 'sin muestra';

    $('#extremos-favoritos').innerHTML = [
      ext.masFalla ? dato('Más falla como favorito', ext.masFalla.nombre, `${ext.masFalla.fallos} de ${ext.masFalla.comoFavorito} fallados (${pct(ext.masFalla.tasaFallo)})`, 'malo') : '',
      ext.menosFalla ? dato('Menos falla como favorito', ext.menosFalla.nombre, `${ext.menosFalla.fallos} de ${ext.menosFalla.comoFavorito} fallados (${pct(ext.menosFalla.tasaFallo)})`, 'bueno') : '',
      ext.nuncaAcierta.length ? dato('Nunca acierta', lista(ext.nuncaAcierta, 2), `${ext.nuncaAcierta.length} equipo${ext.nuncaAcierta.length === 1 ? '' : 's'} con 0 aciertos`, 'malo') : '',
      ext.nuncaFalla.length ? dato('Nunca falla', lista(ext.nuncaFalla, 2), `${ext.nuncaFalla.length} equipo${ext.nuncaFalla.length === 1 ? '' : 's'} sin un solo fallo`, 'bueno') : ''
    ].join('');

    if (!perfil.ranking.length) {
      $('#ranking-favoritos').innerHTML = '<div class="vacio">Todavía no hay equipos con 3 partidos como favorito.</div>';
      return;
    }

    $('#ranking-favoritos').innerHTML = `<div class="tabla-scroll" style="margin-top:12px">
      <table class="tabla">
        <thead><tr>
          <th class="num">#</th><th>Equipo</th><th class="num">Como favorito</th><th class="num">Aciertos</th>
          <th class="num">Fallos</th><th class="num">% fallo</th><th class="num">% acierto</th><th>Veredicto</th>
        </tr></thead>
        <tbody>${perfil.ranking.map(e => `<tr>
          <td class="num" style="color:var(--tenue)">${e.puesto}</td>
          <td class="equipo">${esc(e.nombre)}</td>
          <td class="num">${e.comoFavorito}</td>
          <td class="num">${e.aciertos}</td>
          <td class="num">${e.fallos}</td>
          <td class="num">${pct(e.tasaFallo)}</td>
          <td class="num">${pct(e.tasaAcierto)}</td>
          <td><span class="etiqueta-mini ${e.etiqueta === 'Nunca falla' || e.etiqueta === 'Fiable' ? 'etiqueta-acierto' : 'etiqueta-fallo'}">${esc(e.etiqueta)}</span></td>
        </tr>`).join('')}</tbody>
      </table>
    </div>
    <p class="nota" style="margin-top:10px">Ordenado de peor a mejor: arriba el que más falla, abajo el que menos.
      Solo cuentan los partidos en los que el modelo le daba como favorito.</p>`;
  }

  /* ------------------------------ mis quinielas ---------------------- */
  function renderQuinielas() {
    const jugadas = modelo.jornadas.filter(j => j.jugada);
    const select = $('#selector-jornada-quiniela');

    select.innerHTML = jugadas.length
      ? jugadas.map(j => `<option value="${esc(j.id)}">${esc(etiquetaJornada(j))}</option>`).join('')
      : '<option value="">Sin jornadas jugadas</option>';
    select.disabled = jugadas.length === 0;
    seleccion.jornadaQ = fijarSelect(select, seleccion.jornadaQ);
    $('[data-accion="nueva-quiniela"]').disabled = jugadas.length === 0;

    renderEditor();
    renderListaQuinielas();
    renderDiagnostico();
  }

  function renderEditor() {
    const cont = $('#editor-quiniela');
    if (!editor) {
      cont.innerHTML = '';
      return;
    }
    const partidos = modelo.porJornada[editor.jornadaId] || [];
    const jornada = modelo.jornadas.find(j => j.id === editor.jornadaId);
    const estimacion = estimarEditor(partidos, editor.signos, editor.pleno, editor.elige8);
    const marcadasE8 = editor.elige8 || [];

    const filas = partidos.map((p, i) => {
      if (i >= 14) {
        // Casilla 15: el pleno al 15 pide el marcador exacto, no un signo.
        const marcador = A.marcadorProbable(p.local, p.visitante, modelo);
        const prediccion = editor.pleno || {};
        const relleno = Boolean(A.normalizarPleno(prediccion));
        const probabilidad = relleno ? A.probabilidadPleno(marcador, prediccion) : null;
        return `<tr>
          <td class="num" style="color:var(--tenue);width:34px">${i + 1}</td>
          <td><span class="equipo">${esc(p.local)}</span> <span style="color:var(--tenue)">vs</span> ${esc(p.visitante)}</td>
          <td>${signoHtml(p.signo)}</td>
          <td>
            <div class="signos-botones">
              <input type="text" maxlength="1" autocomplete="off" class="goles" style="width:44px;text-align:center" data-pleno="local" value="${esc(prediccion.local)}" placeholder="0" title="0, 1, 2 o M (3 o más)" aria-label="Goles de ${esc(p.local)}: 0, 1, 2 o M" />
              <span style="color:var(--tenue)">-</span>
              <input type="text" maxlength="1" autocomplete="off" class="goles" style="width:44px;text-align:center" data-pleno="visitante" value="${esc(prediccion.visitante)}" placeholder="0" title="0, 1, 2 o M (3 o más)" aria-label="Goles de ${esc(p.visitante)}: 0, 1, 2 o M" />
            </div>
          </td>
          <td class="num">—</td>
          <td class="num" data-cobertura-pleno>${probabilidad === null ? '—' : pct(probabilidad, 1)}</td>
        </tr>`;
      }
      const signos = editor.signos[i] || '';
      const botones = ['1', 'X', '2'].map(s => {
        const activo = signos.includes(s) ? ` activo-${s}` : '';
        return `<button class="boton-signo${activo}" data-accion="toggle-signo" data-indice="${i}" data-signo="${s}" title="${s}">${s}</button>`;
      }).join('');
      return `<tr>
        <td class="num" style="color:var(--tenue);width:34px">${i + 1}</td>
        <td><span class="equipo">${esc(p.local)}</span> <span style="color:var(--tenue)">vs</span> ${esc(p.visitante)}</td>
        <td>${signoHtml(p.signo)}</td>
        <td><div class="signos-botones">${botones}</div></td>
        <td class="num"><input type="checkbox" data-e8="${i + 1}" ${marcadasE8.includes(i + 1) ? 'checked' : ''} aria-label="Elige 8: casilla ${i + 1}" /></td>
        <td class="num">${signos ? pct(A.sumaProbabilidad(p.probs, signos)) : '—'}</td>
      </tr>`;
    }).join('');

    cont.innerHTML = `<div class="bloque-editor" style="margin-top:16px">
      <div class="cabecera-tarjeta">
        <div>
          <div class="titulo">Rellenando ${esc(jornada ? etiquetaJornada(jornada) : 'la jornada')}</div>
          <div class="sub">Casillas 1-14: signos 1X2 y Elige 8 opcional · casilla 15: el pleno (0, 1, 2 o M si hay 3 o más goles)</div>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button class="boton" data-accion="guardar-quiniela">Guardar quiniela</button>
          <button class="boton secundario" data-accion="cancelar-quiniela">Cancelar</button>
        </div>
      </div>
      <div class="tabla-scroll">
        <table class="tabla">
          <thead><tr><th></th><th>Partido</th><th>Resultado</th><th>Tu quiniela</th><th class="num">E8</th><th class="num">Cobertura</th></tr></thead>
          <tbody>${filas}</tbody>
        </table>
      </div>
      <p class="nota">Elige 8 (opcional): marca exactamente 8 casillas de la 1 a la 14. Se cobra aparte, 0,50 € por cada combinación de esas 8 (los dobles y triples dentro del 8 la multiplican).</p>
      <div class="resumen">${resumenEditor(estimacion)}</div>
    </div>`;
  }

  function estimarEditor(partidos, signos, pleno, elige8) {
    let columnas = 1;
    let cobertura = 1;
    let vacias = 0;
    partidos.forEach((p, i) => {
      if (i >= 14) {
        // El pleno no multiplica columnas: es un único marcador por boleto.
        if (!A.normalizarPleno(pleno)) vacias += 1;
        return;
      }
      const s = signos[i] || '';
      if (!s) { vacias += 1; cobertura = 0; return; }
      columnas *= s.length;
      cobertura *= A.sumaProbabilidad(p.probs, s);
    });
    const indicesE8 = (elige8 || []).filter(i => Number.isInteger(i) && i >= 1 && i <= 14);
    const columnasE8 = indicesE8.reduce((acc, i) => acc * Math.max(1, String(signos[i - 1] || '').length), 1);
    const coste = A.costeBoleto(columnas, indicesE8.length ? columnasE8 : 0);
    return {
      columnas,
      columnasCobradas: coste.columnasCobradas,
      coste: coste.quiniela,
      costeTotal: coste.total,
      minimoAplicado: coste.minimoAplicado,
      bajoMinimo: coste.bajoMinimo,
      cobertura,
      vacias,
      elige8: { marcadas: indicesE8.length, columnas: indicesE8.length ? columnasE8 : 0, coste: coste.elige8 }
    };
  }

  function resumenEditor(estimacion) {
    const e8 = estimacion.elige8;
    const detalleCoste = e8.marcadas
      ? `${euros(estimacion.coste)} quiniela + ${euros(e8.coste)} Elige 8${estimacion.minimoAplicado ? ' · mínimo 2 apuestas' : ''}`
      : `${euros(PRECIO)} por columna${estimacion.minimoAplicado ? ' · mínimo 2 apuestas (1,50 €)' : ''}`;
    return [
      dato('Columnas', num(estimacion.columnas), 'combinaciones'),
      dato('Coste', euros(estimacion.costeTotal), detalleCoste),
      dato('Elige 8', `${e8.marcadas} / 8`, e8.marcadas === 8 ? `${euros(e8.coste)} · ${num(e8.columnas)} ${plural(e8.columnas, 'combinación', 'combinaciones')}` : 'opcional; marca exactamente 8 casillas', e8.marcadas && e8.marcadas !== 8 ? 'aviso' : 'neutro'),
      dato('Cobertura (1-14)', probTexto(estimacion.cobertura), 'probabilidad de los 14 signos'),
      dato('Casillas vacías', num(estimacion.vacias), 'se cuentan como fallo')
    ].join('') + (estimacion.bajoMinimo
      ? '<p class="nota" style="margin:8px 0 0;color:var(--rojo)">Una simple sola no se puede sellar: mínimo 2 apuestas (1,50 €). Añade un doble o Elige 8.</p>'
      : '');
  }

  function refrescarResumenEditor() {
    if (!editor) return;
    const caja = $('#editor-quiniela .resumen');
    if (!caja) return;
    const partidos = modelo.porJornada[editor.jornadaId] || [];
    caja.innerHTML = resumenEditor(estimarEditor(partidos, editor.signos, editor.pleno, editor.elige8));
    // El pleno no se repinta con el resto de la tabla para no perder el foco:
    // actualizamos su cobertura (M incluida) en la propia fila.
    const celda = $('#editor-quiniela [data-cobertura-pleno]');
    if (celda) {
      const partido = partidos[14];
      const marcador = partido ? A.marcadorProbable(partido.local, partido.visitante, modelo) : null;
      celda.textContent = (marcador && A.normalizarPleno(editor.pleno))
        ? pct(A.probabilidadPleno(marcador, editor.pleno), 1)
        : '—';
    }
  }

  function renderListaQuinielas() {
    const cont = $('#lista-quinielas');
    if (!evaluaciones.length) {
      cont.innerHTML = '<div class="vacio">Todavía no has guardado ninguna quiniela. Rellena una jornada jugada y la analizamos.</div>';
      return;
    }

    cont.innerHTML = evaluaciones.slice().reverse().map(ev => {
      const jornada = modelo.jornadas.find(j => j.id === ev.jornadaId);
      const e8 = ev.elige8;
      const filas = ev.detalle.map(d => {
        if (d.esPleno) {
          const pred = ev.pleno && ev.pleno.prediccion ? A.textoPleno(ev.pleno.prediccion) : '—';
          const resultado = (d.golesLocal !== null && d.golesVisitante !== null) ? `${d.golesLocal}-${d.golesVisitante}` : '—';
          const marca = ev.pleno && ev.pleno.exacto
            ? '<span class="etiqueta-mini etiqueta-acierto">pleno</span>'
            : (ev.pleno && ev.pleno.aciertoSigno
              ? '<span class="etiqueta-mini etiqueta-sorpresa">signo sí</span>'
              : '<span class="etiqueta-mini etiqueta-fallo">fallo</span>');
          return `<tr>
            <td class="num" style="color:var(--tenue);width:34px">${d.indice}</td>
            <td>${esc(d.local)} <span style="color:var(--tenue)">vs</span> ${esc(d.visitante)}</td>
            <td class="num">${esc(resultado)}</td>
            <td class="signos-texto">${esc(pred)}</td>
            <td>${marca}</td>
            <td class="num">—</td>
            <td style="width:80px">${d.esSorpresa ? '<span class="etiqueta-mini etiqueta-sorpresa">sorpresa</span>' : ''}</td>
          </tr>`;
        }
        return `<tr>
        <td class="num" style="color:var(--tenue);width:34px">${d.indice}${e8 && e8.indices.includes(d.indice) ? ' <span class="etiqueta-mini" style="background:rgba(79,140,255,.18);color:#bcd2ff">E8</span>' : ''}</td>
        <td>${esc(d.local)} <span style="color:var(--tenue)">vs</span> ${esc(d.visitante)}</td>
        <td>${signoHtml(d.signo)}</td>
        <td class="signos-texto">${d.elegidos ? esc(d.elegidos) : '—'}</td>
        <td>${d.cubierto
          ? '<span class="etiqueta-mini etiqueta-acierto">acierto</span>'
          : '<span class="etiqueta-mini etiqueta-fallo">fallo</span>'}</td>
        <td class="num">${pct(d.q)}</td>
        <td style="width:80px">${d.esSorpresa ? '<span class="etiqueta-mini etiqueta-sorpresa">sorpresa</span>' : ''}</td>
      </tr>`;
      }).join('');

      return `<article class="tarjeta">
        <div class="cabecera-tarjeta">
          <div>
            <div class="titulo">${esc(ev.nombre)}${jornada && jornada.numero ? ' · jornada ' + esc(jornada.numero) : ''}</div>
            <div class="sub">${ev.aciertos} de ${ev.total} partidos · ${num(ev.columnas)} ${plural(ev.columnas, 'columna', 'columnas')} · ${euros(ev.costeTotal || ev.coste)}${e8 ? ` · Elige 8 ${e8.aciertos}/${e8.total}` : ''}</div>
          </div>
          <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
            ${e8 ? `<span class="chip ${e8.completo ? '' : 'ambar'}">E8 ${e8.aciertos}/${e8.total}</span>` : ''}
            <span class="chip ${ev.aciertos >= 12 ? '' : 'ambar'}">${ev.aciertos}/15</span>
            <button class="boton peligro" data-accion="borrar-quiniela" data-id="${esc(ev.quinielaId)}">Eliminar</button>
          </div>
        </div>
        <details class="bloque">
          <summary>Ver partido a partido</summary>
          <div class="tabla-scroll">
            <table class="tabla">
              <thead><tr><th></th><th>Partido</th><th>Resultado</th><th>Tu quiniela</th><th></th><th class="num">Cobertura</th><th></th></tr></thead>
              <tbody>${filas}</tbody>
            </table>
          </div>
        </details>
      </article>`;
    }).join('');
  }

  function renderDiagnostico() {
    const cont = $('#diagnostico');
    if (!diagnostico) {
      cont.innerHTML = '<div class="vacio">Guarda al menos una quiniela rellenada: compararemos tus signos con los resultados y te diremos cuál es tu punto débil.</div>';
      return;
    }

    const tit = diagnostico.titular;
    const cabecera = tit
      ? `<div class="titular">
           <div class="pequena">Tu mayor debilidad</div>
           <h3>${esc(tit.titulo)}</h3>
           <p>${esc(tit.detalle)}</p>
         </div>`
      : '<div class="vacio">Con los datos actuales no veo un patrón de fallo claro: sigue rellenando jornadas.</div>';

    const filasSigno = ['1', 'X', '2'].map(s => {
      const res = diagnostico.porResultado[s];
      return `<tr>
        <td>${signoHtml(s)}</td>
        <td class="num">${res.n} <span style="color:var(--tenue)">(${pct(diagnostico.frecuencia[s])})</span></td>
        <td class="num">${pct(diagnostico.elecciones[s])}</td>
        <td class="num">${res.tasa === null ? '—' : pct(res.tasa)}</td>
      </tr>`;
    }).join('');

    cont.innerHTML = `
      ${cabecera}
      <div class="resumen" style="margin-bottom:16px">
        ${dato('Aciertos', `${diagnostico.cubiertos} / ${diagnostico.total}`, pct(diagnostico.cobertura) + ' de acierto', diagnostico.cobertura >= 0.6 ? 'bueno' : 'aviso')}
        ${dato('Partidos sorpresa', num(diagnostico.sorpresas.n), diagnostico.sorpresas.tasa === null ? '—' : pct(diagnostico.sorpresas.tasa) + ' acertados', 'aviso')}
        ${dato('Fijos "claros"', num(diagnostico.fijos.n), diagnostico.fijos.tasa === null ? '—' : pct(diagnostico.fijos.tasa) + ' acertados')}
        ${dato('Pleno al 15', `${diagnostico.pleno.exactos} / ${diagnostico.pleno.intentos}`, diagnostico.pleno.tasaExactos === null ? 'sin datos' : pct(diagnostico.pleno.tasaExactos) + ' exactos', diagnostico.pleno.tasaExactos !== null && diagnostico.pleno.tasaExactos < 0.15 ? 'aviso' : '')}
      </div>
      <h3 style="font-size:14px;margin:0 0 8px">Cobertura por signo</h3>
      <div class="tabla-scroll">
        <table class="tabla">
          <thead><tr><th>Signo</th><th class="num">Resultados reales</th><th class="num">Tus casillas</th><th class="num">Acierto</th></tr></thead>
          <tbody>${filasSigno}</tbody>
        </table>
      </div>
      ${diagnostico.debilidades.length > 1 ? `
        <h3 style="font-size:14px;margin:18px 0 8px">Otras debilidades detectadas</h3>
        ${diagnostico.debilidades.slice(1).map(d => `
          <div class="debilidad"><h4>${esc(d.titulo)}</h4><p>${esc(d.detalle)}</p></div>
        `).join('')}` : ''}
    `;
  }

  /* ------------------------------ fase 2 ------------------------------ */
  function fase2Vacia() {
    return { jornadaId: '', fechaCierre: '', jornadaNumero: null, prompts: [], respuestas: {} };
  }

  let temporizadorFase2Servidor = null;

  /** El administrador guarda la Fase 2 en la base; los usuarios normales solo la leen. */
  function guardarFase2() {
    if (!esAdmin()) return;
    subirFase2Servidor();
  }

  /** Sube la Fase 2 a la base local del servidor (con un retraso para no enviar cada tecla). */
  function subirFase2Servidor() {
    if (location.protocol === 'file:' || !esAdmin()) return;
    if (temporizadorFase2Servidor) clearTimeout(temporizadorFase2Servidor);
    temporizadorFase2Servidor = setTimeout(() => {
      temporizadorFase2Servidor = null;
      enviarJson('/api/fase2', {
        fase2: fase2.prompts.length ? fase2 : null,
        actualizado: new Date().toISOString()
      }).catch(error => {
        console.warn('No se pudo guardar la Fase 2 en la base local:', error);
      });
    }, 400);
  }

  /** Carga la Fase 2 de la base: la del administrador (los usuarios usan la misma en el optimizador). */
  async function cargarFase2DeServidor() {
    const datos = await pedirJson('/api/fase2');
    const remota = datos && datos.fase2;
    const activa = remota && Array.isArray(remota.prompts) && remota.prompts.length > 0;
    fase2 = activa ? {
      jornadaId: remota.jornadaId || '',
      fechaCierre: remota.fechaCierre || '',
      jornadaNumero: remota.jornadaNumero === undefined ? null : remota.jornadaNumero,
      prompts: remota.prompts,
      respuestas: remota.respuestas && typeof remota.respuestas === 'object' ? remota.respuestas : {}
    } : fase2Vacia();
    const cierre = $('#input-cierre-fase2');
    if (cierre) cierre.value = fase2.fechaCierre;
  }

  function fechaHoyLocal() {
    const hoy = new Date();
    const dos = n => String(n).padStart(2, '0');
    return `${hoy.getFullYear()}-${dos(hoy.getMonth() + 1)}-${dos(hoy.getDate())}`;
  }

  function resultadoFase2(id) {
    const bloque = fase2.prompts.find(b => String(b.id) === String(id));
    const texto = fase2.respuestas[String(id)] || '';
    if (!bloque || !texto.trim()) return null;
    return F2.analizarRespuesta(texto, bloque, {
      jornada: fase2.jornadaNumero,
      fechaCierre: fase2.fechaCierre
    });
  }

  function actualizarChipFase2() {
    const chip = $('#chip-fase2');
    if (chip) {
      if (!fase2.prompts.length) {
        chip.textContent = 'sin preparar';
        chip.className = 'chip neutro';
      } else {
        const total = fase2.prompts.length;
        const validas = fase2.prompts.filter(b => {
          const r = resultadoFase2(b.id);
          return r && r.ok;
        }).length;
        chip.textContent = `${validas}/${total} respuestas válidas`;
        chip.className = validas === total ? 'chip' : 'chip neutro';
      }
    }
    actualizarBotonPronostico();
  }

  function mensajeEstadoFase2(id) {
    const cont = $('#estado-fase2-' + id);
    if (!cont) return;
    const bloque = fase2.prompts.find(b => String(b.id) === String(id));
    const texto = fase2.respuestas[String(id)] || '';
    if (!bloque || !texto.trim()) {
      cont.innerHTML = '<span class="nota">Sin respuesta.</span>';
      actualizarChipFase2();
      return;
    }
    const r = resultadoFase2(id);
    if (!r) return;
    if (!r.ok) {
      cont.innerHTML = `<span class="mensaje">${esc(r.error)}</span>`;
      actualizarChipFase2();
      return;
    }
    const res = r.resumen;
    const partes = [
      '<span class="mensaje ok">JSON válido</span>',
      `<span class="nota">${num(res.recibidos)} ${res.recibidos === 1 ? 'ficha recibida' : 'fichas recibidas'} · ${num(res.validos)} ${res.validos === 1 ? 'válida' : 'válidas'} · ${num(res.verificados)} ${res.verificados === 1 ? 'verificada' : 'verificadas'} · ${num(res.candidatos)} ${res.candidatos === 1 ? 'candidata' : 'candidatas'}</span>`
    ];
    if (res.infoEquipos) {
      partes.push(`<span class="nota">${num(res.infoEquipos)} ${res.infoEquipos === 1 ? 'equipo con contexto' : 'equipos con contexto'}</span>`);
    }
    if (r.normalizado) partes.push('<span class="nota">Se normalizaron comillas tipográficas.</span>');
    if (r.avisos.length) {
      partes.push(`<div class="nota">${r.avisos.slice(0, 3).map(a => esc(a)).join('<br>')}</div>`);
    }
    if (r.errores.length) {
      partes.push(`<div class="mensaje">${r.errores.slice(0, 3).map(e => esc(e)).join('<br>')}</div>`);
    }
    cont.innerHTML = partes.join(' ');
    actualizarChipFase2();
  }

  function renderFase2() {
    const cont = $('#fase2-prompts');
    if (!cont) return;
    if (!fase2.prompts.length) {
      cont.innerHTML = '<div class="vacio">Elige una jornada futura y pulsa «Preparar prompts». Se crearán cuatro bloques de 3 o 4 partidos.</div>';
      actualizarChipFase2();
      renderTablaFase2();
      return;
    }
    cont.innerHTML = fase2.prompts.map(b => {
      const respuesta = fase2.respuestas[String(b.id)] || '';
      return `<div class="fase2-bloque">
        <div class="fila-entre">
          <div>
            <div class="titulo">Prompt ${b.id} · partidos ${b.etiqueta}</div>
            <div class="nota">Pégalo en Claude y trae solo el bloque.</div>
          </div>
          <button class="boton secundario" data-accion="copiar-prompt-fase2" data-bloque="${b.id}">Copiar prompt</button>
        </div>
        <textarea class="campo-texto prompt-fase2" rows="12" readonly spellcheck="false" aria-label="Prompt del bloque ${b.id}">${esc(b.prompt)}</textarea>
        <label class="campo-fase2">Respuesta de Claude para el bloque ${b.id}
          <textarea class="campo-texto respuesta-fase2" rows="7" spellcheck="false" data-fase2-respuesta data-bloque="${b.id}" placeholder="Pega aquí el JSON que devuelva Claude…">${esc(respuesta)}</textarea>
        </label>
        <div class="estado-fase2" id="estado-fase2-${b.id}"></div>
      </div>`;
    }).join('');
    fase2.prompts.forEach(b => mensajeEstadoFase2(b.id));
    actualizarChipFase2();
    renderTablaFase2();
  }

  /** Fichas válidas de todos los bloques, ordenadas por partido y equipo. */
  function fichasFase2() {
    const orden = new Map();
    fase2.prompts.forEach(b => (b.partidos || []).forEach(p => {
      orden.set(`${p.local} vs ${p.visitante}`, p.indice);
    }));

    const salida = [];
    fase2.prompts.forEach(b => {
      const r = resultadoFase2(b.id);
      if (!r || !r.ok) return;
      (r.registros || []).forEach(f => salida.push({
        ...f,
        indice: orden.get(f.partido) || 0,
        bloque: b.id
      }));
    });

    return salida.sort((a, b) =>
      a.indice - b.indice ||
      a.equipo.localeCompare(b.equipo, 'es') ||
      a.futbolista.localeCompare(b.futbolista, 'es'));
  }

  /** Texto que explica cuánto pesan las fichas y el contexto de Fase 2 en el cálculo. */
  function resumenFase2() {
    const fichas = fichasFase2();
    const hayContexto = equiposInfoFase2().length > 0;
    if (!fichas.length && !hayContexto) return '';
    const contexto = 'El contexto de equipo también pesa: +2 de Elo por cada 10 % de victorias por encima del 50 % (tope ±10, desde 5 partidos) y −5 por cada otra competición con partido a 7 días o menos del cierre (tope −10).';
    if (!fichas.length) {
      return `Fase 2: ${contexto} Se aplica cada vez que pulsas «Calcular», en «Analizar mi quiniela» y al pulsar «Guardar pronóstico».`;
    }
    const verificadas = fichas.filter(f => f.verificado).length;
    const candidatas = fichas.length - verificadas;
    return `Fase 2: ${num(fichas.length)} ${fichas.length === 1 ? 'ficha' : 'fichas'} ` +
      `(${num(verificadas)} ${verificadas === 1 ? 'verificada' : 'verificadas'}, ` +
      `${num(candidatas)} ${candidatas === 1 ? 'candidata' : 'candidatas'}) ` +
      `${fichas.length === 1 ? 'ajusta' : 'ajustan'} el Elo y el marcador del pleno de esta jornada: una baja resta 40 puntos, una duda 15, y una candidata cuenta la mitad. ` +
      `${contexto} ` +
      `${fichas.length === 1 ? 'Se aplica' : 'Se aplican'} cada vez que pulsas «Calcular», en «Analizar mi quiniela» y al pulsar «Guardar pronóstico».`;
  }

  /** Partidos de los bloques de Fase 2, en orden. */
  function partidosFase2() {
    const lista = [];
    fase2.prompts.forEach(b => (b.partidos || []).forEach(p => lista.push(p)));
    return lista.sort((a, b) => (Number(a.indice) || 0) - (Number(b.indice) || 0));
  }

  /** Contexto de cada equipo (condición, % de victorias y otras competiciones). */
  function equiposInfoFase2() {
    const orden = new Map();
    fase2.prompts.forEach(b => (b.partidos || []).forEach(p => {
      orden.set(`${p.local} vs ${p.visitante}`, p.indice);
    }));

    const salida = [];
    fase2.prompts.forEach(b => {
      const r = resultadoFase2(b.id);
      if (!r || !r.ok) return;
      (r.equipos || []).forEach(e => salida.push({
        ...e,
        indice: orden.get(e.partido) || 0,
        bloque: b.id
      }));
    });

    return salida.sort((a, b) =>
      a.indice - b.indice ||
      (a.condicion === b.condicion ? 0 : a.condicion === 'casa' ? -1 : 1));
  }

  /** Fecha de referencia de los partidos: la del cierre o la de hoy si no hay cierre. */
  function fechaReferenciaFase2() {
    const cierre = String(fase2.fechaCierre || '').slice(0, 10);
    return /^\d{4}-\d{2}-\d{2}$/.test(cierre) ? cierre : fechaHoyLocal();
  }

  /** Contexto de los equipos para el cálculo: fichas de contexto y fecha de referencia. */
  function contextoFase2() {
    return { equipos: equiposInfoFase2(), fecha: fechaReferenciaFase2() };
  }

  /** Fichas agrupadas por partido y equipo. */
  function agruparFase2(fichas) {
    const grupos = new Map();
    fichas.forEach(f => {
      const clave = `${f.partido}|${f.equipo}`;
      let grupo = grupos.get(clave);
      if (!grupo) {
        grupo = { partido: f.partido, equipo: f.equipo, fichas: [] };
        grupos.set(clave, grupo);
      }
      grupo.fichas.push(f);
    });
    return grupos;
  }

  /** Tarjeta por partido con el contexto y las bajas de cada equipo. */
  function renderEquiposFase2() {
    const cont = $('#fase2-equipos');
    if (!cont) return;
    const todas = fichasFase2();
    const info = equiposInfoFase2();
    if (!todas.length && !info.length) {
      cont.innerHTML = '';
      return;
    }

    const contexto = contextoFase2();
    const grupos = agruparFase2(todas);
    const coincide = f => filtroFase2 === 'verificadas' ? f.verificado
      : filtroFase2 === 'candidatas' ? !f.verificado
      : true;
    const fecha = valor => {
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(valor || '');
      return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
    };
    const resumen = lista => {
      const partes = [];
      [['baja', 'baja', 'bajas'], ['sancionada', 'sanción', 'sanciones'],
       ['seleccion', 'selección', 'selecciones'], ['duda', 'duda', 'dudas']]
        .forEach(([clave, uno, varios]) => {
          const n = lista.filter(f => f.estado === clave).length;
          if (n) partes.push(`${num(n)} ${plural(n, uno, varios)}`);
        });
      return partes.join(' · ');
    };

    const tarjetas = [];
    partidosFase2().forEach(p => {
      const nombre = `${p.local} vs ${p.visitante}`;
      const equipos = [p.local, p.visitante].map(equipo => {
        const grupo = grupos.get(`${nombre}|${equipo}`);
        return {
          equipo,
          fichas: grupo ? grupo.fichas : [],
          puntos: A.ajusteFase2(todas, nombre, equipo).puntos,
          datos: info.find(x => x.partido === nombre && x.equipo === equipo) || null
        };
      });
      if (!equipos.some(e => e.datos || e.fichas.length)) return;

      const filas = equipos.map(e => {
        const { datos, fichas, puntos } = e;
        const aju = A.ajusteContextoFase2(contexto, nombre, e.equipo);
        const cabecera = [`<strong>${esc(e.equipo)}</strong>`];
        if (datos) {
          const condicion = datos.condicion === 'casa' ? 'casa' : 'fuera';
          const textoPct = datos.porcentaje_victoria === null || datos.porcentaje_victoria === undefined
            ? 'sin porcentaje'
            : `${num(datos.porcentaje_victoria)} % de victorias ${condicion}`;
          const base = datos.partidos ? ` (${num(datos.victorias || 0)} de ${num(datos.partidos)})` : '';
          cabecera.push(`<span class="etiqueta-mini">${condicion}</span>`);
          cabecera.push(`<span class="nota">${enlaceFase2(datos.fuente, textoPct + base)}</span>`);
          if (aju.elo) {
            cabecera.push(`<span class="etiqueta-mini ${aju.elo > 0 ? 'etiqueta-acierto' : 'etiqueta-fallo'}" title="Contexto: ${esc(aju.motivos.map(m => m.texto).join(' · '))}">${aju.elo > 0 ? '+' : '−'}${num(Math.abs(aju.elo))} Elo</span>`);
          }
        }
        if (puntos > 0) {
          cabecera.push(`<span class="etiqueta-mini etiqueta-fallo" title="Fichas: ${esc(resumen(fichas))}">−${num(puntos)} Elo</span>`);
        }
        if (fichas.length) cabecera.push(`<span class="nota">${resumen(fichas)}</span>`);

        const bloques = [];
        if (datos) {
          const comps = (datos.otras_competiciones || []).map(c => {
            const partes = [];
            if (c.ultimo_partido) partes.push(`último ${fecha(c.ultimo_partido)}`);
            if (c.proximo_partido) partes.push(`próximo ${fecha(c.proximo_partido)}`);
            return `<li>${esc(c.competicion)}${partes.length ? ` · ${partes.join(' · ')}` : ''}</li>`;
          }).join('');
          bloques.push(comps ? `<ul class="fase2-comps">${comps}</ul>` : '<p class="nota">Sin partidos de otras competiciones anotados.</p>');
          const enlacesCtx = [];
          if (datos.fuente) {
            enlacesCtx.push(`<a class="enlace-fuente" href="${esc(datos.fuente)}" target="_blank" rel="noopener">ver fuente</a>`);
          }
          if (datos.fuente_calendario && datos.fuente_calendario !== datos.fuente) {
            enlacesCtx.push(`<a class="enlace-fuente" href="${esc(datos.fuente_calendario)}" target="_blank" rel="noopener">calendario</a>`);
          }
          if (enlacesCtx.length) {
            bloques.push(`<p class="fase2-contexto-fuente">${enlacesCtx.join(' · ')}${datos.fecha_noticia ? ` <span class="nota">${esc(fecha(datos.fecha_noticia))}</span>` : ''}</p>`);
          }
        }

        const visibles = fichas.filter(coincide);
        if (!visibles.length) {
          bloques.push(`<p class="nota">${fichas.length ? 'Sin fichas en este filtro.' : 'Sin bajas anotadas.'}</p>`);
        } else {
          const bajas = visibles.map(f => {
            const estado = ESTADO_FASE2[f.estado] || { texto: f.estado, clase: '' };
            return `<li>
            <span class="fase2-futbolista">${enlaceFase2(f.fuente, f.futbolista)}</span>
            <span class="etiqueta-mini ${estado.clase}">${esc(estado.texto)}</span>
            <span class="nota">${f.confianza ? `confianza ${esc(f.confianza)} · ` : ''}${f.verificado ? 'verificada' : 'candidata'}</span>
          </li>`;
          }).join('');
          bloques.push(`<ul class="fase2-bajas">${bajas}</ul>`);
        }

        return `<div class="fase2-equipo${visibles.length ? '' : ' sin-bajas'}">
            <div class="fase2-equipo-cabecera">${cabecera.join('')}</div>
            ${bloques.join('')}
          </div>`;
      }).join('');

      tarjetas.push(`<div class="fase2-partido">
        <div class="fase2-partido-titulo">
          <span class="fase2-indice">${num(p.indice)}</span>
          <span>${esc(p.local)} <span style="color:var(--tenue)">vs</span> ${esc(p.visitante)}</span>
        </div>
        ${filas}
      </div>`);
    });

    if (!tarjetas.length) {
      cont.innerHTML = '';
      return;
    }

    cont.innerHTML = `<div class="fila-entre" style="margin-top:20px">
        <h3 style="font-size:14px;margin:0">Contexto y bajas por equipo</h3>
        <span class="nota">Por partido: % de victorias en casa o fuera, otras competiciones y bajas. Todo pesa en el Elo</span>
      </div>
      <div class="fase2-equipos">${tarjetas.join('')}</div>`;
  }

  function renderTablaFase2() {
    const cont = $('#fase2-tabla');
    if (!cont) return;
    renderEquiposFase2();

    const fichas = fichasFase2();
    if (!fichas.length) {
      cont.innerHTML = fase2.prompts.length
        ? '<p class="nota" style="margin-top:14px">Las fichas válidas aparecerán aquí cuando pegues una respuesta.</p>'
        : '';
      return;
    }

    const verificadas = fichas.filter(f => f.verificado);
    const candidatas = fichas.filter(f => !f.verificado);
    const equipos = new Set(fichas.map(f => f.equipo)).size;
    const lista = filtroFase2 === 'verificadas' ? verificadas
      : filtroFase2 === 'candidatas' ? candidatas
      : fichas;

    const boton = (filtro, texto) =>
      `<button class="chip-boton${filtroFase2 === filtro ? ' activo' : ''}" data-accion="filtrar-fase2" data-filtro="${filtro}">${texto}</button>`;

    const filas = lista.map(f => {
      const estado = ESTADO_FASE2[f.estado] || { texto: f.estado, clase: '' };
      return `<tr>
        <td style="white-space:nowrap">${esc(f.partido)}</td>
        <td>${esc(f.equipo)}</td>
        <td>${esc(f.futbolista)}</td>
        <td><span class="etiqueta-mini ${estado.clase}">${esc(estado.texto)}</span></td>
        <td>${esc(f.confianza)}</td>
        <td>${f.verificado
          ? '<span class="etiqueta-mini etiqueta-acierto">verificada</span>'
          : '<span class="etiqueta-mini">candidata</span>'}</td>
        <td style="white-space:nowrap"><a class="enlace-fuente" href="${esc(f.fuente)}" target="_blank" rel="noopener">ver</a> <span class="nota">${esc(f.fecha_noticia || '—')}</span></td>
      </tr>`;
    }).join('');

    cont.innerHTML = `<div class="fila-entre" style="margin-top:18px">
        <h3 style="font-size:14px;margin:0">Fichas válidas</h3>
        <span class="nota">${num(fichas.length)} ${fichas.length === 1 ? 'ficha' : 'fichas'} · ${num(verificadas.length)} ${verificadas.length === 1 ? 'verificada' : 'verificadas'} · ${num(candidatas.length)} ${candidatas.length === 1 ? 'candidata' : 'candidatas'} · ${num(equipos)} ${equipos === 1 ? 'equipo' : 'equipos'}</span>
      </div>
      <div class="chips">
        ${boton('todas', `Todas (${fichas.length})`)}
        ${boton('verificadas', `Verificadas (${verificadas.length})`)}
        ${boton('candidatas', `Candidatas (${candidatas.length})`)}
      </div>
      <div class="tabla-scroll">
        <table class="tabla">
          <thead><tr><th>Partido</th><th>Equipo</th><th>Futbolista</th><th>Estado</th><th>Confianza</th><th>Evidencia</th><th>Fuente</th></tr></thead>
          <tbody>${filas || '<tr><td colspan="7" class="nota">No hay fichas en este filtro.</td></tr>'}</tbody>
        </table>
      </div>`;
  }

  function prepararFase2() {
    const id = $('#selector-pendiente') ? $('#selector-pendiente').value : '';
    const jornada = modelo.jornadas.find(j => j.id === id);
    const partidos = (modelo.pendientes[id] || []).slice(0, 15);
    if (!jornada || !partidos.length) {
      alert('Esa jornada no tiene partidos suficientes para preparar los prompts.');
      return;
    }
    const fechaCierre = $('#input-cierre-fase2') ? $('#input-cierre-fase2').value : '';
    const bloques = F2.bloquesDe(partidos);
    // Si se vuelve a preparar la misma jornada, no se pierden las respuestas.
    const respuestas = fase2.jornadaId === id ? fase2.respuestas : {};
    fase2 = {
      jornadaId: id,
      fechaCierre,
      jornadaNumero: jornada.numero !== undefined ? jornada.numero : jornada.id,
      prompts: bloques.map(b => ({
        ...b,
        prompt: F2.construirPrompt({
          jornada,
          bloque: b,
          fechaCierre,
          fechaHoy: fechaHoyLocal()
        })
      })),
      respuestas
    };
    filtroFase2 = 'todas';
    guardarFase2();
    renderFase2();
    const tarjeta = $('#tarjeta-fase2');
    if (tarjeta) tarjeta.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function copiarPromptFase2(id) {
    const bloque = fase2.prompts.find(b => String(b.id) === String(id));
    const boton = document.querySelector(`[data-accion="copiar-prompt-fase2"][data-bloque="${id}"]`);
    if (!bloque) return;
    try {
      const area = document.createElement('textarea');
      area.value = bloque.prompt;
      area.style.position = 'fixed';
      area.style.left = '-9999px';
      area.style.top = '0';
      document.body.appendChild(area);
      area.focus();
      area.select();
      const copiado = document.execCommand('copy');
      area.remove();
      if (!copiado) throw new Error('copy');
      if (boton) {
        const original = boton.textContent;
        boton.textContent = 'Copiado';
        setTimeout(() => { boton.textContent = original; }, 1400);
      }
    } catch (error) {
      alert('No se pudo copiar el prompt. Selecciona el texto y cópialo a mano.');
    }
  }

  function limpiarFase2() {
    fase2 = fase2Vacia();
    filtroFase2 = 'todas';
    const cierre = $('#input-cierre-fase2');
    if (cierre) cierre.value = '';
    guardarFase2();
    decirFase2('');
    renderFase2();
  }

  /** Descarga la Fase 2 completa: jornada, prompts, respuestas y fichas. */
  function exportarFase2() {
    if (!fase2.prompts.length) {
      decirFase2('No hay nada que exportar. Pulsa «Preparar prompts» primero.', true);
      return;
    }

    const fichas = fase2.prompts
      .map(b => resultadoFase2(b.id))
      .filter(r => r && r.ok)
      .flatMap(r => r.registros || []);
    const contexto = equiposInfoFase2();

    const salida = {
      tipo: 'quiniela-lab-fase2',
      version: 1,
      jornada: fase2.jornadaNumero,
      jornada_id: fase2.jornadaId || null,
      fecha_cierre: fase2.fechaCierre || null,
      generado: new Date().toISOString(),
      resumen: {
        bloques: fase2.prompts.length,
        respuestas: fase2.prompts.filter(b => String(fase2.respuestas[String(b.id)] || '').trim()).length,
        fichas: fichas.length,
        verificadas: fichas.filter(f => f.verificado).length,
        candidatas: fichas.filter(f => !f.verificado).length,
        equipos: new Set(fichas.map(f => f.equipo)).size,
        contexto: contexto.length
      },
      bloques: fase2.prompts.map(b => ({
        id: b.id,
        etiqueta: b.etiqueta,
        partidos: b.partidos,
        prompt: b.prompt,
        respuesta: fase2.respuestas[String(b.id)] || ''
      })),
      fichas,
      contexto
    };

    const blob = new Blob([JSON.stringify(salida, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const enlace = document.createElement('a');
    enlace.href = url;
    enlace.download = `fase2-j${fase2.jornadaNumero || 'x'}.json`;
    enlace.click();
    URL.revokeObjectURL(url);
    decirFase2(`Fase 2 exportada: ${num(fase2.prompts.length)} ${plural(fase2.prompts.length, 'bloque', 'bloques')} y ${num(fichas.length)} ${plural(fichas.length, 'ficha', 'fichas')}.`);
  }

  function decirFase2(texto, error) {
    const aviso = $('#aviso-fase2');
    if (!aviso) return;
    aviso.textContent = texto || '';
    aviso.style.color = error ? 'var(--rojo)' : '';
  }

  /** Carga un archivo exportado con «Exportar Fase 2»: prompts, respuestas y jornada. */
  async function importarFase2(archivo) {
    try {
      const bruto = await leerArchivo(archivo);
      if (!bruto.trim()) throw new Error('El archivo está vacío.');
      let datos;
      try {
        datos = JSON.parse(bruto);
      } catch (error) {
        throw new Error('El archivo no es un JSON válido.');
      }

      const bloques = Array.isArray(datos && datos.bloques) ? datos.bloques
        : Array.isArray(datos && datos.prompts) ? datos.prompts : [];
      const prompts = bloques.map((b, i) => {
        const partidos = (Array.isArray(b && b.partidos) ? b.partidos : [])
          .map((p, j) => ({
            indice: Number(p && p.indice) || j + 1,
            local: String((p && p.local) || ''),
            visitante: String((p && p.visitante) || '')
          }))
          .filter(p => p.local && p.visitante);
        const indices = partidos.map(p => p.indice);
        return {
          bloque: b,
          id: b && b.id !== undefined ? b.id : String(i + 1),
          etiqueta: (b && b.etiqueta) || (indices.length ? `${Math.min(...indices)}-${Math.max(...indices)}` : String(i + 1)),
          partidos,
          prompt: String((b && b.prompt) || '')
        };
      }).filter(b => b.prompt.trim() && b.partidos.length);

      if (!prompts.length) {
        throw new Error('El archivo no trae bloques de Fase 2 con sus prompts. Usa uno creado con «Exportar Fase 2».');
      }

      const numero = datos.jornada === undefined || datos.jornada === null ? null : datos.jornada;
      if (fase2.prompts.length && !confirm('Ya tienes una Fase 2 preparada en este navegador. ¿Sustituirla por la del archivo?')) {
        decirFase2('Importación cancelada.');
        return;
      }

      const guardadas = datos.respuestas && typeof datos.respuestas === 'object' ? datos.respuestas : {};
      const respuestas = {};
      prompts.forEach(b => {
        const original = b.bloque || {};
        const pegada = typeof original.respuesta === 'string' ? original.respuesta
          : typeof guardadas[String(b.id)] === 'string' ? guardadas[String(b.id)] : '';
        if (pegada.trim()) respuestas[String(b.id)] = pegada;
      });

      // La jornada se busca por id y, si no está, por número: los ids cambian entre navegadores.
      const pendientes = modelo.jornadas.filter(j => !j.jugada);
      const idArchivo = String(datos.jornada_id || '');
      const coincide = pendientes.find(j => idArchivo && j.id === idArchivo)
        || pendientes.find(j => numero !== null && String(j.numero) === String(numero));

      fase2 = {
        jornadaId: coincide ? coincide.id : '',
        fechaCierre: String(datos.fecha_cierre || ''),
        jornadaNumero: numero !== null ? numero : (coincide ? coincide.numero : null),
        prompts: prompts.map(b => ({ id: b.id, etiqueta: b.etiqueta, partidos: b.partidos, prompt: b.prompt })),
        respuestas
      };
      filtroFase2 = 'todas';
      const cierre = $('#input-cierre-fase2');
      if (cierre) cierre.value = fase2.fechaCierre;
      guardarFase2();

      if (coincide) {
        const select = $('#selector-pendiente');
        if (select) select.value = coincide.id;
        seleccion.pendiente = coincide.id;
        renderMetodos();
      } else {
        renderFase2();
      }

      const validas = fase2.prompts.filter(b => {
        const r = resultadoFase2(b.id);
        return r && r.ok;
      }).length;
      decirFase2(`Fase 2 importada (jornada ${fase2.jornadaNumero || 'sin número'}): ` +
        `${num(fase2.prompts.length)} ${plural(fase2.prompts.length, 'bloque', 'bloques')}, ` +
        `${num(validas)} ${plural(validas, 'respuesta válida', 'respuestas válidas')} y ` +
        `${num(fichasFase2().length)} ${plural(fichasFase2().length, 'ficha', 'fichas')}.` +
        (coincide ? '' : ' Esa jornada no está cargada aquí: las fichas se ven, pero no ajustan ningún partido.'));
    } catch (error) {
      decirFase2('No he podido importar la Fase 2: ' + error.message, true);
    }
  }

  /* ------------------------------ métodos ---------------------------- */
  function renderMetodos() {
    const pendientes = modelo.jornadas.filter(j => !j.jugada);
    if (esAdmin() && fase2.jornadaId && !pendientes.some(j => j.id === fase2.jornadaId)) {
      fase2 = fase2Vacia();
      guardarFase2();
    }
    if (resultadoOptimizador && !pendientes.some(j => j.id === resultadoOptimizador.jornadaId)) {
      resultadoOptimizador = null;
    }
    const select = $('#selector-pendiente');

    select.innerHTML = pendientes.length
      ? pendientes.map(j => `<option value="${esc(j.id)}">${esc(etiquetaJornada(j))}</option>`).join('')
      : '<option value="">No hay jornadas futuras</option>';
    select.disabled = pendientes.length === 0;
    seleccion.pendiente = fijarSelect(select, seleccion.pendiente);

    $('#resultado-optimizador').innerHTML = resultadoOptimizador
      ? tarjetaOptimizador(resultadoOptimizador)
      : (pendientes.length
        ? '<div class="vacio">Elige una jornada futura, pon tu presupuesto (en euros o en columnas) y pulsa «Calcular».</div>'
        : `<div class="vacio">No hay ninguna jornada futura cargada: el optimizador necesita los 15 partidos de la próxima para poder doblar.${esAdmin()
            ? `<div class="barra-acciones" style="margin-top:10px">
              <button class="boton" data-accion="cargar-calendario">Buscar la próxima jornada</button>
            </div>`
            : ''}</div>`);

    const idFase2 = $('#selector-pendiente').value;
    if (fase2.jornadaId && fase2.jornadaId === idFase2) {
      const texto = resumenFase2();
      if (texto) $('#resultado-optimizador').insertAdjacentHTML('beforeend', `<p class="nota" style="margin-top:12px">${texto}</p>`);
    }

    $('#lista-metodos').innerHTML = bloquePerfil(equipos)
      + A.recomendaciones(modelo, diagnostico, equipos)
        .map(m => `<div class="metodo"><h4>${esc(m.titulo)}</h4><p>${esc(m.texto)}</p></div>`)
        .join('');

    $('#pronosticos-guardados').innerHTML = bloquePronosticos();

    // El consejo es de una jornada concreta: si cambias de jornada, caduca.
    if (consejo && consejo.jornadaId !== seleccion.pendiente) consejo = null;
    renderConsejo();
    renderFase2();
  }

  /** Rendimiento de los favoritos según los resultados: no es tu historial. */
  function bloquePerfil(equipos) {
    const perfil = A.perfilEquipos(equipos || []);
    if (!perfil.problematicos.length && !perfil.fiables.length) return '';
    const jugadas = modelo.jornadas.filter(j => j.jugada).length;

    const malos = perfil.problematicos.slice(0, 4).map(e => `<div class="metodo">
        <h4>${esc(e.nombre)}: no ganó en ${e.fallos} de ${e.comoFavorito} como favorito</h4>
        <p>${esc(e.mitigacion)}</p>
      </div>`).join('');

    const buenos = perfil.fiables.slice(0, 3).map(e => `<div class="metodo">
        <h4>${esc(e.nombre)}: ganó ${e.aciertos} de ${e.comoFavorito} como favorito</h4>
        <p>${esc(e.mitigacion)}</p>
      </div>`).join('');

    return `<div class="metodo">
        <h4>Los favoritos que más fallan (según los resultados)</h4>
        <p>Esto sale de las ${jugadas} jornadas con resultados cargadas, no de tus boletos: ${perfil.problematicos.length} equipos con muestra suficiente para sacar conclusiones y ${perfil.fiables.length} que responden como favoritos. El veredicto exige al menos ${A.CONFIG.MIN_FAVORITO} partidos como favorito; el resto queda como «sin historial».</p>
      </div>${malos}${buenos}`;
  }

  /* ------------------------------ pronósticos ------------------------- */
  let cambiosPronosticos = 0;

  /** Guarda los pronósticos (solo administrador) en la base local. */
  function guardarPronosticosEnNavegador() {
    cambiosPronosticos += 1;
    if (!esAdmin()) return;
    enviarJson('/api/pronosticos', {
      pronosticos,
      actualizado: new Date().toISOString()
    }).catch(error => {
      console.warn('No se pudo guardar los pronósticos en la base local:', error);
    });
  }

  /** Carga los pronósticos guardados del administrador. */
  async function cargarPronosticosDeServidor() {
    if (!esAdmin()) { pronosticos = []; return; }
    const datos = await pedirJson('/api/pronosticos');
    pronosticos = (Array.isArray(datos.pronosticos) ? datos.pronosticos : [])
      .filter(p => p && Array.isArray(p.partidos));
  }

  function clavePronostico(pr) {
    if (pr && pr.jornadaNumero !== null && pr.jornadaNumero !== undefined) return 'n:' + pr.jornadaNumero;
    return 'id:' + String((pr && pr.jornadaId) || '');
  }

  /** ¿La jornada elegida tiene Fase 2 preparada y al menos una respuesta válida? */
  function fase2DeJornada(id) {
    if (!id || fase2.jornadaId !== id || !fase2.prompts.length) return false;
    return fase2.prompts.some(b => {
      const r = resultadoFase2(b.id);
      return r && r.ok;
    });
  }

  function actualizarBotonPronostico() {
    const boton = $('#boton-guardar-pronostico');
    if (!boton) return;
    const select = $('#selector-pendiente');
    const id = select ? select.value : '';
    const jornada = modelo.jornadas.find(j => j.id === id && !j.jugada);
    const listo = Boolean(jornada && fase2DeJornada(id));
    boton.disabled = !listo;
    boton.title = listo
      ? 'Guarda el pronóstico de esta jornada con la Fase 2 aplicada.'
      : 'Prepara la Fase 2 de la jornada elegida y pega al menos una respuesta válida.';
  }

  /** Guarda el pronóstico de la jornada futura elegida con la Fase 2 aplicada. */
  function guardarPronostico() {
    const select = $('#selector-pendiente');
    const id = select ? select.value : '';
    const jornada = modelo.jornadas.find(j => j.id === id && !j.jugada);
    const partidos = (modelo.pendientes[id] || []).slice(0, 15);
    if (!jornada || partidos.length < 15) {
      decirFase2('Elige una jornada futura con sus 15 partidos para guardar el pronóstico.', true);
      return;
    }
    if (!fase2DeJornada(id)) {
      decirFase2('Prepara la Fase 2 de esta jornada y pega al menos una respuesta válida antes de guardar el pronóstico.', true);
      return;
    }
    const numero = jornada.numero !== undefined && jornada.numero !== null ? jornada.numero : null;
    const clave = clavePronostico({ jornadaNumero: numero, jornadaId: id });
    const existente = pronosticos.findIndex(p => clavePronostico(p) === clave);
    if (existente >= 0 && !confirm(`Ya hay un pronóstico guardado de la jornada ${numero !== null ? numero : ''}. ¿Sustituirlo por el actual?`)) return;
    const nuevo = A.crearPronostico(partidos, modelo, fichasFase2(), contextoFase2(), {
      jornadaId: id,
      jornadaNumero: numero,
      fechaGuardado: new Date().toISOString()
    });
    if (!nuevo) {
      decirFase2('No se pudo calcular el pronóstico de esta jornada.', true);
      return;
    }
    if (existente >= 0) pronosticos.splice(existente, 1);
    pronosticos.push(nuevo);
    pronosticos.sort((a, b) => (Number(a.jornadaNumero) || 0) - (Number(b.jornadaNumero) || 0));
    guardarPronosticosEnNavegador();
    renderMetodos();
    decirFase2(`Pronóstico${numero !== null ? ` de la jornada ${numero}` : ''} guardado: ${num(nuevo.partidos.length - 1)} signos y pleno. Se comprobará cuando la jornada tenga resultados.`);
  }

  function borrarPronostico(clave) {
    const i = pronosticos.findIndex(p => clavePronostico(p) === clave);
    if (i < 0) return;
    if (!confirm('¿Borrar este pronóstico guardado?')) return;
    pronosticos.splice(i, 1);
    guardarPronosticosEnNavegador();
    renderMetodos();
  }

  function jornadaDePronostico(pr) {
    if (!pr) return null;
    if (pr.jornadaNumero !== null && pr.jornadaNumero !== undefined) {
      const porNumero = estado.jornadas.find(j => j.numero !== undefined && String(j.numero) === String(pr.jornadaNumero));
      if (porNumero) return porNumero;
    }
    return estado.jornadas.find(j => j.id === pr.jornadaId) || null;
  }

  function fechaHoraTexto(iso) {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleString('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  }

  /** Fichas y contexto que se aplicaron a un partido en el pronóstico guardado. */
  function textoAjustePronostico(p) {
    const a = p.ajuste;
    if (!a) return '';
    const lineas = [];
    [['local', p.local], ['visitante', p.visitante]].forEach(([lado, nombre]) => {
      const x = a[lado];
      if (!x) return;
      const fichas = Array.isArray(x.aplicadas) ? x.aplicadas : [];
      const ctx = x.contexto || { elo: 0, motivos: [] };
      const total = Number(x.total) || 0;
      if (!total && !fichas.length && !(ctx.motivos || []).length) return;
      const partes = [];
      fichas.forEach(f => {
        const estado = ESTADO_FASE2[f.estado] || { texto: f.estado };
        partes.push(`${esc(f.futbolista)} (${esc(estado.texto)}${f.verificado ? '' : ', candidata'}) −${num(Math.abs(f.valor))}`);
      });
      (ctx.motivos || []).forEach(m => {
        partes.push(`${esc(m.texto)} ${m.elo > 0 ? '+' : '−'}${num(Math.abs(m.elo))}`);
      });
      if (!partes.length) return;
      const signo = total > 0 ? '−' : (total < 0 ? '+' : '');
      lineas.push(`<div><strong>${esc(nombre)}</strong> ${signo}${num(Math.abs(total))} Elo: ${partes.join(' · ')}</div>`);
    });
    return lineas.join('');
  }

  function etiquetaEfectoFase2(efecto) {
    if (efecto === 'ayuda') return '<span class="etiqueta-mini etiqueta-acierto">ayudó</span>';
    if (efecto === 'perjuicio') return '<span class="etiqueta-mini etiqueta-fallo">perjudicó</span>';
    if (efecto === 'acierto-igual') return '<span class="etiqueta-mini etiqueta-acierto">acertó igual</span>';
    if (efecto === 'fallo-igual') return '<span class="etiqueta-mini etiqueta-fallo">falló igual</span>';
    if (efecto === 'sin-resultado') return '<span class="nota">sin resultado</span>';
    return '';
  }

  function tarjetaPronostico(pr) {
    const numero = pr.jornadaNumero !== null && pr.jornadaNumero !== undefined ? pr.jornadaNumero : null;
    const titulo = `Jornada ${numero !== null ? esc(String(numero)) : 'sin número'}`;
    const jugada = jornadaDePronostico(pr);
    const jugados = jugada ? (modelo.porJornada[jugada.id] || []) : [];
    const ev = A.evaluarPronostico(pr, jugados);
    const clave = clavePronostico(pr);
    const guardado = fechaHoraTexto(pr.fechaGuardado);
    const signos = pr.partidos.filter(p => !p.esPleno).map(p => p.signo).join(' ');
    const plenoGuardado = pr.partidos.find(p => p.esPleno);
    const plenoTxt = plenoGuardado && plenoGuardado.marcador ? A.textoPleno(plenoGuardado.marcador) : '';
    const conAjuste = pr.partidos.filter(p => p.ajuste
      && ((p.ajuste.local && Number(p.ajuste.local.total)) || (p.ajuste.visitante && Number(p.ajuste.visitante.total)))).length;

    const cabecera = `<div class="fila-entre">
        <div>
          <h3 style="margin:0;font-size:14.5px">${titulo}</h3>
          <p class="nota" style="margin:6px 0 0">Guardado${guardado ? ' el ' + esc(guardado) : ''} con Fase 2 en ${num(conAjuste)} ${plural(conAjuste, 'partido', 'partidos')}. Pronóstico (signo más probable con Fase 2, sin dobles ni ajuste de empates): <strong style="color:var(--texto);letter-spacing:1.5px">${esc(signos)}</strong>${plenoTxt ? ` <span style="color:var(--tenue)">|</span> <strong style="color:var(--texto)">${esc(plenoTxt)}</strong>` : ''}</p>
        </div>
        <button class="boton secundario" data-accion="borrar-pronostico" data-clave="${esc(clave)}">Borrar pronóstico</button>
      </div>`;

    if (!jugada) {
      return `<div class="pronostico-guardado">${cabecera}
        <p class="nota" style="margin-top:10px">Esta jornada ya no está cargada. Carga sus resultados para poder comprobar el pronóstico.</p>
      </div>`;
    }

    const conResultados = ev && (ev.totalSignos > 0 || (ev.pleno && ev.pleno.disponible));
    if (!conResultados) {
      return `<div class="pronostico-guardado">${cabecera}
        <p class="nota" style="margin-top:10px">Pendiente de resultados: cuando la jornada acabe, aquí verás cuántos acertó el modelo y si la Fase 2 ayudó o perjudicó.</p>
      </div>`;
    }

    const pleno = ev.pleno;
    const plenoTextoModelo = pleno && pleno.pronosticado ? A.textoPleno(pleno.pronosticado) : '—';
    const plenoTextoBase = pleno && pleno.pronosticadoBase ? A.textoPleno(pleno.pronosticadoBase) : '';
    let datoPleno;
    if (pleno && pleno.disponible) {
      const detallePleno = `real ${A.textoPleno(pleno.real)} · modelo ${plenoTextoModelo}` +
        (plenoTextoBase && plenoTextoBase !== plenoTextoModelo ? ` · sin Fase 2 ${plenoTextoBase}` : '');
      datoPleno = dato('Pleno al 15', pleno.acertado ? 'Acertado' : 'Fallado', detallePleno, pleno.acertado ? 'bueno' : 'malo');
    } else {
      datoPleno = dato('Pleno al 15', '—', 'sin marcador guardado en los resultados');
    }
    const parcial = ev.totalSignos < 14 ? ' · resultados parciales' : '';
    const resumen = [
      dato('Aciertos con Fase 2', `${num(ev.aciertos)} / ${num(ev.totalSignos)}`, `${pct(ev.tasaAciertos)}${parcial}`,
        ev.aciertos > ev.aciertosBase ? 'bueno' : (ev.aciertos < ev.aciertosBase ? 'aviso' : '')),
      dato('Aciertos sin Fase 2', `${num(ev.aciertosBase)} / ${num(ev.totalSignos)}`, `${pct(ev.tasaAciertosBase)} · solo Elo base`),
      dato('Efecto de la Fase 2 (signos)', `${num(ev.fase2.ayudas)} ${plural(ev.fase2.ayudas, 'ayuda', 'ayudas')}`,
        `${num(ev.fase2.perjuicios)} ${plural(ev.fase2.perjuicios, 'perjuicio', 'perjuicios')} · ${num(ev.fase2.partidos)} ${plural(ev.fase2.partidos, 'partido ajustado', 'partidos ajustados')} de los 14`,
        ev.fase2.ayudas > ev.fase2.perjuicios ? 'bueno' : (ev.fase2.perjuicios > ev.fase2.ayudas ? 'malo' : '')),
      datoPleno
    ].join('');

    const filasFase2 = ev.detalle.filter(d => d.tieneFase2).map(d => {
      const antes = d.esPleno
        ? `${d.marcadorBase ? esc(A.textoPleno(d.marcadorBase)) : '—'}${d.probPlenoBase !== null && d.probPlenoBase !== undefined ? ` <span class="nota">${pct(d.probPlenoBase)}</span>` : ''}`
        : `<span class="signo signo-${esc(d.signoBase)}">${esc(d.signoBase)}</span>${d.probSignoBase !== null ? ` <span class="nota">${pct(d.probSignoBase)}</span>` : ''}`;
      const despues = d.esPleno
        ? `${d.marcador ? esc(A.textoPleno(d.marcador)) : '—'}${d.probPleno !== null && d.probPleno !== undefined ? ` <span class="nota">${pct(d.probPleno)}</span>` : ''}`
        : `<span class="signo signo-${esc(d.signo)}">${esc(d.signo)}</span>${d.probSigno !== null ? ` <span class="nota">${pct(d.probSigno)}</span>` : ''}`;
      const real = d.esPleno
        ? (d.realMarcador ? esc(A.textoPleno(d.realMarcador)) : '—')
        : (d.realSigno ? `<span class="signo signo-${esc(d.realSigno)}">${esc(d.realSigno)}</span>` : '—');
      return `<tr>
          <td class="num">${num(d.indice)}</td>
          <td>${esc(d.local)} <span style="color:var(--tenue)">vs</span> ${esc(d.visitante)}</td>
          <td style="font-size:12px;line-height:1.55;color:var(--suave)">${textoAjustePronostico(d)}</td>
          <td>${antes}</td>
          <td>${despues}</td>
          <td>${real}</td>
          <td>${etiquetaEfectoFase2(d.efecto)}</td>
        </tr>`;
    }).join('');

    const revision = filasFase2
      ? `<h3 style="font-size:14px;margin:18px 0 6px">Revisión de la Fase 2</h3>
        <p class="nota" style="margin:0 0 8px">Partidos donde las fichas o el contexto cambiaron el Elo. «Antes» es el Elo base y «Después» el ajustado. «Ayudó» = acertó con Fase 2 y fallaba sin ella; «perjudicó» = al revés.</p>
        <div class="tabla-scroll">
          <table class="tabla">
            <thead><tr><th>#</th><th>Partido</th><th>Fase 2 aplicada</th><th>Antes</th><th>Después</th><th>Resultado</th><th>Efecto</th></tr></thead>
            <tbody>${filasFase2}</tbody>
          </table>
        </div>`
      : '<p class="nota" style="margin-top:12px">Esta jornada no tenía ajustes de Fase 2 aplicados en ningún partido.</p>';

    const filasTodo = ev.detalle.map(d => {
      const pred = d.esPleno
        ? `${d.marcador ? esc(A.textoPleno(d.marcador)) : '—'}${d.probPleno !== null && d.probPleno !== undefined ? ` <span class="nota">${pct(d.probPleno)}</span>` : ''}`
        : `<span class="signo signo-${esc(d.signo)}">${esc(d.signo)}</span>`;
      const base = d.esPleno
        ? `${d.marcadorBase ? esc(A.textoPleno(d.marcadorBase)) : '—'}${d.probPlenoBase !== null && d.probPlenoBase !== undefined ? ` <span class="nota">${pct(d.probPlenoBase)}</span>` : ''}`
        : `<span class="signo signo-${esc(d.signoBase)}">${esc(d.signoBase)}</span>`;
      const real = d.esPleno
        ? (d.realMarcador ? esc(A.textoPleno(d.realMarcador)) : '—')
        : (d.realSigno ? `<span class="signo signo-${esc(d.realSigno)}">${esc(d.realSigno)}</span>` : '—');
      const acierto = d.acerto === null || d.acerto === undefined
        ? '<span class="nota">sin resultado</span>'
        : (d.acerto ? '<span class="etiqueta-mini etiqueta-acierto">sí</span>' : '<span class="etiqueta-mini etiqueta-fallo">no</span>');
      return `<tr>
          <td class="num">${num(d.indice)}</td>
          <td>${esc(d.local)} <span style="color:var(--tenue)">vs</span> ${esc(d.visitante)}${d.esPleno ? ' <span class="etiqueta-mini" style="background:rgba(47,208,122,.14);color:#a9f5c9">pleno</span>' : ''}</td>
          <td>${pred}</td>
          <td>${base}</td>
          <td>${real}</td>
          <td>${acierto}</td>
        </tr>`;
    }).join('');

    return `<div class="pronostico-guardado">
      ${cabecera}
      <div class="resumen">${resumen}</div>
      ${revision}
      <details class="bloque" style="margin-top:16px">
        <summary>Ver los 15 pronósticos</summary>
        <div class="tabla-scroll">
          <table class="tabla">
            <thead><tr><th>#</th><th>Partido</th><th>Con Fase 2</th><th>Sin Fase 2</th><th>Resultado</th><th>Acierto</th></tr></thead>
            <tbody>${filasTodo}</tbody>
          </table>
        </div>
      </details>
    </div>`;
  }

  function bloquePronosticos() {
    if (!pronosticos.length) {
      return '<div class="vacio">No hay pronósticos guardados. Prepara la Fase 2 de una jornada futura y pulsa «Guardar pronóstico».</div>';
    }
    return pronosticos.slice().reverse().map(tarjetaPronostico).join('');
  }

  /** Traduce el plan del optimizador a «doble aquí porque…». */
  /** Resumen del ajuste opcional de empates y de sus límites. */
  function bloqueAjusteEmpates(ajuste) {
    if (!ajuste) return '';
    const real = pct(ajuste.xDespues / 14, 1);
    const detalle = ajuste.aplicados
      ? `Se cambiaron a X las casillas ${ajuste.partidos.join(', ')}.`
      : (ajuste.xAntes >= ajuste.objetivoPartidos
        ? `El boleto ya tenía ${ajuste.xAntes} X; no hacía falta cambiar nada.`
        : 'No quedaban casillas simples para añadir X.');
    const pendiente = ajuste.faltan
      ? ` Faltan ${ajuste.faltan} X para llegar al objetivo: los dobles y triples no se tocan.`
      : '';
    return `<div class="bloque" style="margin-top:12px;padding:12px 14px;border-radius:10px;background:rgba(255,183,77,.07);border:1px solid rgba(255,183,77,.22);font-size:13px;line-height:1.65">
      <strong>Ajuste de empates:</strong> objetivo ${num(ajuste.porcentaje)}% → ${ajuste.xDespues} de 14 X (${real}).
      ${detalle}${pendiente}
      <span style="color:var(--suave)">La P(15) ya incluye este ajuste; no es la columna óptima sin ajuste.</span>
    </div>`;
  }

  /** Ficha del Elige 8: los 8 partidos marcados, su probabilidad y su coste aparte. */
  function bloqueElige8(resultado) {
    const e8 = resultado.elige8;
    if (!e8) return '';
    const lista = e8.partidos
      .map(p => `<span class="chip-boton" style="cursor:default">${p.indice} · ${esc(p.signos)}</span>`)
      .join(' ');
    return `<div class="bloque" style="margin-top:16px;padding:14px 16px;border-radius:12px;background:rgba(79,140,255,.07);border:1px solid rgba(79,140,255,.22)">
      <div style="display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;align-items:center">
        <div>
          <div style="font-size:11px;color:var(--tenue);text-transform:uppercase;letter-spacing:.08em">Elige 8 · ${e8.modo === 'barato' ? 'lo más barato' : (e8.modo === 'cabe' ? 'lo mejor que quepa' : 'más probable')}</div>
          <div style="font-size:22px;font-weight:700;margin-top:2px">${probTexto(e8.p8)} <span style="font-size:12px;color:var(--suave);font-weight:500">de acertar los 8</span></div>
        </div>
        <div style="text-align:right">
          <div class="chip">+${euros(e8.coste)}</div>
          <div class="sub" style="margin-top:4px">${e8.columnas} ${e8.columnas === 1 ? 'combinación' : 'combinaciones'} de Elige 8</div>
        </div>
      </div>
      <p class="nota" style="margin:10px 0 0">Partidos marcados: ${lista}</p>
    </div>`;
  }

  function bloquePlan(plan) {
    const filas = plan.partidos
      .filter(p => p.doble || p.aviso || p.veredicto === 'fiable')
      .map(p => {
        const propuesta = p.doble
          ? `<span class="etiqueta-mini etiqueta-acierto">doble ${esc(p.signos)}</span>`
          : (p.aviso ? '<span class="etiqueta-mini etiqueta-fallo">fijo arriesgado</span>' : '<span class="etiqueta-mini etiqueta-acierto">fijo con respaldo</span>');
        return `<tr>
          <td class="num">${p.indice}</td>
          <td>${esc(p.local)} <span style="color:var(--tenue)">vs</span> ${esc(p.visitante)}</td>
          <td>${propuesta}</td>
          <td style="color:var(--suave)">${esc(p.motivo)}</td>
        </tr>`;
      }).join('');

    if (!filas) return '';

    return `<div style="margin-top:18px">
      <h3 style="font-size:14px;margin:0 0 8px">Plan de mitigación</h3>
      <p class="nota" style="margin:0 0 10px">Cada doble y cada fijo, con su motivo. Los «fijo arriesgado» son los que pides doblar si te sobra presupuesto.</p>
      <div class="tabla-scroll">
        <table class="tabla">
          <thead><tr><th>#</th><th>Partido</th><th>Propuesta</th><th>Por qué</th></tr></thead>
          <tbody>${filas}</tbody>
        </table>
      </div>
    </div>`;
  }

  /** Enlace a la fuente si es una URL válida; si no, solo el texto. */
  function enlaceFase2(url, texto, clase) {
    const limpio = String(url || '').trim();
    const contenido = esc(texto);
    if (!/^https?:\/\//i.test(limpio)) return contenido;
    return `<a class="${clase || 'fase2-enlace'}" href="${esc(limpio)}" target="_blank" rel="noopener" title="Abrir la fuente">${contenido}</a>`;
  }

  /** Cómo cambió el pronóstico del partido por las fichas y el contexto de Fase 2. */
  function celdaFase2(d) {
    const a = d.ajuste;
    if (!a) return '<span style="color:var(--tenue)">—</span>';
    const fLocal = a.local && a.local.aplicadas ? a.local : { puntos: 0, aplicadas: [] };
    const fVisitante = a.visitante && a.visitante.aplicadas ? a.visitante : { puntos: 0, aplicadas: [] };
    const cLocal = (a.local && a.local.contexto) || { elo: 0, motivos: [] };
    const cVisitante = (a.visitante && a.visitante.contexto) || { elo: 0, motivos: [] };

    const linea = (equipo, fichas, contexto, signo, antes, ahora) => {
      const trozos = [];
      if (fichas.aplicadas.length) trozos.push(`−${num(fichas.puntos)}`);
      if (contexto.elo) trozos.push(`contexto ${contexto.elo > 0 ? '+' : '−'}${num(Math.abs(contexto.elo))}`);
      if (!trozos.length) return '';
      return `<div style="white-space:nowrap"><strong>${esc(equipo)}</strong> ${trozos.join(' · ')} · ${signo} ${pct(antes)} → ${pct(ahora)}</div>`;
    };

    const lineas = [
      linea(d.local, fLocal, cLocal, '1', d.probsBase ? d.probsBase.p1 : 0, d.probs.p1),
      linea(d.visitante, fVisitante, cVisitante, '2', d.probsBase ? d.probsBase.p2 : 0, d.probs.p2)
    ].filter(Boolean);
    if (!lineas.length) return '<span style="color:var(--tenue)">—</span>';

    const cambio = d.signoBase && d.signoBase !== d.signoProbable
      ? ' <span class="etiqueta-mini etiqueta-sorpresa">cambia el signo</span>'
      : '';

    const calculo = calculoFase2(d);
    return `<div style="font-size:11.5px;line-height:1.55;color:var(--suave)">${lineas.join('')}${cambio}${calculo}</div>`;
  }

  /** Cálculo paso a paso del ajuste de Fase 2 de un partido (desplegable «ver más»). */
  function calculoFase2(d) {
    const a = d.ajuste;
    if (!a) return '';
    const bloques = [];

    const equipo = (nombre, x, base, final) => {
      if (!x) return;
      const fichas = x.aplicadas || [];
      const ctx = x.contexto || { elo: 0, motivos: [], fuente: '' };
      if (!fichas.length && !ctx.motivos.length) return;

      const delta = Math.round((final - base) * 100) / 100;
      const cambio = delta === 0 ? 'sin cambio'
        : `${delta > 0 ? '+' : '−'}${num(Math.abs(delta))} Elo`;
      const partes = [`<div class="fase2-calculo-cabecera">
          <strong>${esc(nombre)}</strong>
          <span class="fase2-calculo-cambio ${delta > 0 ? 'sube' : delta < 0 ? 'baja' : ''}">${cambio}</span>
        </div>`,
      `<div class="fase2-calculo-fila"><span class="fase2-calculo-etiqueta">Elo base</span><span class="fase2-calculo-num">${num(base)}</span></div>`];

      if (fichas.length) {
        const suma = fichas.reduce((s, f) => s + (Number(f.valor) || 0), 0);
        const tope = suma > x.puntos ? ` <span class="fase2-calculo-tope">tope ${num(x.puntos)}</span>` : '';
        const items = fichas.map(f => {
          const estado = ESTADO_FASE2[f.estado] || { texto: f.estado, clase: '' };
          return `<div class="fase2-calculo-item">
              <span class="etiqueta-mini ${estado.clase}">${esc(estado.texto)}</span>
              <span class="fase2-calculo-texto">${enlaceFase2(f.fuente, f.futbolista)} <span class="nota">${f.verificado ? 'verificada' : 'candidata'}</span></span>
              <span class="fase2-calculo-puntos">−${num(Math.abs(f.valor))}</span>
            </div>`;
        }).join('');
        partes.push(`<div class="fase2-calculo-grupo">
            <div class="fase2-calculo-grupo-titulo"><span class="fase2-calculo-etiqueta">Fichas</span>${tope}<span class="fase2-calculo-puntos">−${num(x.puntos)}</span></div>
            ${items}
          </div>`);
      }

      if (ctx.motivos.length) {
        const items = ctx.motivos.map(m => {
          const insignia = m.tipo === 'porcentaje' ? '%' : 'comp.';
          return `<div class="fase2-calculo-item">
              <span class="etiqueta-mini">${insignia}</span>
              <span class="fase2-calculo-texto">${enlaceFase2(m.fuente || ctx.fuente, m.texto)}</span>
              <span class="fase2-calculo-puntos">${m.elo > 0 ? '+' : '−'}${num(Math.abs(m.elo))}</span>
            </div>`;
        }).join('');
        partes.push(`<div class="fase2-calculo-grupo">
            <div class="fase2-calculo-grupo-titulo"><span class="fase2-calculo-etiqueta">Contexto</span><span class="fase2-calculo-puntos">${ctx.elo > 0 ? '+' : '−'}${num(Math.abs(ctx.elo))}</span></div>
            ${items}
          </div>`);
      }

      const paso = delta === 0 ? '' : ` <span class="nota">(${num(base)} ${delta > 0 ? '+' : '−'} ${num(Math.abs(delta))})</span>`;
      partes.push(`<div class="fase2-calculo-final">Elo en el partido <strong class="fase2-calculo-num">${num(final)}</strong>${paso}</div>`);
      bloques.push(`<div class="fase2-calculo-equipo">${partes.join('')}</div>`);
    };
    equipo(d.local, a.local, d.ratingBaseLocal, d.ratingLocal);
    equipo(d.visitante, a.visitante, d.ratingBaseVisitante, d.ratingVisitante);
    if (!bloques.length) return '';

    const antes = d.probsBase || { p1: 0, pX: 0, p2: 0 };
    const ahora = d.probs || { p1: 0, pX: 0, p2: 0 };
    const probs = [['1', 'p1', 'azul'], ['X', 'pX', 'ambar'], ['2', 'p2', 'rojo']].map(([signo, clave, color]) =>
      `<div class="fase2-calculo-prob">
          <span class="fase2-calculo-signo ${color}">${signo}</span>
          <span class="nota">${pct(antes[clave])} →</span>
          <strong>${pct(ahora[clave])}</strong>
        </div>`).join('');
    bloques.push(`<div class="fase2-calculo-probs">
        <div class="fase2-calculo-etiqueta">Probabilidades 1 · X · 2</div>
        <div class="fase2-calculo-prob-grid">${probs}</div>
      </div>`);

    return `<span class="fase2-ver-mas">
        <button type="button" class="fase2-ver-mas-boton" data-accion="ver-fase2" aria-expanded="false">ver más</button>
        <div class="fase2-calculo" hidden>${bloques.join('')}</div>
      </span>`;
  }

  let popupFase2 = null;

  /** Cierra el popup del cálculo de Fase 2, si está abierto. */
  function cerrarPopupFase2() {
    if (!popupFase2) return;
    popupFase2.el.remove();
    if (popupFase2.boton && popupFase2.boton.isConnected) {
      popupFase2.boton.setAttribute('aria-expanded', 'false');
    }
    popupFase2 = null;
  }

  /** Coloca el popup junto al botón, sin salirse de la ventana. */
  function posicionarPopupFase2() {
    if (!popupFase2) return;
    const { el, boton } = popupFase2;
    const r = boton.getBoundingClientRect();
    const ancho = el.offsetWidth;
    const alto = el.offsetHeight;
    const margen = 8;
    let left = r.left - 24;
    if (left + ancho > window.innerWidth - margen) left = window.innerWidth - ancho - margen;
    if (left < margen) left = margen;
    let top = r.bottom + 6;
    if (top + alto > window.innerHeight - margen) top = r.top - alto - 6;
    if (top < margen) top = margen;
    el.style.left = `${Math.round(left + window.scrollX)}px`;
    el.style.top = `${Math.round(top + window.scrollY)}px`;
  }

  /** Abre o cierra el popup del cálculo de Fase 2 de un partido. */
  function alternarPopupFase2(boton) {
    if (popupFase2 && popupFase2.boton === boton) {
      cerrarPopupFase2();
      return;
    }
    cerrarPopupFase2();
    const panel = boton.parentElement && boton.parentElement.querySelector('.fase2-calculo');
    if (!panel) return;
    const popup = document.createElement('div');
    popup.className = 'fase2-popup';
    popup.setAttribute('role', 'dialog');
    popup.setAttribute('aria-label', 'Cálculo de Fase 2');
    const clon = panel.cloneNode(true);
    clon.removeAttribute('hidden');
    clon.hidden = false;
    popup.appendChild(clon);
    document.body.appendChild(popup);
    popupFase2 = { el: popup, boton };
    boton.setAttribute('aria-expanded', 'true');
    posicionarPopupFase2();
  }

  /** Detalle del ajuste de Fase 2 en el pleno: fichas, contexto y goles esperados. */
  function notaPlenoFase2(pleno) {
    const a = pleno && pleno.ajuste;
    if (!a) return '';

    const dec = n => (n === null || n === undefined ? '—' : n.toFixed(2).replace('.', ','));
    const partes = [];
    const parte = (equipo, x) => {
      if (!x) return;
      const trozos = [];
      if ((x.aplicadas || []).length && x.puntos) trozos.push(`−${num(x.puntos)} puntos`);
      const elo = x.contexto && x.contexto.elo ? x.contexto.elo : 0;
      if (elo) trozos.push(`contexto ${elo > 0 ? '+' : '−'}${num(Math.abs(elo))}`);
      if (trozos.length) partes.push(`${esc(equipo)} ${trozos.join(' y ')}`);
    };
    parte(pleno.local, a.local);
    parte(pleno.visitante, a.visitante);
    if (!partes.length) return '';
    const base = pleno.marcadorBase;
    const ahora = pleno.lambdas;
    const goles = base && ahora
      ? ` Goles esperados: ${esc(pleno.local)} ${dec(base.lambdaLocal)} → ${dec(ahora.local)}; ${esc(pleno.visitante)} ${dec(base.lambdaVisitante)} → ${dec(ahora.visitante)}.`
      : '';

    return `<p class="nota" style="margin:8px 0 0">Fase 2: ${partes.join(' y ')}.${goles}</p>`;
  }

  /* ------------------------------ PDF del optimizador ------------------ */

  function cerrarPdfOptimizador() {
    const overlay = $('#pdf-overlay');
    if (overlay) overlay.remove();
  }

  /** Enlace a una fuente con la URL visible, para que el PDF se pueda leer en papel. */
  function fuentePdf(url, texto) {
    const limpio = String(url || '').trim();
    const etiqueta = esc(texto);
    if (!/^https?:\/\//i.test(limpio)) return etiqueta;
    return `<a class="pdf-enlace" href="${esc(limpio)}">${etiqueta}</a> <span class="pdf-url">${esc(limpio).replace(/\//g, '/&#8203;')}</span>`;
  }

  /** Bloque de un equipo en el detalle de Fase 2 («ver más») del PDF. */
  function equipoPdf(nombre, x, base, final) {
    if (!x) return '';
    const fichas = x.aplicadas || [];
    const ctx = x.contexto || { elo: 0, motivos: [], fuente: '' };
    if (!fichas.length && !ctx.motivos.length) return '';
    const conElo = Number.isFinite(base) && Number.isFinite(final);
    const delta = conElo ? Math.round((final - base) * 100) / 100 : null;
    const cambio = delta === null ? ''
      : (delta === 0 ? 'sin cambio' : `${delta > 0 ? '+' : '−'}${num(Math.abs(delta))} Elo`);
    const claseCambio = delta > 0 ? 'sube' : (delta < 0 ? 'baja' : '');
    const filas = [];
    if (conElo) {
      filas.push(`<div class="pdf-par"><span class="pdf-clave">Elo base</span><span class="pdf-valor">${num(base)}</span></div>`);
    }
    if (fichas.length) {
      const suma = fichas.reduce((s, f) => s + (Number(f.valor) || 0), 0);
      const items = fichas.map(f => {
        const estado = ESTADO_FASE2[f.estado] || { texto: f.estado };
        return `<div class="pdf-item"><span class="pdf-chip">${esc(estado.texto)}</span> ${fuentePdf(f.fuente, f.futbolista)} <span class="pdf-nota">(${f.verificado ? 'verificada' : 'candidata'})</span> <span class="pdf-puntos">−${num(Math.abs(f.valor))}</span></div>`;
      }).join('');
      filas.push(`<div class="pdf-par"><span class="pdf-clave">Fichas</span><span class="pdf-valor"><strong>−${num(x.puntos)}</strong>${suma > x.puntos ? ` <span class="pdf-nota">(tope ${num(x.puntos)})</span>` : ''}</span></div><div class="pdf-items">${items}</div>`);
    }
    if (ctx.motivos.length) {
      const items = ctx.motivos.map(m => {
        const insignia = m.tipo === 'porcentaje' ? '% victorias' : 'competiciones';
        return `<div class="pdf-item"><span class="pdf-chip">${insignia}</span> ${fuentePdf(m.fuente || ctx.fuente, m.texto)} <span class="pdf-puntos">${m.elo > 0 ? '+' : '−'}${num(Math.abs(m.elo))}</span></div>`;
      }).join('');
      filas.push(`<div class="pdf-par"><span class="pdf-clave">Contexto</span><span class="pdf-valor"><strong>${ctx.elo > 0 ? '+' : '−'}${num(Math.abs(ctx.elo))}</strong></span></div><div class="pdf-items">${items}</div>`);
    }
    if (conElo) {
      filas.push(`<div class="pdf-par"><span class="pdf-clave">Elo en el partido</span><span class="pdf-valor"><strong>${num(final)}</strong>${delta ? ` <span class="pdf-nota">(${num(base)} ${delta > 0 ? '+' : '−'} ${num(Math.abs(delta))})</span>` : ''}</span></div>`);
    }
    return `<div class="pdf-equipo">
      <div class="pdf-equipo-nombre">${esc(nombre)}${cambio ? ` <span class="pdf-cambio ${claseCambio}">${cambio}</span>` : ''}</div>
      ${filas.join('')}
    </div>`;
  }

  /** Bloque de un partido (1-14): resultado, si es Elige 8 y detalle de Fase 2 («ver más»). */
  function bloqueFase2Pdf(d, resultado) {
    const e8 = resultado && resultado.elige8;
    const enOcho = Boolean(e8 && e8.indices.includes(d.indice));
    const a = d.ajuste;
    const local = a ? equipoPdf(d.local, a.local, d.ratingBaseLocal, d.ratingLocal) : '';
    const visitante = a ? equipoPdf(d.visitante, a.visitante, d.ratingBaseVisitante, d.ratingVisitante) : '';
    let contenido;
    if (local || visitante) {
      const antes = d.probsBase || { p1: 0, pX: 0, p2: 0 };
      const ahora = d.probs || { p1: 0, pX: 0, p2: 0 };
      const probs = [['1', 'p1'], ['X', 'pX'], ['2', 'p2']]
        .map(([s, k]) => `<span class="pdf-prob"><span class="pdf-prob-signo">${s}</span> ${pct(antes[k])} → <strong>${pct(ahora[k])}</strong></span>`).join('');
      contenido = `<div class="pdf-equipos">${local}${visitante}</div>
        <div class="pdf-prob-linea"><span class="pdf-clave">Probabilidades</span><span class="pdf-probs">${probs}</span></div>`;
    } else {
      contenido = '<p class="pdf-sin-datos">Sin fichas ni contexto de Fase 2.</p>';
    }
    return `<div class="pdf-bloque">
      <div class="pdf-partido">
        <span class="pdf-num-partido">${d.indice}</span>
        <span class="pdf-partido-nombre">${esc(d.local)} <span class="pdf-vs">vs</span> ${esc(d.visitante)}${d.ajustadoX ? ' <span class="pdf-nota">(X ajustada)</span>' : ''}</span>
        <span class="pdf-resultado">${esc(d.elegidos)}</span>
        <span class="pdf-e8 ${enOcho ? 'si' : 'no'}">${enOcho ? 'E8' : 'no E8'}</span>
      </div>
      ${contenido}
    </div>`;
  }

  /** Documento imprimible (PDF) con el resultado del optimizador y el detalle de Fase 2. */
  function documentoPdfOptimizador(resultado) {
    const jornada = modelo.jornadas.find(j => j.id === resultado.jornadaId);
    const costeTotal = resultado.costeTotal ? resultado.costeTotal.total : resultado.coste;
    const minimoAplicado = Boolean(resultado.costeTotal && resultado.costeTotal.minimoAplicado);
    const titulo = resultado.ajusteEmpates && resultado.ajusteEmpates.aplicados
      ? 'Quiniela ajustada a empates'
      : 'Quiniela óptima';
    const ahora = new Date();
    const generado = ahora.toLocaleDateString('es-ES') + ' ' + ahora.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });
    const dec = n => (n === null || n === undefined ? '—' : Number(n).toFixed(2).replace('.', ','));
    const e8 = resultado.elige8;
    const etiquetaE8 = e8
      ? (e8.modo === 'barato' ? 'lo más barato' : (e8.modo === 'cabe' ? 'lo mejor que quepa' : 'más probable'))
      : '';
    const datoPdf = (etiqueta, valor, detalle, clase) => `<div class="pdf-dato${clase ? ' ' + clase : ''}">
        <div class="pdf-dato-titulo">${esc(etiqueta)}</div>
        <div class="pdf-dato-valor">${esc(valor)}</div>
        ${detalle ? `<div class="pdf-dato-sub">${esc(detalle)}</div>` : ''}
      </div>`;

    const restricciones = [];
    if (resultado.sin === 'dobles') restricciones.push('sin dobles (solo fijos y triples)');
    if (resultado.sin === 'triples') restricciones.push('sin triples (solo fijos y dobles)');
    if (resultado.maximo) {
      restricciones.push(`presupuesto máximo ${euros(resultado.maximo)}${resultado.sobra > 0 ? ` (sobran ${euros(resultado.sobra)})` : ''}`);
    } else if (resultado.columnas !== resultado.presupuesto) {
      restricciones.push(`máximo pedido: ${num(resultado.presupuesto)} columnas`);
    }

    const bloquesPartidos = resultado.detalle.map(d => bloqueFase2Pdf(d, resultado));
    if (resultado.pleno) {
      const pl = resultado.pleno;
      const a = pl.ajuste;
      const local = a ? equipoPdf(pl.local, a.local, null, null) : '';
      const visitante = a ? equipoPdf(pl.visitante, a.visitante, null, null) : '';
      let contenido;
      if (local || visitante) {
        const base = pl.marcadorBase;
        const lambdas = pl.lambdas;
        const goles = base && lambdas
          ? `<div class="pdf-par"><span class="pdf-clave">Goles esperados</span><span class="pdf-valor">${esc(pl.local)}: ${dec(base.lambdaLocal)} → <strong>${dec(lambdas.local)}</strong> · ${esc(pl.visitante)}: ${dec(base.lambdaVisitante)} → <strong>${dec(lambdas.visitante)}</strong></span></div>`
          : '';
        contenido = `<div class="pdf-equipos">${local}${visitante}</div>${goles}`;
      } else {
        contenido = '<p class="pdf-sin-datos">Sin fichas ni contexto de Fase 2.</p>';
      }
      bloquesPartidos.push(`<div class="pdf-bloque">
        <div class="pdf-partido">
          <span class="pdf-num-partido">15</span>
          <span class="pdf-partido-nombre">${esc(pl.local)} <span class="pdf-vs">vs</span> ${esc(pl.visitante)} <span class="pdf-nota">(pleno al 15)</span></span>
          <span class="pdf-resultado">${esc(pl.texto || A.textoPleno(pl.marcador))}</span>
          <span class="pdf-e8 no">no E8</span>
        </div>
        ${contenido}
      </div>`);
    }

    let bloqueAjuste = '';
    const aj = resultado.ajusteEmpates;
    if (aj) {
      const detalleAj = aj.aplicados
        ? `Se cambiaron a X las casillas ${aj.partidos.join(', ')}.`
        : (aj.xAntes >= aj.objetivoPartidos
          ? `El boleto ya tenía ${aj.xAntes} X; no hacía falta cambiar nada.`
          : 'No quedaban casillas simples para añadir X.');
      bloqueAjuste = `<div class="pdf-panel pdf-panel-aviso">
        <p><strong>Ajuste de empates:</strong> objetivo ${num(aj.porcentaje)}% → ${aj.xDespues} de 14 X (${pct(aj.xDespues / 14, 1)}).
        ${esc(detalleAj)}${aj.faltan ? ` Faltan ${aj.faltan} X para llegar al objetivo: los dobles y triples no se tocan.` : ''}
        La P(15) ya incluye este ajuste; no es la columna óptima sin ajuste.</p>
      </div>`;
    }

    const bloqueE8Pdf = e8 ? `<h2>Elige 8 · ${esc(etiquetaE8)}</h2>
      <div class="pdf-panel">
        <p><strong>Probabilidad de 8: ${probTexto(e8.p8)}</strong> · ${e8.columnas} ${plural(e8.columnas, 'combinación', 'combinaciones')} de Elige 8 · ${euros(e8.coste)} · ${e8.dobles} ${plural(e8.dobles, 'doble', 'dobles')} dentro del 8</p>
        <p class="pdf-nota">Partidos marcados: ${e8.partidos.map(p => `${p.indice} · ${esc(p.signos)}`).join(' · ')}</p>
      </div>` : '';

    const resumen = `<div class="pdf-resumen">
      ${datoPdf('Probabilidad de 15', probTexto(resultado.p15), '14 signos + pleno', 'principal')}
      ${datoPdf('14 o más', probTexto(resultado.p14), vecesTexto(resultado.p14))}
      ${datoPdf('13 o más', probTexto(resultado.p13), vecesTexto(resultado.p13))}
      ${datoPdf('12 o más', probTexto(resultado.p12), vecesTexto(resultado.p12))}
      ${e8 ? datoPdf('Probabilidad de 8', probTexto(e8.p8), `${e8.dobles} ${plural(e8.dobles, 'doble', 'dobles')} dentro del 8`) : ''}
      ${datoPdf('Coste total', euros(costeTotal), `${e8 ? `Quiniela ${euros(resultado.costeTotal.quiniela)} + Elige 8 ${euros(resultado.costeTotal.elige8)}` : `${num(resultado.columnas)} × ${euros(PRECIO)}`}${minimoAplicado ? ' · mínimo 2 apuestas' : ''}`)}
      ${resultado.referencia ? datoPdf('1 columna (favoritos)', probTexto(resultado.referencia.p15), 'para comparar') : ''}
    </div>`;

    return `<header class="pdf-cabecera">
        <div class="pdf-marca">Quiniela Lab</div>
        <h1>${esc(titulo)}${jornada && jornada.numero ? ' · jornada ' + esc(jornada.numero) : ''}</h1>
        <div class="pdf-meta">${jornada && jornada.fecha ? 'Fecha ' + esc(fechaTexto(jornada.fecha)) + ' · ' : ''}generado el ${esc(generado)}</div>
        <div class="pdf-signos">${resultado.signos.map(esc).join(' ')}${resultado.pleno ? ` <span class="pdf-sep">|</span> ${esc(resultado.pleno.texto || A.textoPleno(resultado.pleno.marcador))}` : ''}</div>
        <div class="pdf-meta">${esc(num(resultado.columnas))} ${plural(resultado.columnas, 'columna', 'columnas')} · ${esc(euros(costeTotal))}${e8 ? ` · con Elige 8 (+${esc(euros(resultado.costeTotal.elige8))})` : ''}${restricciones.length ? ' · ' + esc(restricciones.join(' · ')) : ''}</div>
      </header>
      ${resumen}
      ${bloqueAjuste}
      ${bloqueE8Pdf}
      <h2>Partidos · detalle Fase 2 («ver más»)</h2>
      <p class="pdf-intro">Cada partido con su resultado (signos 1X2 o marcador del pleno), si entra o no en el Elige 8 y el detalle de Fase 2. Las probabilidades son del modelo propio (Elo, calculado solo con resultados) más las fichas y el contexto de Fase 2.</p>
      <div class="pdf-partidos">${bloquesPartidos.join('')}</div>`;
  }

  /** Abre la vista previa del PDF del optimizador; desde ella se imprime o se guarda como PDF. */
  function abrirPdfOptimizador() {
    if (!resultadoOptimizador) return;
    cerrarPopupFase2();
    cerrarPdfOptimizador();
    const overlay = document.createElement('div');
    overlay.id = 'pdf-overlay';
    overlay.className = 'pdf-overlay';
    overlay.innerHTML = `<div class="pdf-barra">
        <span class="pdf-barra-titulo">Vista previa del PDF. Pulsa «Imprimir / Guardar en PDF» y elige «Guardar como PDF» en el diálogo.</span>
        <span style="display:flex;gap:8px;flex-wrap:wrap">
          <button class="boton" data-accion="imprimir-pdf">Imprimir / Guardar en PDF</button>
          <button class="boton secundario" data-accion="cerrar-pdf">Cerrar</button>
        </span>
      </div>
      <div class="pdf-documento">${documentoPdfOptimizador(resultadoOptimizador)}</div>`;
    document.body.appendChild(overlay);
    overlay.scrollTop = 0;
  }

  function tarjetaOptimizador(resultado) {
    cerrarPopupFase2();
    const jornada = modelo.jornadas.find(j => j.id === resultado.jornadaId);
    const filas = resultado.detalle.map(d => {
      const probs = d.probs;
      const barra = (p, signo) => `<div style="display:flex;align-items:center;gap:6px">
        <span style="color:var(--tenue);width:10px;font-size:11px">${signo}</span>
        <div style="flex:1;height:6px;border-radius:3px;background:rgba(255,255,255,.06);min-width:44px">
          <div style="width:${Math.round(p * 100)}%;height:6px;border-radius:3px;background:var(--${signo === '1' ? 'azul' : signo === 'X' ? 'ambar' : 'rojo'})"></div>
        </div>
        <span style="width:34px;text-align:right;font-size:11.5px;color:var(--suave)">${pct(p)}</span>
      </div>`;
      const enOcho = resultado.elige8 && resultado.elige8.indices.includes(d.indice);
      return `<tr>
        <td class="num" style="color:var(--tenue);width:44px">${d.indice}${enOcho ? ' <span class="etiqueta-mini" style="background:rgba(79,140,255,.18);color:#bcd2ff">E8</span>' : ''}</td>
        <td><span class="equipo">${esc(d.local)}</span> <span style="color:var(--tenue)">vs</span> ${esc(d.visitante)}</td>
        <td style="min-width:150px">${barra(probs.p1, '1')}${barra(probs.pX, 'X')}${barra(probs.p2, '2')}</td>
        <td>${celdaFase2(d)}</td>
        <td class="num">${d.entropia.toFixed(2)}</td>
        <td><span class="signos-texto">${esc(d.elegidos)}</span>${d.ajustadoX ? ' <span class="etiqueta-mini" style="background:rgba(255,183,77,.18);color:#ffd48a">X ajustada</span>' : ''}</td>
        <td class="num" style="color:var(--tenue)">${d.pronostico ? esc(d.pronostico) : '—'}</td>
        <td class="num">${pct(d.q)}</td>
      </tr>`;
    }).join('');

    const costeTotal = resultado.costeTotal ? resultado.costeTotal.total : resultado.coste;
    const minimoAplicado = Boolean(resultado.costeTotal && resultado.costeTotal.minimoAplicado);
    const titulo = resultado.ajusteEmpates && resultado.ajusteEmpates.aplicados
      ? 'Quiniela ajustada a empates'
      : 'Quiniela óptima';

    return `<div style="margin-top:18px">
      <div class="cabecera-tarjeta">
        <div>
          <div class="titulo">${titulo}${jornada && jornada.numero ? ' · jornada ' + esc(jornada.numero) : ''}</div>
          <div class="sub">${num(resultado.columnas)} ${plural(resultado.columnas, 'columna', 'columnas')} · ${euros(resultado.costeTotal ? resultado.costeTotal.total : resultado.coste)}${resultado.elige8 ? ` · con Elige 8 (+${euros(resultado.costeTotal.elige8)})` : ''}${resultado.columnas !== resultado.presupuesto ? ` · máximo pedido: ${num(resultado.presupuesto)}` : ''}${resultado.maximo ? ` · máximo ${euros(resultado.maximo)}${resultado.sobra > 0 ? ` · sobran ${euros(resultado.sobra)}` : ''}` : ''}${resultado.sin === 'dobles' ? ' · sin dobles' : (resultado.sin === 'triples' ? ' · sin triples' : '')}</div>
        </div>
        <div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap">
          <div class="signos-texto" style="font-size:15px;letter-spacing:1px">${resultado.signos.map(esc).join(' ')}${resultado.pleno ? ` <span style="color:var(--tenue)">|</span> ${resultado.pleno.texto || A.textoPleno(resultado.pleno.marcador)}` : ''}</div>
          <button class="boton secundario" data-accion="pdf-optimizador" title="Prepara el resultado para imprimir o guardar en PDF">Guardar en PDF</button>
        </div>
      </div>
      <div class="resumen">
        ${dato('Probabilidad de 15', probTexto(resultado.p15), '14 signos + pleno', 'bueno')}
        ${dato('14 o más', probTexto(resultado.p14), vecesTexto(resultado.p14))}
        ${dato('13 o más', probTexto(resultado.p13), vecesTexto(resultado.p13))}
        ${dato('12 o más', probTexto(resultado.p12), vecesTexto(resultado.p12))}
        ${resultado.elige8 ? dato('Probabilidad de 8', probTexto(resultado.elige8.p8), `${resultado.elige8.dobles} doble${resultado.elige8.dobles === 1 ? '' : 's'} dentro del 8`, resultado.elige8.p8 > 0.5 ? 'bueno' : 'aviso') : ''}
        ${resultado.costeTotal ? dato('Coste total', euros(resultado.costeTotal.total), `${resultado.elige8 ? `Quiniela ${euros(resultado.costeTotal.quiniela)} + Elige 8 ${euros(resultado.costeTotal.elige8)}` : `${num(resultado.costeTotal.columnasCobradas)} × ${euros(PRECIO)}`}${minimoAplicado ? ' · mínimo 2 apuestas' : ''}`) : ''}
        ${resultado.referencia ? dato('1 columna (favoritos)', probTexto(resultado.referencia.p15), 'para comparar', 'neutro') : ''}
      </div>
      ${bloqueAjusteEmpates(resultado.ajusteEmpates)}
      <div class="tabla-scroll" style="margin-top:16px">
        <table class="tabla">
          <thead><tr><th></th><th>Partido</th><th>Probabilidades 1 · X · 2</th><th>Fase 2</th><th class="num">Entropía</th><th>Signos</th><th class="num">Q15</th><th class="num">Cobertura</th></tr></thead>
          <tbody>${filas}</tbody>
        </table>
      </div>
      ${resultado.pleno ? `<div class="bloque" style="margin-top:16px;padding:14px 16px;border-radius:12px;background:rgba(47,208,122,.07);border:1px solid rgba(47,208,122,.22)">
        <div style="display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;align-items:center">
          <div>
            <div style="font-size:11px;color:var(--tenue);text-transform:uppercase;letter-spacing:.08em">Pleno al 15 · ${esc(resultado.pleno.local)} vs ${esc(resultado.pleno.visitante)}</div>
            <div style="font-size:22px;font-weight:700;margin-top:2px">${resultado.pleno.texto || A.textoPleno(resultado.pleno.marcador)}</div>
          </div>
          <div style="text-align:right">
            <div class="chip">${probTexto(resultado.pleno.probabilidad)}</div>
            <div class="sub" style="margin-top:4px">marcador exacto</div>
          </div>
        </div>
        <p class="nota" style="margin:10px 0 0">El pleno no se juega con 1X2 ni admite dobles: aquí hay que clavar el resultado. Alternativas:
          ${resultado.pleno.alternativas.slice(1, 4).map(a => `<strong>${A.textoPleno(a)}</strong> (${pct(a.prob, 1)})`).join(' · ')}</p>
        ${notaPlenoFase2(resultado.pleno)}
      </div>` : ''}
      ${bloqueElige8(resultado)}
      ${resultado.plan ? bloquePlan(resultado.plan) : ''}
      <p class="nota" style="margin-top:12px">
        Entropía = cuánta incertidumbre tiene el partido (máx. 1,58). El optimizador pone los dobles y triples
        en las casillas con más entropía, que es donde el dinero rinde. <strong>Q15</strong> es el pronóstico
        de quiniela15: se muestra como referencia y no interviene en ningún cálculo.
      </p>
    </div>`;
  }

  /* ------------------------------ consejo del boleto ------------------ */

  function esBoletoEjemplo(quiniela) {
    return Boolean(quiniela && (quiniela.demo === true || /^ejemplo-/i.test(String(quiniela.id))));
  }

  /** ¿La evaluación viene de una quiniela tuya? Los ejemplos no cuentan. */
  function evaluacionPropia(ev) {
    return !esBoletoEjemplo(estado.quinielas.find(q => q.id === ev.quinielaId));
  }

  /** Por equipo favorito: cuántas veces acertaste cuando ese equipo era favorito. */
  function historialPorEquipo() {
    const mapa = {};
    evaluaciones.filter(evaluacionPropia).forEach(ev => {
      (ev.detalle || []).forEach(d => {
        if (d.esPleno || !d.favorito) return;
        const entrada = mapa[d.favorito] || (mapa[d.favorito] = { veces: 0, aciertos: 0 });
        entrada.veces += 1;
        if (d.cubierto) entrada.aciertos += 1;
      });
    });
    return mapa;
  }

  function prepararConsejo(maximoTotal, bloquearE8) {
    const maximo = maximoTotal === undefined
      ? undefined
      : Number(String(maximoTotal).replace(',', '.'));
    const cont = $('#consejo-quiniela');
    const aviso = $('#aviso-consejo');
    if (aviso) aviso.textContent = '';
    const id = $('#selector-pendiente').value;
    const partidos = modelo.pendientes[id] || [];
    if (!partidos.length) {
      cont.innerHTML = '<div class="vacio">No hay jornada futura cargada. Usa «Actualizar calendario» o añádela a mano en «Jornadas».</div>';
      return null;
    }
    const leido = A.leerBoletoTexto($('#texto-quiniela').value);
    if (leido.error) {
      cont.innerHTML = `<div class="vacio">${esc(leido.error)}</div>`;
      return null;
    }
    const jornada = modelo.jornadas.find(j => j.id === id);
    if (leido.jornada !== null && jornada && Number(leido.jornada) !== Number(jornada.numero)) {
      cont.innerHTML = `<div class="vacio">Has pegado la jornada ${esc(leido.jornada)}, pero arriba está seleccionada la ${esc(jornada.numero)}. Quita el «${esc(leido.jornada)} |» para revisar los signos en la jornada ${esc(jornada.numero)}; si querías guardar la jornada ${esc(leido.jornada)}, usa «Cargar varias de mis quinielas» en «Mis quinielas».</div>`;
      return null;
    }
    const conProbs = A.analizarJornadaPendiente(partidos, modelo, fichasFase2(), contextoFase2());
    const elige8 = $('#input-elige8-revision') ? $('#input-elige8-revision').value : '';
    const resultado = A.aconsejarQuiniela(conProbs, leido.signos, leido.pleno, {
      equipos,
      historial: historialPorEquipo(),
      diagnostico,
      elige8,
      presupuesto: 'aumentar',
      bloquearE8: Boolean(bloquearE8),
      maximoTotal: maximo
    });
    if (!resultado) {
      cont.innerHTML = '<div class="vacio">No he podido analizar el boleto.</div>';
      return null;
    }
    if (resultado.elige8 && resultado.elige8.error) {
      cont.innerHTML = `<div class="vacio">${esc(resultado.elige8.error)}</div>`;
      return null;
    }
    return {
      jornadaId: id,
      texto: $('#texto-quiniela').value,
      elige8,
      conProbs,
      signos: leido.signos,
      pleno: leido.pleno,
      resultado
    };
  }

  /** Datos comunes del consejo; el resultado y el modo se añaden después. */
  function datosBaseConsejo(prep, extra) {
    const r = prep.resultado;
    return {
      jornadaId: prep.jornadaId,
      texto: prep.texto,
      elige8: prep.elige8,
      conProbs: prep.conProbs,
      signos: prep.signos,
      pleno: prep.pleno,
      costeBase: r.resumen.coste,
      costeElige8: r.resumen.costeElige8,
      costeTotal: r.resumen.costeTotal,
      conElige8: Boolean(r.elige8 && !r.elige8.error),
      pidiendoMax: false,
      presupuestoMax: null,
      plan: null,
      borradorMax: '',
      errorPresupuesto: '',
      ...(extra || {})
    };
  }

  function calcularConsejo(modo, maximo) {
    const prep = prepararConsejo(
      (modo === 'aumentar' || modo === 'sin-tocar-e8') && maximo !== undefined ? maximo : undefined,
      modo === 'sin-tocar-e8'
    );
    if (!prep) return;

    if (modo === 'sin-tocar-e8'
      && !(prep.resultado.elige8 && !prep.resultado.elige8.error)) {
      $('#consejo-quiniela').innerHTML = '<div class="vacio">Para este modo necesitas un Elige 8 de 8 casillas ya marcado.</div>';
      return;
    }

    // Primero se pregunta. No se muestran dobles ni cambios de presupuesto
    // hasta que el usuario elige qué quiere hacer.
    if (!modo) {
      consejo = datosBaseConsejo(prep, { resultado: null, modo: null });
      renderConsejo();
      const bloque = $('#consejo-quiniela');
      if (bloque) bloque.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }

    // Si elige aumentar, el siguiente paso es preguntar cuánto quiere gastar
    // como máximo. No mostramos los dobles hasta conocer ese límite.
    if (modo === 'aumentar' && maximo === undefined) {
      consejo = datosBaseConsejo(prep, {
        resultado: null,
        modo: 'aumentar',
        pidiendoMax: true,
        borradorMax: consejo && consejo.presupuestoMax ? String(consejo.presupuestoMax).replace('.', ',') : ''
      });
      renderConsejo();
      const bloque = $('#consejo-quiniela');
      if (bloque) bloque.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }

    if (modo === 'sin-aumentar') {
      const resultado = A.aconsejarQuiniela(prep.conProbs, prep.signos, prep.pleno, {
        equipos,
        historial: historialPorEquipo(),
        diagnostico,
        elige8: prep.elige8,
        presupuesto: 'sin-aumentar'
      });
      if (!resultado) {
        $('#consejo-quiniela').innerHTML = '<div class="vacio">No he podido analizar el boleto.</div>';
        return;
      }
      consejo = datosBaseConsejo(prep, {
        resultado,
        modo: 'sin-aumentar'
      });
      renderConsejo();
      const bloque = $('#consejo-quiniela');
      if (bloque) bloque.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }

    if (modo === 'solo-e8' && maximo === undefined) {
      consejo = datosBaseConsejo(prep, {
        resultado: null,
        modo: 'solo-e8',
        pidiendoMax: true,
        borradorMax: consejo && consejo.presupuestoMax ? String(consejo.presupuestoMax).replace('.', ',') : ''
      });
      renderConsejo();
      const bloque = $('#consejo-quiniela');
      if (bloque) bloque.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }

    if (modo === 'solo-e8') {
      const limite = Number(String(maximo).replace(',', '.'));
      if (!Number.isFinite(limite) || limite <= 0) {
        consejo = datosBaseConsejo(prep, {
          resultado: null,
          modo: 'solo-e8',
          pidiendoMax: true,
          borradorMax: String(maximo),
          errorPresupuesto: 'Escribe un máximo en euros, por ejemplo 1,25.'
        });
        renderConsejo();
        return;
      }
      const soloE8 = A.mejorarSoloElige8(prep.conProbs, prep.signos, prep.elige8, {
        maximoTotal: limite
      });
      if (!soloE8 || soloE8.error) {
        consejo = datosBaseConsejo(prep, {
          resultado: null,
          modo: 'solo-e8',
          pidiendoMax: true,
          borradorMax: String(maximo),
          errorPresupuesto: soloE8 && soloE8.error
            ? soloE8.error
            : 'No he podido buscar un Elige 8 con ese máximo.'
        });
        renderConsejo();
        return;
      }
      consejo = datosBaseConsejo(prep, {
        resultado: null,
        modo: 'solo-e8',
        soloE8,
        presupuestoMax: soloE8.maximo,
        borradorMax: String(maximo)
      });
      renderConsejo();
      const bloque = $('#consejo-quiniela');
      if (bloque) bloque.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }

    if (modo === 'sin-tocar-e8' && maximo === undefined) {
      consejo = datosBaseConsejo(prep, {
        resultado: null,
        modo: 'sin-tocar-e8',
        pidiendoMax: true,
        borradorMax: consejo && consejo.presupuestoMax ? String(consejo.presupuestoMax).replace('.', ',') : ''
      });
      renderConsejo();
      const bloque = $('#consejo-quiniela');
      if (bloque) bloque.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }

    if (modo === 'sin-tocar-e8') {
      const limite = Number(String(maximo).replace(',', '.'));
      const base = Number(prep.resultado.resumen.costeTotal);
      if (!Number.isFinite(limite) || limite <= 0 || limite + 0.0001 < base) {
        consejo = datosBaseConsejo(prep, {
          resultado: null,
          modo: 'sin-tocar-e8',
          pidiendoMax: true,
          borradorMax: String(maximo),
          errorPresupuesto: `El máximo no puede ser menor que el coste actual (${euros(base)}).`
        });
        renderConsejo();
        return;
      }
      const plan = A.planDoblesConPresupuesto(prep.resultado, limite);
      if (!plan || plan.imposible) {
        const costeBase = plan && plan.costeBase ? plan.costeBase : base;
        consejo = datosBaseConsejo(prep, {
          resultado: null,
          modo: 'sin-tocar-e8',
          pidiendoMax: true,
          borradorMax: String(maximo),
          errorPresupuesto: `Con ${euros(limite)} no se cubre el coste de la base (${euros(costeBase)}).`
        });
        renderConsejo();
        return;
      }
      consejo = datosBaseConsejo(prep, {
        resultado: prep.resultado,
        modo: 'sin-tocar-e8',
        presupuestoMax: plan.maximo,
        plan,
        borradorMax: String(maximo)
      });
      renderConsejo();
      const bloque = $('#consejo-quiniela');
      if (bloque) bloque.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }

    const limite = Number(String(maximo).replace(',', '.'));
    const base = Number(prep.resultado.resumen.costeTotal);
    if (!Number.isFinite(limite) || limite <= 0 || limite + 0.0001 < base) {
      consejo = datosBaseConsejo(prep, {
        resultado: null,
        modo: 'aumentar',
        pidiendoMax: true,
        borradorMax: String(maximo),
        errorPresupuesto: `El máximo no puede ser menor que el coste actual (${euros(base)}).`
      });
      renderConsejo();
      return;
    }

    const plan = A.planDoblesConPresupuesto(prep.resultado, limite);
    if (!plan || plan.imposible) {
      const costeCorregido = plan && plan.costeBase ? plan.costeBase : base;
      consejo = datosBaseConsejo(prep, {
        resultado: null,
        modo: 'aumentar',
        pidiendoMax: true,
        borradorMax: String(maximo),
        errorPresupuesto: `Con ${euros(limite)} no se cubre el coste corregido del boleto (${euros(costeCorregido)}).`
      });
      renderConsejo();
      return;
    }

    consejo = datosBaseConsejo(prep, {
      resultado: prep.resultado,
      modo: 'aumentar',
      presupuestoMax: plan.maximo,
      plan,
      borradorMax: String(maximo)
    });
    renderConsejo();
    const bloque = $('#consejo-quiniela');
    if (bloque) bloque.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function aplicarPresupuesto() {
    if (!consejo || !consejo.pidiendoMax) return;
    const campo = $('#input-presupuesto-max');
    const texto = campo ? campo.value : '';
    const limite = Number(String(texto).replace(',', '.'));
    if (!String(texto).trim() || !Number.isFinite(limite) || limite <= 0) {
      consejo.borradorMax = texto;
      consejo.errorPresupuesto = 'Escribe un máximo en euros, por ejemplo 2,50.';
      renderConsejo();
      return;
    }
    if (consejo.modo === 'solo-e8') {
      calcularConsejo('solo-e8', limite);
      return;
    }
    if (limite + 0.0001 < Number(consejo.costeTotal)) {
      consejo.borradorMax = texto;
      consejo.errorPresupuesto = `El máximo no puede ser menor que el coste actual (${euros(consejo.costeTotal)}).`;
      renderConsejo();
      return;
    }
    calcularConsejo(consejo.modo === 'sin-tocar-e8' ? 'sin-tocar-e8' : 'aumentar', limite);
  }

  function renderSoloE8(c) {
    const cont = $('#consejo-quiniela');
    const plan = c.soloE8;
    const actual = plan.actual;
    const signos = (c.signos || []).map(s => esc(s || '—')).join(' ');
    const pleno = c.pleno ? A.textoPleno(c.pleno) : '';
    const salen = actual ? actual.indices.filter(i => !plan.indices.includes(i)) : [];
    const entran = actual ? plan.indices.filter(i => !actual.indices.includes(i)) : plan.indices;
    const cambio = plan.cambiaSeleccion
      ? (actual
        ? `Entran ${entran.join(', ') || 'ninguna'}; salen ${salen.join(', ') || 'ninguna'}.`
        : 'No tenías un Elige 8; esta es la mejor selección que cabe.')
      : 'Tu Elige 8 actual ya es el mejor que cabe con este máximo.';
    const costeNota = actual
      ? (plan.costeSube
        ? `El total sube de ${euros(actual.costeTotal)} a ${euros(plan.costeTotal)}.`
        : (plan.ahorro > 0
          ? `El total baja de ${euros(actual.costeTotal)} a ${euros(plan.costeTotal)}.`
          : `El total no cambia: ${euros(plan.costeTotal)}.`))
      : `El total con Elige 8 es ${euros(plan.costeTotal)}.`;
    const filas = plan.partidos.map(p => `<tr>
      <td class="num" style="color:var(--tenue);width:46px">${p.indice}</td>
      <td>${esc(p.local)} <span style="color:var(--tenue)">vs</span> ${esc(p.visitante)}</td>
      <td class="signos-texto">${esc(p.signos)}</td>
      <td class="num">${pct(p.q)}</td>
    </tr>`).join('');

    cont.innerHTML = `
      <div class="barra-acciones" style="margin:0 0 10px">
        <span class="nota">Optimización:</span>
        <button class="boton secundario" data-accion="presupuesto" data-modo="solo-e8">Cambiar máximo</button>
        <button class="boton secundario" data-accion="aconsejar">Volver a analizar</button>
      </div>
      <div class="titular" style="margin-top:16px">
        <div class="pequena">Mejorar solo Elige 8</div>
        <h3>Mejor Elige 8 dentro de ${euros(plan.maximo)}</h3>
        <p>He mantenido tus 14 signos y el pleno; solo cambia la selección de las 8 casillas.</p>
      </div>
      <div class="resumen" style="margin:14px 0 16px">
        ${dato('P(8)', probTexto(plan.p8), actual ? `antes ${probTexto(actual.p8)}` : 'sin Elige 8 anterior', 'bueno')}
        ${dato('Total', euros(plan.costeTotal), `${euros(plan.costeQuiniela)} quiniela + ${euros(plan.costeElige8)} Elige 8`, 'bueno')}
        ${dato('Máximo', euros(plan.maximo), plan.margen > 0 ? `te quedan ${euros(plan.margen)}` : 'ajustado al máximo')}
        ${dato('Casillas', plan.indices.length + ' / 14', plan.indices.join(', '))}
      </div>
      <div class="bloque" style="padding:14px 16px;border-radius:12px;background:rgba(79,140,255,.07);border:1px solid rgba(79,140,255,.22)">
        <p class="nota" style="margin:0 0 8px">Tus 14 signos no cambian: <span class="signos-texto">${signos}</span>${pleno ? ` <span style="color:var(--tenue)">|</span> ${esc(pleno)}` : ''}</p>
        <p class="nota" style="margin:0 0 8px">E8 actual: <strong>${actual ? actual.indices.join(', ') : 'sin E8'}</strong>${actual ? ` · ${euros(actual.costeTotal)} · P(8) ${probTexto(actual.p8)}` : ''}</p>
        <p class="nota" style="margin:0">E8 propuesto: <strong>${plan.indices.join(', ')}</strong> · ${euros(plan.costeTotal)} · P(8) ${probTexto(plan.p8)}<br><span style="color:var(--suave)">${esc(cambio)}</span></p>
      </div>
      <div class="tabla-scroll" style="margin-top:14px">
        <table class="tabla">
          <thead><tr><th></th><th>Partido</th><th>Tu signo</th><th class="num">Cobertura</th></tr></thead>
          <tbody>${filas}</tbody>
        </table>
      </div>
      <p class="nota" style="margin-top:12px">${costeNota} Elige 8: ${num(plan.columnas)} ${plural(plan.columnas, 'combinación', 'combinaciones')} a ${euros(A.CONFIG.PRECIO_ELIGE8)}. No se ha tocado ningún signo de la quiniela; el pleno tampoco.</p>`;
  }

  function renderSinTocarE8(c) {
    const cont = $('#consejo-quiniela');
    const r = c.resultado;
    const plan = c.plan;
    const e8 = r.elige8;
    if (!e8 || e8.error) {
      cont.innerHTML = `<div class="vacio">${esc(e8 && e8.error ? e8.error : 'No hay un Elige 8 válido para bloquear.')}</div>`;
      return;
    }
    const fijos = new Set(e8.indices);
    const actuales = c.signos || [];
    const alternativa = (r.alternativa && r.alternativa.signos) || actuales;
    const correcciones = new Map((r.correcciones || []).map(x => [x.indice, x]));
    const seleccionados = new Map((plan.seleccionados || []).map(x => [x.indice, x]));
    const fuera = Array.from({ length: 14 }, (_, i) => i + 1).filter(i => !fijos.has(i));
    const datos = fuera.map(i => {
      const actual = actuales[i - 1] || '—';
      const corr = correcciones.get(i);
      const doble = seleccionados.get(i);
      const propuesto = doble ? doble.signos : (alternativa[i - 1] || actual);
      let motivo = 'Se queda igual.';
      if (doble) motivo = `Doble incluido en el plan; total con este doble: ${euros(doble.costeTotal)}.`;
      else if (corr && corr.columnasExtra === 0) motivo = `Cambio gratuito: ${corr.motivo}`;
      else if (corr) motivo = 'Su doble no entra en el plan elegido; se queda como está.';
      else if (propuesto !== actual) motivo = 'Incluido en la base corregida.';
      return { indice: i, actual, propuesto, motivo, doble, corr };
    });
    const cambios = datos.filter(d => d.actual !== d.propuesto);
    const filas = datos.map(d => `<tr>
      <td class="num" style="color:var(--tenue);width:46px">${d.indice}</td>
      <td>${esc((r.casillas[d.indice - 1] || {}).local || '')} <span style="color:var(--tenue)">vs</span> ${esc((r.casillas[d.indice - 1] || {}).visitante || '')}</td>
      <td class="signos-texto">${esc(d.actual)}</td>
      <td class="signos-texto">${esc(d.propuesto)}</td>
      <td style="color:var(--suave)">${esc(d.motivo)}</td>
    </tr>`).join('');
    const filasE8 = e8.partidos.map(p => {
      const doble = seleccionados.get(p.indice);
      return `<li style="margin:4px 0"><strong>Casilla ${p.indice}</strong> (${esc(p.local)} vs ${esc(p.visitante)}): signo base <span class="signos-texto">${esc(p.signos)}</span>${doble ? ` · doble añadido <span class="signos-texto">${esc(doble.signos)}</span>` : ''}.</li>`;
    }).join('');
    const gratis = (r.correcciones || []).filter(x => x.columnasExtra === 0);
    const dobles = plan.seleccionados || [];
    const notaDobles = dobles.length
      ? `Dobles del plan: ${dobles.map(d => `casilla ${d.indice}${fijos.has(d.indice) ? ' (dentro del 8)' : ''} (${euros(d.costeTotal)})`).join(', ')}.`
      : 'No cabe ningún doble con este máximo.';
    const notaGratis = gratis.length
      ? `Cambios gratuitos fuera del 8: ${gratis.map(d => `casilla ${d.indice} ${d.de}→${d.a}`).join(', ')}.`
      : 'No hay cambios gratuitos fuera del 8.';
    const noCaben = plan.noCaben && plan.noCaben.length
      ? ` No caben: ${plan.noCaben.map(d => `casilla ${d.indice} (${euros(d.costeTotal)})`).join(', ')}.`
      : '';
    const p8E8Plan = plan.p8Plan !== null && plan.p8Plan !== undefined ? plan.p8Plan : e8.p8;
    const subE8 = `${euros(e8.coste)} base · P(8) ${probTexto(e8.p8)}${Math.abs(p8E8Plan - e8.p8) > 1e-12 ? ` → ${probTexto(p8E8Plan)} con dobles` : ''}`;

    cont.innerHTML = `
      <div class="barra-acciones" style="margin:0 0 10px">
        <span class="nota">Optimización:</span>
        <button class="boton secundario" data-accion="presupuesto" data-modo="sin-tocar-e8">Cambiar máximo</button>
        <button class="boton secundario" data-accion="aconsejar">Volver a analizar</button>
      </div>
      <div class="titular" style="margin-top:16px">
        <div class="pequena">Mejorar sin tocar el Elige 8</div>
        <h3>El Elige 8 queda fijo; mejoro el resto</h3>
        <p>No cambio ni la selección del 8 ni el signo base de sus 8 partidos. Solo puede añadirse un doble dentro del 8 si cabe en el máximo; en las otras 6 casillas busco cambios y dobles.</p>
      </div>
      <div class="resumen" style="margin:14px 0 16px">
        ${dato('Total', euros(plan.costeTotal), `${euros(plan.costeQuiniela)} quiniela + ${euros(plan.costeElige8)} Elige 8`, 'bueno')}
        ${dato('Máximo', euros(plan.maximo), plan.margen > 0 ? `te quedan ${euros(plan.margen)}` : 'ajustado al máximo')}
        ${dato('E8 fijo', `${e8.indices.length} casillas`, subE8)}
        ${dato('Cambios fuera', String(cambios.length), `de ${fuera.length} casillas`)}
      </div>
      <div class="bloque" style="padding:14px 16px;border-radius:12px;background:rgba(79,140,255,.07);border:1px solid rgba(79,140,255,.22)">
        <p class="nota" style="margin:0 0 8px">Elige 8 fijo: <strong>${e8.indices.join(', ')}</strong> · ${euros(e8.coste)} · P(8) ${probTexto(e8.p8)}.</p>
        <ul style="margin:0;padding-left:18px;color:var(--suave);font-size:13px;line-height:1.5">${filasE8}</ul>
        <p class="nota" style="margin:8px 0 0">Ninguna de estas 8 casillas cambia de selección ni de signo base; solo puede añadirse un doble.</p>
      </div>
      <div class="tabla-scroll" style="margin-top:14px">
        <table class="tabla">
          <thead><tr><th></th><th>Partido fuera del 8</th><th>Ahora</th><th>Propuesto</th><th>Qué pasa</th></tr></thead>
          <tbody>${filas}</tbody>
        </table>
      </div>
      <p class="nota" style="margin-top:12px">${notaGratis} ${notaDobles}${noCaben}</p>
      <p class="nota">La base cuesta ${euros(plan.costeBase)}; el plan total queda en ${euros(plan.costeTotal)}. Elige 8: ${euros(e8.coste)} base${Number(plan.costeElige8) !== Number(e8.coste) ? ` → ${euros(plan.costeElige8)} con los dobles` : ` (${euros(plan.costeElige8)})`}; la selección no cambia.</p>`;
  }

  function renderConsejo() {
    const cont = $('#consejo-quiniela');
    if (!cont) return;
    if (!consejo) { cont.innerHTML = ''; return; }

    if (consejo.soloE8) { renderSoloE8(consejo); return; }
    if (consejo.modo === 'sin-tocar-e8' && consejo.resultado) { renderSinTocarE8(consejo); return; }

    if (!consejo.resultado && consejo.pidiendoMax) {
      const soloE8 = consejo.modo === 'solo-e8';
      const sinTocarE8 = consejo.modo === 'sin-tocar-e8';
      const detalle = soloE8
        ? 'Solo cambiaré las 8 casillas del Elige 8; tus 14 signos y el pleno no se tocan.'
        : (sinTocarE8
          ? 'Mantendré la selección y el signo base de tu Elige 8; podrá recibir un doble si cabe, y buscaré mejoras en las 6 casillas de fuera.'
          : (consejo.conElige8
            ? `${euros(consejo.costeBase)} de quiniela + ${euros(consejo.costeElige8)} de Elige 8`
            : `${euros(consejo.costeBase)} de quiniela (mínimo 2 apuestas)`));
      cont.innerHTML = `<div class="bloque" style="margin-top:16px;padding:16px;border-radius:12px;background:rgba(79,140,255,.07);border:1px solid rgba(79,140,255,.22)">
        <div class="pequena">${sinTocarE8 ? 'Mejorar sin tocar el Elige 8' : (soloE8 ? 'Mejorar solo Elige 8' : 'Aumentar presupuesto')}</div>
        <h3 style="margin:4px 0 8px">${soloE8 || sinTocarE8 ? '¿Cuál es tu presupuesto máximo?' : '¿Cuál es tu presupuesto máximo total?'}</h3>
        <p class="nota" style="margin:0 0 12px">Tu boleto ahora cuesta <strong>${euros(consejo.costeTotal)}</strong>${soloE8 || sinTocarE8 ? '.' : `: ${detalle}.`}
          ${soloE8 ? 'Escribe el máximo total; buscaré las 8 casillas con más P(8) que quepan.' : (sinTocarE8 ? 'Escribe el máximo total; mantendré la selección y el signo base de esas 8 casillas.' : 'Escribe el máximo que quieres gastar; no incluiré dobles que superen ese total.')}</p>
        <div class="barra-acciones" style="margin-bottom:0;align-items:flex-end">
          <label class="campo">Máximo total (€)
            <input type="text" inputmode="decimal" id="input-presupuesto-max" value="${esc(consejo.borradorMax || '')}" placeholder="Ej.: 2,50" autocomplete="off" />
          </label>
          <button class="boton" data-accion="aplicar-presupuesto">${soloE8 ? 'Ver el mejor 8' : (sinTocarE8 ? 'Ver mejoras del resto' : 'Ver plan y precio total')}</button>
          ${soloE8 || sinTocarE8 ? '' : '<button class="boton secundario" data-accion="presupuesto" data-modo="sin-aumentar">Mejorar sin aumentar</button>'}
        </div>
        ${consejo.errorPresupuesto ? `<p class="nota" style="margin:10px 0 0;color:var(--rojo)">${esc(consejo.errorPresupuesto)}</p>` : ''}
        <p class="nota" style="margin:10px 0 0">${soloE8 ? 'No tocaré ningún signo ni el pleno: solo se mueve la selección del Elige 8.' : (sinTocarE8 ? 'La selección y el signo base del Elige 8 quedan bloqueados; solo puede añadirse un doble dentro del 8, y mejorar las 6 casillas de fuera, si cabe en el máximo.' : 'El mínimo es el coste actual. Si con ese máximo no cabe ningún doble, te lo diré y el total no cambiará.')}</p>
      </div>`;
      const campoMax = $('#input-presupuesto-max');
      if (campoMax) campoMax.focus({ preventScroll: true });
      return;
    }

    if (!consejo.resultado) {
      const detalle = consejo.conElige8
        ? `${euros(consejo.costeBase)} de quiniela + ${euros(consejo.costeElige8)} de Elige 8`
        : `${euros(consejo.costeBase)} de quiniela (mínimo 2 apuestas)`;
      cont.innerHTML = `<div class="bloque" style="margin-top:16px;padding:16px;border-radius:12px;background:rgba(79,140,255,.07);border:1px solid rgba(79,140,255,.22)">
        <div class="pequena">Antes de recomendarte</div>
        <h3 style="margin:4px 0 8px">¿Quieres mejorar sin gastar más o aumentar el presupuesto?</h3>
        <p class="nota" style="margin:0 0 12px">Tu boleto ahora cuesta <strong>${euros(consejo.costeTotal)}</strong>: ${detalle}.</p>
        <div class="barra-acciones" style="margin-bottom:0">
          <button class="boton" data-accion="presupuesto" data-modo="sin-aumentar">Mejorar sin aumentar</button>
          <button class="boton secundario" data-accion="presupuesto" data-modo="aumentar">Aumentar presupuesto</button>
          <button class="boton secundario" data-accion="presupuesto" data-modo="solo-e8">Mejorar solo Elige 8</button>
          <button class="boton secundario" data-accion="presupuesto" data-modo="sin-tocar-e8">Mejorar sin tocar el Elige 8</button>
        </div>
        <p class="nota" style="margin:10px 0 0">Si eliges no aumentar, no te propondré dobles: solo cambios que mantienen el coste. Si eliges aumentar, te pediré un máximo y verás el precio total. «Mejorar solo Elige 8» cambia únicamente la selección del 8. «Mejorar sin tocar el Elige 8» conserva la selección y el signo base de esas 8 casillas, permite añadirles un doble si cabe y mejora las 6 restantes.</p>
      </div>`;
      return;
    }

    const r = consejo.resultado;
    const e8 = r.elige8;
    const modo = consejo.modo || 'aumentar';
    const esSinAumentar = modo === 'sin-aumentar';
    const plan = consejo.plan || null;
    const marca = c => c.nivel === 'mal'
      ? '<span class="etiqueta-mini etiqueta-fallo">cambia</span>'
      : (c.nivel === 'arriesgado'
        ? '<span class="etiqueta-mini etiqueta-sorpresa">riesgo</span>'
        : (c.nivel === 'aviso'
          ? '<span class="etiqueta-mini etiqueta-sorpresa">ojo</span>'
          : '<span class="etiqueta-mini etiqueta-acierto">bien</span>'));

    const filas = r.casillas.map(c => `<tr>
      <td class="num" style="color:var(--tenue);width:46px;white-space:nowrap">${c.indice}${e8 && e8.indices && e8.indices.includes(c.indice) ? ' <span class="etiqueta-mini" style="background:rgba(79,140,255,.18);color:#bcd2ff">E8 actual</span>' : ''}</td>
      <td>${esc(c.local)} <span style="color:var(--tenue)">vs</span> ${esc(c.visitante)}</td>
      <td class="signos-texto">${c.elegidos ? esc(c.elegidos) : '—'}</td>
      <td class="num">${c.q ? pct(c.q, c.esPleno ? 1 : 0) : '—'}</td>
      <td>${marca(c)}</td>
      <td style="color:var(--suave)">${esc(c.motivos.join(' '))} <strong style="color:var(--texto)">${esc(c.sugerencia)}</strong></td>
    </tr>`).join('');

    // Con un máximo de gasto, los cambios gratuitos van aparte y los dobles
    // que cuestan una columna se eligen en el bloque del presupuesto.
    const correccionesVisibles = plan
      ? r.correcciones.filter(c => c.columnasExtra === 0)
      : r.correcciones;
    const correcciones = correccionesVisibles.length ? `
      <div style="margin-top:16px">
        <h3 style="font-size:14px;margin:0 0 8px">Qué cambiaría, por orden de impacto</h3>
        <ol style="margin:0;padding-left:0;list-style:none;line-height:1.7;color:var(--suave);font-size:13.5px">
          ${correccionesVisibles.map(c => `<li><strong style="color:var(--texto)">Casilla ${c.indice}</strong> —
            ${esc(c.local)} vs ${esc(c.visitante)}: <span class="signos-texto">${esc(c.de)} → ${esc(c.a)}</span>.
            ${esc(c.motivo)}</li>`).join('')}
        </ol>
      </div>` : '';

    const e8Plan = e8 && !e8.error ? (e8.corregido || e8) : null;
    const e8ActualSufijo = e8 && !e8.error
      ? ` <span style="color:var(--tenue)">|</span> <span style="font-size:12px;letter-spacing:0">E8 actual: ${e8.indices.join(', ')}</span>`
      : '';
    const e8CorregidoSufijo = e8Plan
      ? ` <span style="color:var(--tenue)">|</span> <span style="font-size:12px;letter-spacing:0">${plan ? 'E8 del plan' : 'E8 corregido'}: ${e8Plan.indices.join(', ')}${plan ? ` · ${euros(plan.costeElige8)}` : ''}</span>`
      : '';
    const notaE8 = e8Plan && e8 && !e8.error ? (() => {
      const cambioIndices = Boolean(e8.cambiaSeleccion);
      const cambiaP8 = Math.abs(Number(e8Plan.p8) - Number(e8.p8)) > 1e-12;
      if (!cambioIndices && !cambiaP8) {
        return `<p class="nota" style="margin:8px 0 0">El Elige 8 corregido ya usa las 8 casillas de mayor probabilidad${esSinAumentar ? ' sin subir el coste' : ''}.</p>`;
      }
      const coste = Math.abs(Number(e8Plan.coste) - Number(e8.coste)) > 1e-9
        ? ` Coste del Elige 8: ${euros(e8.coste)} → ${euros(e8Plan.coste)}.`
        : ` El coste del Elige 8 no cambia (${euros(e8Plan.coste)}).`;
      return `<p class="nota" style="margin:8px 0 0">Elige 8 corregido: ${cambioIndices ? `${e8.indices.join(', ')} → ${e8Plan.indices.join(', ')}` : 'mismas casillas'}. P(8): ${probTexto(e8.p8)} → ${probTexto(e8Plan.p8)}.${coste}${esSinAumentar ? ' No se sube el coste.' : ''}</p>`;
    })() : '';

    const dobles = (!esSinAumentar && !plan && r.dobles.length) ? `
      <p class="nota" style="margin-top:10px">Dobles que añadiría si eliges aumentar presupuesto:
        ${r.dobles.map(d => {
          const dentro = Boolean(e8Plan && e8Plan.indices.includes(d.indice));
          const columnasBaseDoble = r.alternativa.columnas * 2;
          const columnasE8Doble = e8Plan ? (dentro ? e8Plan.columnas * 2 : e8Plan.columnas) : 0;
          const totalDoble = A.costeBoleto(columnasBaseDoble, columnasE8Doble).total;
          const ubicacion = e8Plan ? (dentro ? 'dentro del 8' : 'fuera del 8') : '';
          return `<strong>${d.indice}</strong> · <span class="signos-texto">${esc(d.signos)}</span> (+${pct(d.ganancia)} de cobertura; ${ubicacion ? ubicacion + ', ' : ''}total ${euros(totalDoble)})`;
        }).join(' · ')}.</p>` : '';

    const recomendacionE8 = (ficha, actual, limiteCoste) => {
      const mejores = ficha.mejores;
      if (!mejores) return '';
      const avisoSinSigno = ficha.sinSigno
        ? `<p class="nota" style="margin:10px 0 0">Tienes ${ficha.sinSigno} ${plural(ficha.sinSigno, 'casilla', 'casillas')} del Elige 8 sin signo: esa casilla no se puede acertar. Rellénala y vuelve a analizar.</p>`
        : '';
      if (limiteCoste !== null && limiteCoste !== undefined
        && Number(mejores.coste) > Number(limiteCoste) + 1e-9) {
        return `${avisoSinSigno}<p class="nota" style="margin:10px 0 0">No hay un Elige 8 con más probabilidad que quepa sin subir el coste actual (${euros(limiteCoste)}).</p>`;
      }
      if (mejores.faltanSignos) {
        return `${avisoSinSigno}<p class="nota" style="margin:10px 0 0">Solo hay ${8 - mejores.faltanSignos} de tus 14 casillas con signo. Necesito al menos 8 para decirte cuáles son las mejores.</p>`;
      }
      const lista = mejores.indices.join(', ');
      const comparativaBase = actual && Math.abs(Number(actual.p8) - Number(ficha.p8)) > 1e-12
        ? `Tu Elige 8 actual (${actual.indices.join(', ')}) daba ${probTexto(actual.p8)}; el corregido (${ficha.indices.join(', ')}) da ${probTexto(ficha.p8)}.`
        : `El Elige 8 corregido mantiene la probabilidad de tus 8 actuales (${probTexto(ficha.p8)}).`;
      if (!mejores.cambios.length) {
        return `${avisoSinSigno}
          <div style="margin-top:12px;padding-top:10px;border-top:1px solid rgba(79,140,255,.18)">
            <div class="sub"><strong>Los 8 con más probabilidad:</strong> ${lista} · ${probTexto(mejores.p8)} · ${euros(mejores.coste)}</div>
            <p class="nota" style="margin:6px 0 0">${comparativaBase} El Elige 8 corregido ya usa las 8 casillas de mayor probabilidad; no hay cambios adicionales.</p>
          </div>`;
      }
      const cambios = mejores.cambios.map(c => `<li style="margin:4px 0"><strong>Sale la ${c.sale.indice}</strong> (${esc(c.sale.local)} vs ${esc(c.sale.visitante)}, ${pct(c.sale.q)}) y <strong>entra la ${c.entra.indice}</strong> (${esc(c.entra.local)} vs ${esc(c.entra.visitante)}, ${pct(c.entra.q)}).</li>`).join('');
      const comparativa = mejores.mejora > 0
        ? `${comparativaBase} Con estos cambios de casilla subiría a ${probTexto(mejores.p8)}.`
        : `${comparativaBase} La probabilidad se mantiene, pero cambia la cobertura.`;
      return `${avisoSinSigno}
        <div style="margin-top:12px;padding-top:10px;border-top:1px solid rgba(79,140,255,.18)">
          <div class="sub"><strong>Los 8 con más probabilidad:</strong> ${lista} · ${probTexto(mejores.p8)} · ${euros(mejores.coste)} (${num(mejores.columnas)} ${plural(mejores.columnas, 'combinación', 'combinaciones')}).</div>
          <p class="nota" style="margin:6px 0 0">${comparativa}</p>
          <ul style="margin:8px 0 0;padding-left:18px;color:var(--suave);font-size:13px;line-height:1.5">${cambios}</ul>
        </div>`;
    };

    const bloqueE8 = e8
      ? (e8.error
        ? `<div class="vacio" style="margin-top:14px">${esc(e8.error)}</div>`
        : (() => {
          const ficha = e8Plan;
          const totalPlan = Math.round((Number(r.alternativa.coste) + Number(ficha.coste)) * 100) / 100;
          const doblesDentro = (r.doblesRecomendados || [])
            .filter(d => ficha.indices.includes(d.indice))
            .map(d => {
              const parte = (ficha.partidos || []).find(p => p.indice === d.indice);
              if (!parte || parte.signos.length !== 1 || parte.signos !== d.actual) return null;
              const costeNuevo = A.costeBoleto(r.alternativa.columnas * 2, ficha.columnas * 2);
              return {
                ...d,
                p8Nuevo: parte.q > 0 ? ficha.p8 * (d.qDoble / parte.q) : 0,
                costeE8Nuevo: costeNuevo.elige8,
                costeE8Extra: Math.round((costeNuevo.elige8 - ficha.coste) * 100) / 100,
                costeNuevo: costeNuevo.total,
                costeExtra: Math.round((costeNuevo.total - totalPlan) * 100) / 100
              };
            })
            .filter(Boolean);
          const avisoDobles = (esSinAumentar || plan) ? '' : (doblesDentro.length
            ? `<div style="margin-top:10px">
                 <div class="sub"><strong>Dobles dentro de tus 8:</strong> si doblas una, el Elige 8 sube.</div>
                 <ul style="margin:6px 0 0;padding-left:18px;color:var(--suave);font-size:13px;line-height:1.5">${doblesDentro.map(d => `<li style="margin:4px 0"><strong>Casilla ${d.indice}${d.opcional ? ' (opcional)' : ''}</strong> (${esc(d.local)} vs ${esc(d.visitante)}): ${pct(d.q)} → ${pct(d.qDoble)}; el Elige 8 pasaría de ${euros(ficha.coste)} a ${euros(d.costeE8Nuevo)} (+${euros(d.costeE8Extra)}) y el total de ${euros(totalPlan)} a ${euros(d.costeNuevo)} (+${euros(d.costeExtra)}). Su P(8) pasaría de ${probTexto(ficha.p8)} a ${probTexto(d.p8Nuevo)}.</li>`).join('')}</ul>
                 <p class="nota" style="margin:6px 0 0">La quiniela se cobra aparte: un doble fuera del 8 suma una columna de quiniela (${euros(A.CONFIG.PRECIO_COLUMNA)}), pero no cambia el Elige 8; uno dentro del 8 sube además el 8 (cada fila indica el total).</p>
               </div>`
            : `<p class="nota" style="margin:10px 0 0">Ninguno de los dobles recomendados cae dentro de tus 8: no cambian el coste del Elige 8.</p>`);
          return `<div class="bloque" style="margin-top:16px;padding:14px 16px;border-radius:12px;background:rgba(79,140,255,.07);border:1px solid rgba(79,140,255,.22)">
            <div style="display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;align-items:center">
              <div>
                <div style="font-size:11px;color:var(--tenue);text-transform:uppercase;letter-spacing:.08em">Elige 8 corregido · casillas ${ficha.indices.join(', ')} · mayor probabilidad</div>
                <div style="font-size:22px;font-weight:700;margin-top:2px">${probTexto(ficha.p8)} <span style="font-size:12px;color:var(--suave);font-weight:500">de acertar las 8</span></div>
              </div>
              <div style="text-align:right">
                <div class="chip">+${euros(ficha.coste)}</div>
                <div class="sub" style="margin-top:4px">${num(ficha.columnas)} ${plural(ficha.columnas, 'combinación', 'combinaciones')} de Elige 8</div>
              </div>
            </div>
            <p class="nota" style="margin:10px 0 0">${plan ? 'Base corregida' : 'Total del plan'}: ${euros(totalPlan)} (boleto corregido ${euros(r.alternativa.coste)} + Elige 8 ${euros(ficha.coste)}).</p>
            <p class="nota" style="margin:6px 0 0">La quiniela se cobra a ${euros(A.CONFIG.PRECIO_COLUMNA)} por columna. Sin Elige 8 hay un mínimo de 2 apuestas (${euros(A.CONFIG.MINIMO_BOLETO)}); con Elige 8 no se aplica: una simple + 8 cuesta ${euros(A.CONFIG.PRECIO_COLUMNA + A.CONFIG.PRECIO_ELIGE8)}.</p>
            ${plan ? '' : recomendacionE8(ficha, e8, esSinAumentar ? e8.coste : null)}
            ${avisoDobles}
            <p class="nota" style="margin:8px 0 0">El Elige 8 se ordena solo por la probabilidad del modelo; no usa tu historial personal ni las etiquetas de riesgo.</p>
          </div>`;
        })())
      : '';

    const bloquePresupuesto = plan ? (() => {
      const seleccionados = plan.seleccionados || [];
      const cambiosGratis = (r.correcciones || [])
        .filter(c => Number(c.columnasExtra) === 0)
        .map(c => `casilla ${c.indice} ${esc(c.de)}→${esc(c.a)}`);
      const referenciaE8 = e8Plan
        ? ` El plan se calcula con el Elige 8 corregido (${e8Plan.indices.join(', ')}), no con tu 8 actual;`
        : '';
      const notaGratis = cambiosGratis.length
        ? `<p class="nota" style="margin:8px 0 0">La base corregida ya incluye los cambios gratuitos: ${cambiosGratis.join(', ')}.${referenciaE8} solo añade dobles y no repite esas casillas.</p>`
        : '';
      const introPlan = cambiosGratis.length
        ? 'Además de los cambios gratuitos, el plan añade'
        : 'El plan añade';
      const lista = seleccionados.length
        ? `<ul style="margin:8px 0 0;padding-left:18px;color:var(--suave);font-size:13px;line-height:1.6">
            ${seleccionados.map(d => `<li style="margin:4px 0"><strong>Casilla ${d.indice}</strong> (${esc(d.local)} vs ${esc(d.visitante)}):
              <span class="signos-texto">${esc(d.signos)}</span> · ${e8Plan ? (d.dentroE8 ? 'dentro del 8 corregido' : 'fuera del 8 corregido') : (d.dentroE8 ? 'dentro del 8' : 'fuera del 8')} ·
              ${pct(d.ganancia)} de cobertura extra.</li>`).join('')}
          </ul>`
        : `<p class="nota" style="margin:13px 0 0">No cabe ningún doble con un máximo de ${euros(plan.maximo)}: el total se queda en ${euros(plan.costeTotal)}.</p>`;
      const p8 = (plan.p8Base !== null && plan.p8Plan !== null && Math.abs(plan.p8Plan - plan.p8Base) > 1e-12)
        ? `<p class="nota" style="margin:8px 0 0">P(8) del plan: ${probTexto(plan.p8Plan)} (base corregida ${probTexto(plan.p8Base)}).</p>`
        : '';
      const noCaben = plan.noCaben && plan.noCaben.length
        ? `<p class="nota" style="margin:8px 0 0">No caben en el máximo: ${plan.noCaben.map(d => `casilla ${d.indice} (${euros(d.costeTotal)})`).join(', ')}.</p>`
        : '';
      return `<div class="bloque" style="margin-top:16px;padding:16px;border-radius:12px;background:rgba(47,208,122,.07);border:1px solid rgba(47,208,122,.22)">
        <div style="display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;align-items:center">
          <div>
            <div style="font-size:11px;color:var(--tenue);text-transform:uppercase;letter-spacing:.08em">Presupuesto máximo</div>
            <h3 style="margin:4px 0 0;font-size:22px">Total del plan: ${euros(plan.costeTotal)}</h3>
          </div>
          <div style="text-align:right">
            <div class="chip">Máximo ${euros(plan.maximo)}</div>
            <div class="sub" style="margin-top:4px">${plan.margen > 0 ? `Te quedan ${euros(plan.margen)}` : 'Ajustado al máximo'}</div>
          </div>
        </div>
        ${notaGratis}
        <p class="nota" style="margin:10px 0 0">${introPlan} ${num(seleccionados.length)} ${plural(seleccionados.length, 'doble', 'dobles')}:
          quiniela ${euros(plan.costeQuiniela)} + Elige 8 ${euros(plan.costeElige8)} = <strong>${euros(plan.costeTotal)}</strong>, sin superar tu máximo.</p>
        ${lista}
        ${p8}
        ${noCaben}
        <p class="nota" style="margin:8px 0 0">Sin Elige 8, la quiniela tiene un mínimo de dos apuestas (${euros(A.CONFIG.MINIMO_BOLETO)}). Con Elige 8 se cobra a ${euros(A.CONFIG.PRECIO_COLUMNA)} por columna y el 8 aparte.</p>
      </div>`;
    })() : '';

    const alt = r.alternativa;
    const plenoActual = r.casillas[14] ? r.casillas[14].elegidos : '';
    const signosPlan = alt.signos.slice();
    (plan ? (plan.seleccionados || []) : []).forEach(d => {
      const indice = Number(d && d.indice);
      if (indice >= 1 && indice <= 14) signosPlan[indice - 1] = d.signos;
    });
    const plenoPlan = alt.pleno;
    const columnasPlan = signosPlan.reduce((acc, s) => acc * Math.max(1, String(s || '').length), 1);
    const probPlenoPlan = Number(alt.probPleno) || 0;
    const aciertosPlan = signosPlan.reduce((acc, s, i) =>
      acc + (s ? A.sumaProbabilidad(r.casillas[i].probs, s) : 0), 0);
    const prob15Plan = signosPlan.reduce((acc, s, i) =>
      acc * (s ? A.sumaProbabilidad(r.casillas[i].probs, s) : 0), 1) * probPlenoPlan;
    const cambiosBoleto = signosPlan
      .map((signo, i) => ({
        indice: i + 1,
        de: r.casillas[i] ? r.casillas[i].elegidos : '',
        a: signo
      }))
      .filter(c => String(c.de || '') !== String(c.a || ''));
    if (String(plenoActual || '') !== String(plenoPlan || '')) {
      cambiosBoleto.push({ indice: 15, de: plenoActual, a: plenoPlan || '' });
    }
    const textoCambios = cambiosBoleto
      .map(c => `casilla ${c.indice} ${c.de || 'vacía'} → ${c.a || 'vacía'}`)
      .join('; ');
    const diagnosticoEmpates = diagnostico && diagnostico.titular && diagnostico.titular.id === 'empates';
    const xActuales = r.casillas.slice(0, 14).filter(c => String(c.elegidos || '').includes('X')).length;
    const xCorregidas = signosPlan.filter(s => String(s || '').includes('X')).length;
    const xCambiadas = cambiosBoleto
      .filter(c => String(c.de || '').includes('X') && !String(c.a || '').includes('X'))
      .map(c => c.indice);
    const notaX = diagnosticoEmpates ? `
      <p class="nota" style="margin:8px 0 0">X en tu boleto: <strong>${xActuales}</strong> · X en el corregido: <strong>${xCorregidas}</strong>${xCambiadas.length ? ` · se cambian las casillas ${xCambiadas.join(', ')}` : ''}.
        El diagnóstico de empates es global: mide tu tendencia en todas tus quinielas, no obliga a mantener una X en un partido con favorito claro.
        El corregido mantiene las X competitivas y cambia las que van claramente contra el modelo; si quieres cubrir un empate, la opción es doblar 1X, no dejar una X sola.</p>` : '';
    const marcaCambio = cambio => cambio
      ? 'background:rgba(255,193,7,.22);color:#ffd166;font-weight:700;'
      : '';
    const signosComparados = (signos, esActual) => signos.map((signo, i) => {
      const actual = r.casillas[i] ? r.casillas[i].elegidos : '';
      const referencia = esActual ? (alt.signos[i] || '') : actual;
      const cambio = String(signo || '') !== String(referencia || '');
      return `<span title="${cambio ? (esActual ? 'Este signo cambia' : 'Signo corregido') : 'Sin cambios'}" style="display:inline-block;min-width:17px;text-align:center;padding:1px 3px;border-radius:4px;${marcaCambio(cambio)}">${signo ? esc(signo) : '–'}</span>`;
    }).join(' ');
    const plenoComparado = (valor, esActual) => {
      const referencia = esActual ? (alt.pleno || '') : plenoActual;
      const cambio = String(valor || '') !== String(referencia || '');
      return `<span title="${cambio ? (esActual ? 'Este pleno cambia' : 'Pleno corregido') : 'Sin cambios'}" style="display:inline-block;padding:1px 3px;border-radius:4px;${marcaCambio(cambio)}">${valor ? esc(valor) : '–'}</span>`;
    };
    const equiposVistos = Object.keys(historialPorEquipo()).length;
    const jugadas = modelo.jornadas.filter(j => j.jugada).length;
    const boletosPropios = new Set(evaluaciones.filter(evaluacionPropia).map(ev => ev.quinielaId)).size;
    const columnasMostrar = plan ? columnasPlan : alt.columnas;
    const costeQuinielaMostrar = plan ? plan.costeQuiniela : alt.coste;
    const aciertosMostrar = plan ? aciertosPlan : alt.aciertosEsperados;
    const prob15Mostrar = plan ? prob15Plan : alt.prob15;
    const e8CosteMostrar = plan ? plan.costeElige8 : (e8Plan ? e8Plan.coste : 0);
    const totalMostrar = plan
      ? plan.costeTotal
      : Math.round((Number(alt.coste) + Number(e8CosteMostrar)) * 100) / 100;
    const etiquetaBoleto = plan
      ? 'Boleto final del plan (con los dobles elegidos)'
      : 'Boleto corregido (respeta tus segundos signos)';
    const selectorModo = `<div class="barra-acciones" style="margin:0 0 10px">
      <span class="nota">Presupuesto:</span>
      <button class="boton${esSinAumentar ? '' : ' secundario'}" data-accion="presupuesto" data-modo="sin-aumentar">Sin aumentar</button>
      <button class="boton${esSinAumentar ? ' secundario' : ''}" data-accion="presupuesto" data-modo="aumentar">${plan ? 'Cambiar máximo' : 'Aumentar'}</button>
      ${plan ? `<span class="chip">Máximo ${euros(plan.maximo)}</span><span class="chip">Total ${euros(plan.costeTotal)}</span>` : ''}
    </div>`;

    cont.innerHTML = `
      ${selectorModo}
      <div class="titular" style="margin-top:16px">
        <div class="pequena">Mi consejo</div>
        <h3>${esc(r.titular.titulo)}</h3>
        <p>${esc(r.titular.detalle)}</p>
      </div>
      <div class="resumen" style="margin:14px 0 16px">
        ${dato('Aciertos esperados', r.resumen.aciertosEsperados.toFixed(1) + ' / 14', 'suma de tus coberturas', r.resumen.aciertosEsperados >= 8 ? 'bueno' : 'aviso')}
        ${dato('Probabilidad de 15', probTexto(r.resumen.prob15), '14 signos + pleno')}
        ${dato(plan ? 'Boleto actual' : 'Boleto', `${num(r.resumen.columnas)} ${plural(r.resumen.columnas, 'columna', 'columnas')}`, `${euros(r.resumen.costeTotal)} · ${euros(r.resumen.coste)} quiniela${r.resumen.costeElige8 ? ` + ${euros(r.resumen.costeElige8)} Elige 8` : ''}${r.resumen.columnas < 2 && (!e8 || e8.error) ? ' · no sellable: mínimo 2 apuestas' : ''}`)}
        ${dato('Casillas a revisar', String(r.resumen.mal + r.resumen.arriesgado), `${r.resumen.mal} para cambiar · ${r.resumen.arriesgado} de riesgo`, r.resumen.mal ? 'aviso' : 'bueno')}
        ${dato('Partidos abiertos', `${r.resumen.abiertos} / 14`, 'sin favorito claro: aquí rinde el doble')}
      </div>
      <div class="tabla-scroll">
        <table class="tabla">
          <thead><tr><th></th><th>Partido</th><th>Tu boleto</th><th class="num">Cobertura</th><th></th><th>Consejo</th></tr></thead>
          <tbody>${filas}</tbody>
        </table>
      </div>
      ${bloqueE8}
      ${bloquePresupuesto}
      ${correcciones}
      ${dobles}
      <div class="bloque" style="margin-top:16px;padding:14px 16px;border-radius:12px;background:rgba(47,208,122,.07);border:1px solid rgba(47,208,122,.22)">
        <div style="font-size:11px;color:var(--tenue);text-transform:uppercase;letter-spacing:.08em">${etiquetaBoleto}</div>
        <div class="signos-texto" style="font-size:15px;letter-spacing:1px;margin-top:6px">${signosComparados(signosPlan, false)}${plenoPlan ? ` <span style="color:var(--tenue)">|</span> ${plenoComparado(plenoPlan, false)}` : ''}${e8CorregidoSufijo}</div>
        <div class="sub" style="margin-top:10px">Tu boleto actual <span class="nota">(en ámbar, lo que cambia)</span></div>
        <div class="signos-texto" style="font-size:15px;letter-spacing:1px;margin-top:4px">${signosComparados(r.casillas.slice(0, 14).map(c => c.elegidos), true)}${plenoActual ? ` <span style="color:var(--tenue)">|</span> ${plenoComparado(plenoActual, true)}` : ''}${e8ActualSufijo}</div>
        <p class="nota" style="margin:8px 0 0">${textoCambios ? `Cambios: ${esc(textoCambios)}.` : 'El boleto actual y el corregido coinciden en los 14 signos y el pleno.'}</p>
        ${notaX}
        ${notaE8}
        <p class="nota" style="margin:8px 0 0">${num(columnasMostrar)} ${plural(columnasMostrar, 'columna', 'columnas')} · ${euros(costeQuinielaMostrar)} ·
          ${aciertosMostrar.toFixed(1)} aciertos esperados · ${probTexto(prob15Mostrar)} de acertar 15.
          ${columnasMostrar < 2 && !e8Plan ? ` La quiniela se cobra con el mínimo de 2 apuestas (${euros(A.CONFIG.MINIMO_BOLETO)}), aunque la combinación tenga 1 columna.` : ''}
          ${e8Plan ? ` Elige 8 ${plan ? 'del plan' : 'sobre esas mismas casillas'}: ${euros(e8CosteMostrar)} aparte; total ${euros(totalMostrar)}${plan ? ' (incluye los dobles elegidos)' : ' (sin dobles)'}.` : ''}
          ${plan ? 'El boleto mostrado ya incluye los dobles seleccionados en el plan.' : `Solo cambia las casillas que van claramente contra el modelo: tus segundos signos y las X de partidos abiertos se quedan.${esSinAumentar ? ' No incluye dobles: mantiene el coste.' : ` Los dobles de la lista de arriba van aparte${e8 ? '; el bloque del Elige 8 se calcula sobre este boleto corregido y se suma aparte' : ''}; cada uno suma una columna.`}`}</p>
        ${plan ? `<p class="nota" style="margin:8px 0 0">Base corregida sin los dobles: ${num(alt.columnas)} ${plural(alt.columnas, 'columna', 'columnas')} · ${euros(alt.coste)}${e8Plan ? ` + Elige 8 ${euros(e8Plan.coste)}` : ''}.</p>` : ''}
      </div>
      <p class="nota">Datos de la liga: ${jugadas} jornadas con resultados (de ahí salen el historial de cada equipo y el ranking).
        Tu historial: ${boletosPropios} ${plural(boletosPropios, 'quiniela tuya', 'quinielas tuyas')} ya jugada${boletosPropios === 1 ? '' : 's'} (${equiposVistos} equipos vistos).
        Los avisos que empiezan por «Datos de la liga» no dicen que tú falles; los que empiezan por «En tus quinielas» salen solo de tus boletos.
        El pronóstico Q15 de quiniela15 no interviene.</p>`;
  }

  /* ------------------------------ acciones --------------------------- */
  function abrirEditor(jornadaId) {
    const partidos = modelo.porJornada[jornadaId] || [];
    if (!partidos.length) return;
    editor = { jornadaId, signos: new Array(partidos.length).fill(''), pleno: { local: '', visitante: '' }, elige8: [] };
    render();
    const bloque = $('.bloque-editor');
    if (bloque) bloque.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function alternarSigno(indice, signo) {
    if (!editor) return;
    const actual = editor.signos[indice] || '';
    const siguiente = actual.includes(signo)
      ? actual.replace(signo, '')
      : A.normalizarSignos([actual + signo])[0];
    editor.signos[indice] = siguiente;
    render();
  }

  function guardarQuiniela() {
    if (!editor) return;
    if (!editor.signos.some(s => s)) {
      alert('Marca al menos un signo antes de guardar.');
      return;
    }
    const elige8 = (editor.elige8 || []).slice().sort((a, b) => a - b);
    if (elige8.length && elige8.length !== 8) {
      alert('El Elige 8 necesita exactamente 8 casillas distintas, de la 1 a la 14. Marca las que faltan o desmarca las que sobran.');
      return;
    }
    const jornada = modelo.jornadas.find(j => j.id === editor.jornadaId);
    estado.quinielas.push({
      id: 'q-' + Date.now(),
      jornadaId: editor.jornadaId,
      nombre: jornada ? etiquetaJornada(jornada) : 'Quiniela',
      signos: editor.signos.slice(),
      pleno: { ...editor.pleno },
      elige8,
      creada: new Date().toISOString()
    });
    editor = null;
    guardarEstado();
    refrescar();
  }

  /** Carga varias quinielas propias de una vez, una por línea. */
  function importarQuinielas() {
    const cont = $('#resultado-importacion');
    const texto = $('#texto-quinielas').value;
    if (!texto.trim()) {
      cont.innerHTML = '<div class="vacio">Pega al menos una línea con tu quiniela.</div>';
      return;
    }

    const existentes = estado.quinielas.filter(q => !esBoletoEjemplo(q)).map(q => q.jornadaId);
    const leido = A.interpretarQuinielas(texto, modelo.jornadas, existentes);
    const nuevas = leido.filas.map((f, i) => {
      const jornada = modelo.jornadas.find(j => j.id === f.jornadaId);
      return {
        id: 'q-' + Date.now() + '-' + i,
        jornadaId: f.jornadaId,
        nombre: etiquetaJornada(jornada),
        signos: f.signos,
        pleno: f.pleno || { local: '', visitante: '' },
        elige8: f.elige8 || [],
        creada: new Date().toISOString()
      };
    });

    if (nuevas.length) {
      estado.quinielas.push(...nuevas);
      guardarEstado();
      refrescar();
      if (!leido.errores.length) $('#texto-quinielas').value = '';
    }

    const resumen = [];
    if (nuevas.length) {
      resumen.push(`<strong>${nuevas.length}</strong> ${plural(nuevas.length, 'quiniela guardada', 'quinielas guardadas')}.`);
    }
    if (leido.saltadas.length) {
      resumen.push(`Ya tenías: ${leido.saltadas.map(j => 'J' + (j.numero || j.id)).join(', ')} (no las he duplicado).`);
    }
    if (leido.errores.length) {
      resumen.push(`<span style="color:var(--rojo)">${leido.errores.map(esc).join('<br>')}</span>`);
    }
    if (!resumen.length) {
      cont.innerHTML = '<div class="vacio">No he encontrado ninguna línea que cargar.</div>';
      return;
    }
    cont.innerHTML = `<div class="bloque" style="margin-top:12px;padding:12px 14px;border-radius:10px;background:rgba(255,255,255,.03);border:1px solid rgba(255,255,255,.06);font-size:13px;line-height:1.7">${resumen.join('<br>')}</div>`;
  }

  function normalizarJornada(bruta, indice) {
    return {
      id: String(bruta.id || 'imp-' + Date.now() + '-' + indice),
      numero: bruta.numero !== undefined ? bruta.numero : (indice + 1),
      fecha: bruta.fecha || '',
      partidos: (bruta.partidos || []).map(m => ({
        local: m.local || '',
        visitante: m.visitante || '',
        signo: String(m.signo || '').toUpperCase(),
        pronostico: String(m.pronostico || '').toUpperCase(),
        golesLocal: m.golesLocal === undefined ? '' : m.golesLocal,
        golesVisitante: m.golesVisitante === undefined ? '' : m.golesVisitante
      }))
    };
  }

  function claveJornada(jornada) {
    const numero = jornada.numero === undefined || jornada.numero === null ? '' : String(jornada.numero).trim();
    return numero ? 'n:' + numero : 'f:' + String(jornada.fecha || '');
  }

  function fusionarJornadas(nuevas) {
    nuevas.forEach(nueva => {
      const clave = claveJornada(nueva);
      const existente = estado.jornadas.findIndex(j => claveJornada(j) === clave);
      if (existente >= 0) {
        estado.jornadas[existente] = {
          ...nueva,
          id: estado.jornadas[existente].id,
          fecha: nueva.fecha || estado.jornadas[existente].fecha || ''
        };
      } else {
        estado.jornadas.push(nueva);
      }
    });
    const guardado = guardarEstado();
    refrescar();
    return guardado;
  }

  function importarCSV(texto) {
    const lineas = texto.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    if (!lineas.length) throw new Error('El CSV está vacío.');

    const puntoYComa = (lineas[0].match(/;/g) || []).length;
    const comas = (lineas[0].match(/,/g) || []).length;
    const separador = puntoYComa >= comas ? ';' : ',';

    const conCabecera = /jornada|local|visitante|signo/i.test(lineas[0]);
    const filas = (conCabecera ? lineas.slice(1) : lineas).map(linea =>
      linea.split(separador).map(c => c.trim().replace(/^"|"$/g, '')));

    const mapa = new Map();
    filas.forEach(columnas => {
      const [numero, fecha, local, visitante, signo, gl, gv] = columnas;
      if (!local || !visitante) return;
      const clave = `${numero || ''}|${fecha || ''}`;
      if (!mapa.has(clave)) {
        mapa.set(clave, {
          id: 'csv-' + clave,
          numero: Number(numero) || (mapa.size + 1),
          fecha: fecha || '',
          partidos: []
        });
      }
      mapa.get(clave).partidos.push({
        local,
        visitante,
        signo: String(signo || '').toUpperCase(),
        golesLocal: gl === undefined ? '' : gl,
        golesVisitante: gv === undefined ? '' : gv
      });
    });

    const jornadas = Array.from(mapa.values());
    if (!jornadas.length) throw new Error('No he encontrado filas con local y visitante.');
    const invalida = jornadas
      .map(jornada => ({ jornada, revision: A.validarJornadaResultados(jornada) }))
      .find(x => x.revision.error);
    if (invalida) {
      throw new Error(`Jornada ${invalida.jornada.numero || invalida.jornada.id}: ${invalida.revision.error}`);
    }
    fusionarJornadas(jornadas);
    return jornadas.length;
  }

  function leerArchivo(archivo) {
    return new Promise((resolver, rechazar) => {
      const lector = new FileReader();
      lector.onload = () => resolver(String(lector.result || ''));
      lector.onerror = () => rechazar(lector.error);
      lector.readAsText(archivo, 'utf-8');
    });
  }

  function exportar() {
    const blob = new Blob([JSON.stringify({ jornadas: estado.jornadas, quinielas: estado.quinielas }, null, 2)],
      { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const enlace = document.createElement('a');
    enlace.href = url;
    enlace.download = 'quiniela-lab.json';
    enlace.click();
    URL.revokeObjectURL(url);
  }

  /** Descarga el calendario de la próxima jornada y lo deja lista para calcular. */
  async function cargarCalendario() {
    const cont = $('#resultado-optimizador');
    const numeros = estado.jornadas.map(j => Number(j.numero) || 0);
    const pendientes = modelo.jornadas.filter(j => !j.jugada).map(j => Number(j.numero) || 0).filter(Boolean);
    const desde = pendientes.length
      ? Math.min(...pendientes)
      : Math.max(1, (numeros.length ? Math.max(...numeros) : 0) + 1);
    const hasta = desde + 7;

    cont.innerHTML = '<div class="vacio">Buscando la próxima jornada publicada…</div>';

    try {
      const respuesta = await fetch(`/api/calendario?desde=${desde}&hasta=${hasta}`);
      const datos = await respuesta.json();
      if (!respuesta.ok || !datos.ok) throw new Error(datos.error || ('HTTP ' + respuesta.status));

      const normalizada = normalizarJornada(datos.jornada, 0);
      fusionarJornadas([normalizada]);
      const fusionada = estado.jornadas.find(j => claveJornada(j) === claveJornada(normalizada));
      seleccion.pendiente = String(fusionada ? fusionada.id : datos.jornada.id);
      renderMetodos();
      calcularOptimizador();
    } catch (error) {
      cont.innerHTML = `<div class="vacio">No he podido cargar el calendario: ${esc(error.message)}. Puedes añadir la jornada a mano en la pestaña «Jornadas».</div>`;
    }
  }

  function calcularOptimizador() {
    const id = $('#selector-pendiente').value;
    const partidos = modelo.pendientes[id] || [];
    if (!partidos.length) {
      alert('Esa jornada no tiene partidos pendientes.');
      return;
    }
    const casillaElige8 = $('#check-elige8');
    const elige8 = casillaElige8 && casillaElige8.checked
      ? { modo: ($('#modo-elige8') && $('#modo-elige8').value) || 'probabilidad' }
      : false;
    const casillaAjusteX = $('#check-ajustar-x');
    const campoObjetivoX = $('#input-objetivo-x');
    let ajustarEmpates = false;
    if (casillaAjusteX && casillaAjusteX.checked) {
      const textoObjetivo = campoObjetivoX ? String(campoObjetivoX.value).trim() : '';
      const valorObjetivo = textoObjetivo === '' ? 25 : Number(textoObjetivo.replace(',', '.'));
      const objetivo = Number.isFinite(valorObjetivo) ? Math.max(0, Math.min(100, valorObjetivo)) : 25;
      if (campoObjetivoX) campoObjetivoX.value = objetivo;
      ajustarEmpates = { activo: true, objetivo };
    }

    // Presupuesto máximo en euros (opcional). Si está, decide las columnas y el
    // Elige 8 y el ajuste de empates entran dentro de ese máximo.
    const campoMaximo = $('#input-presupuesto-optimizador');
    const textoMaximo = campoMaximo ? String(campoMaximo.value).trim() : '';
    const maximo = textoMaximo === '' ? null : Number(textoMaximo.replace(',', '.'));
    if (maximo !== null && (!Number.isFinite(maximo) || maximo <= 0)) {
      alert('Escribe el presupuesto máximo en euros (por ejemplo 3 o 12,50).');
      return;
    }

    // Casillas prohibidas: «sin-dobles» o «sin-triples» (si no, se permiten las dos).
    const campoSignos = $('#modo-signos');
    const valorSignos = campoSignos ? campoSignos.value : 'todo';
    const sin = valorSignos === 'sin-dobles' ? 'dobles' : (valorSignos === 'sin-triples' ? 'triples' : null);

    const conProbs = A.analizarJornadaPendiente(partidos, modelo, fichasFase2(), contextoFase2());
    let optima;
    if (maximo !== null) {
      optima = A.optimizarConPresupuesto(conProbs, { maximo, elige8, ajustarEmpates, sin });
      if (optima.error) {
        resultadoOptimizador = null;
        renderMetodos();
        const bloque = $('#resultado-optimizador');
        if (bloque) {
          bloque.innerHTML = `<div class="vacio">${esc(optima.error)}</div>`;
          bloque.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
        return;
      }
      if ($('#input-columnas')) $('#input-columnas').value = optima.columnas;
    } else {
      const columnas = Math.max(1, Math.min(A.CONFIG.MAX_COLUMNAS, Math.round(Number($('#input-columnas').value) || 1)));
      $('#input-columnas').value = columnas;
      optima = A.optimizarQuiniela(conProbs, { columnas, elige8, ajustarEmpates, sin });
    }
    const base = A.optimizarQuiniela(conProbs, { columnas: 1 });
    if (!optima) {
      alert('No se pudo calcular la quiniela.');
      return;
    }
    resultadoOptimizador = { ...optima, jornadaId: id, referencia: base, plan: A.planMitigacion(optima, equipos) };
    renderMetodos();
    const bloque = $('#resultado-optimizador');
    if (bloque) bloque.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  /* ------------------------------ sincronización --------------------- */
  let estadoSync = null;
  let sincronizando = false;

  async function cargarEstadoSync() {
    const chip = $('#chip-sync');
    const informe = $('#informe-sync');
    const boton = $('[data-accion="sincronizar"]');
    if (!chip || !informe) return;

    if (location.protocol === 'file:') {
      chip.textContent = 'sin servidor';
      chip.className = 'chip ambar';
      if (boton) boton.disabled = true;
      informe.innerHTML = '<div class="vacio">Para sincronizar hace falta el servidor local: ejecuta <code>npm start</code> y abre http://localhost:5173. Abriendo el archivo directamente siguen funcionando la importación y los datos de ejemplo.</div>';
      return;
    }

    try {
      const respuesta = await fetch('/api/estado');
      estadoSync = await respuesta.json();
    } catch (error) {
      estadoSync = null;
      chip.textContent = 'sin servidor';
      chip.className = 'chip rojo';
      if (boton) boton.disabled = true;
      informe.innerHTML = '<div class="vacio">El servidor local no responde. Ejecuta <code>npm start</code> para activar la sincronización.</div>';
      return;
    }

    if (boton) boton.disabled = false;
    chip.textContent = estadoSync.api && estadoSync.api.configurado ? 'API + web' : 'solo web pública';
    chip.className = 'chip';
    informe.innerHTML = estadoSync.cache
      ? `<div class="resumen">${dato('Copia guardada', num(estadoSync.cache.jornadas) + ' jornadas', 'el ' + fechaTexto(String(estadoSync.cache.guardado || '').slice(0, 10)) + ' · ' + (estadoSync.cache.origen || ''), 'neutro')}</div>`
      : '<div class="vacio">Todavía no hay copia guardada: la primera sincronización la creará.</div>';
    renderRangoSync();
  }

  /** Rango automático: de la jornada 1 a la próxima que se juega o se está jugando. */
  function rangoSync() {
    const rango = A.rangoSincronizacion(estado.jornadas);
    if (rango.motivo !== 'sinDatos') return rango;

    // Sin jornadas propias: se usa la última copia sincronizada.
    const numeros = (estadoSync && estadoSync.cache && Array.isArray(estadoSync.cache.numeros)
      ? estadoSync.cache.numeros
      : [])
      .map(n => Math.round(Number(n)))
      .filter(n => Number.isFinite(n) && n > 0);
    if (!numeros.length) return rango;
    const hasta = Math.max(...numeros) + 1;
    return { desde: 1, hasta, proxima: hasta, motivo: 'cache' };
  }

  function renderRangoSync() {
    const el = $('#sync-rango');
    if (!el) return;
    const rango = rangoSync();

    if (rango.motivo === 'sinDatos') {
      el.textContent = 'No hay jornadas cargadas todavía: la sincronización pedirá solo la jornada 1. Añade la próxima jornada y el rango se calcula solo.';
      return;
    }

    const detalle = rango.motivo === 'pendiente'
      ? `la ${rango.proxima} es la próxima por jugar (o la que se está jugando)`
      : rango.motivo === 'cache'
        ? `la ${rango.proxima} es la siguiente a la última copia guardada`
        : `la ${rango.proxima} todavía no se ha jugado`;
    el.textContent = `Rango automático: de la jornada ${rango.desde} a la ${rango.hasta} · ${detalle}.`;
  }

  async function sincronizarResultados() {
    if (sincronizando) return;
    const { desde, hasta } = rangoSync();

    const informe = $('#informe-sync');
    const boton = $('[data-accion="sincronizar"]');
    sincronizando = true;
    if (boton) { boton.disabled = true; boton.textContent = 'Sincronizando…'; }
    informe.innerHTML = `<div class="vacio">Consultando ${hasta - desde + 1} jornadas. Puede tardar unos segundos…</div>`;

    try {
      const respuesta = await fetch(`/api/sincronizar?desde=${desde}&hasta=${hasta}`);
      const datos = await respuesta.json();
      if (!respuesta.ok) throw new Error(datos.error || ('HTTP ' + respuesta.status));

      const filas = (datos.informe || []).map(item => `<tr>
        <td class="equipo">${esc(item.proveedor)}</td>
        <td>${item.ok ? '<span class="etiqueta-mini etiqueta-acierto">ok</span>' : '<span class="etiqueta-mini etiqueta-fallo">fallo</span>'}</td>
        <td class="num">${num(item.jornadas || 0)}</td>
        <td style="color:var(--suave)">${esc(item.motivo || (item.parcial ? 'algunas jornadas no se pudieron leer' : ''))}</td>
      </tr>`).join('');

      if (datos.ok && Array.isArray(datos.jornadas) && datos.jornadas.length) {
        fusionarJornadas(datos.jornadas);
        actualizarDatalist();
      }

      const resumen = datos.ok
        ? `<div class="resumen" style="margin-bottom:12px">
             ${dato('Jornadas importadas', num(datos.jornadas.length), datos.origen || '', 'bueno')}
             ${dato('Fuente', datos.desdeCache ? 'caché local' : 'en vivo', datos.desdeCache ? 'las fuentes fallaron' : 'respuesta correcta', datos.desdeCache ? 'aviso' : 'bueno')}
           </div>`
        : '<div class="vacio">Ninguna fuente respondió y no hay copia guardada. Comprueba la conexión o importa un CSV.</div>';

      informe.innerHTML = resumen + `<div class="tabla-scroll"><table class="tabla">
        <thead><tr><th>Fuente</th><th></th><th class="num">Jornadas</th><th>Detalle</th></tr></thead>
        <tbody>${filas}</tbody>
      </table></div>`;
    } catch (error) {
      informe.innerHTML = `<div class="vacio">No se pudo sincronizar: ${esc(error.message)}</div>`;
    } finally {
      sincronizando = false;
      if (boton) { boton.disabled = false; boton.textContent = 'Sincronizar'; }
    }
  }

  /* ------------------------------ eventos ---------------------------- */
  function crearFormulario() {
    const cuerpo = $('#cuerpo-form-jornada');
    const tabla = cuerpo.closest('table');
    if (!tabla.querySelector('thead')) {
      const thead = document.createElement('thead');
      thead.innerHTML = '<tr><th></th><th>Local</th><th>Visitante</th><th>Signo</th><th class="num">GL</th><th class="num">GV</th></tr>';
      tabla.prepend(thead);
    }
    cuerpo.innerHTML = Array.from({ length: 15 }, (_, i) => `<tr>
      <td class="indice">${i + 1}</td>
      <td><input type="text" data-campo="local" list="equipos-conocidos" placeholder="Equipo local" /></td>
      <td><input type="text" data-campo="visitante" list="equipos-conocidos" placeholder="Equipo visitante" /></td>
      <td><select data-campo="signo">
        <option value="">—</option><option value="1">1</option><option value="X">X</option><option value="2">2</option>
      </select></td>
      <td><input class="goles" type="number" min="0" max="15" data-campo="golesLocal" placeholder="0" /></td>
      <td><input class="goles" type="number" min="0" max="15" data-campo="golesVisitante" placeholder="0" /></td>
    </tr>`).join('');
  }

  function actualizarDatalist() {
    const nombres = new Set(Object.keys(modelo.equipos));
    (modelo.jornadas || []).forEach(j => {
      (modelo.pendientes[j.id] || []).forEach(p => { nombres.add(p.local); nombres.add(p.visitante); });
    });
    Object.values(modelo.pendientes).forEach(partidos => partidos.forEach(p => {
      if (p.local) nombres.add(p.local);
      if (p.visitante) nombres.add(p.visitante);
    }));
    $('#equipos-conocidos').innerHTML = Array.from(nombres).sort((a, b) => a.localeCompare(b, 'es'))
      .map(n => `<option value="${esc(n)}"></option>`).join('');
  }

  function enviarFormulario(evento) {
    evento.preventDefault();
    const form = evento.target;
    const mensaje = $('#mensaje-form');
    const numero = Number(form.numero.value);
    const fecha = form.fecha.value;

    if (!numero || !fecha) {
      mensaje.textContent = 'Indica número de jornada y fecha.';
      mensaje.className = 'mensaje';
      return;
    }

    const filas = Array.from($('#cuerpo-form-jornada').children);
    const partidos = filas.map(fila => ({
      local: fila.querySelector('[data-campo="local"]').value.trim(),
      visitante: fila.querySelector('[data-campo="visitante"]').value.trim(),
      signo: fila.querySelector('[data-campo="signo"]').value,
      golesLocal: fila.querySelector('[data-campo="golesLocal"]').value,
      golesVisitante: fila.querySelector('[data-campo="golesVisitante"]').value
    }));

    const revision = A.validarJornadaResultados({ numero, fecha, partidos });
    if (revision.error) {
      mensaje.textContent = revision.error;
      mensaje.className = 'mensaje';
      return;
    }

    const nueva = { id: 'j-' + Date.now(), numero, fecha, partidos };
    const existente = estado.jornadas.find(j => claveJornada(j) === claveJornada(nueva));
    if (existente && !confirm(`Ya existe la jornada ${numero}. ¿Sustituir sus resultados?`)) return;

    const guardado = fusionarJornadas([nueva]);
    actualizarDatalist();
    form.reset();
    mensaje.textContent = guardado ? 'Jornada guardada.' : 'Jornada aplicada, pero no se pudo guardar en el navegador.';
    mensaje.className = guardado ? 'mensaje ok' : 'mensaje';
  }

  function conectarEventos() {
    document.addEventListener('click', async evento => {
      const boton = evento.target.closest('[data-accion]');
      if (!boton) return;
      const accion = boton.dataset.accion;

      if (accion === 'tab') activarTab(boton.dataset.tab);

      if (accion === 'cargar-ejemplo') {
        const datos = window.QUNIELA_EJEMPLO;
        if (!datos || !Array.isArray(datos.jornadas)) {
          alert('No he encontrado los datos de ejemplo (js/ejemplo.js).');
          return;
        }
        if (estado.jornadas.length && !confirm('Esto sustituirá los datos actuales por los de ejemplo. ¿Continuar?')) return;
        estado = {
          jornadas: datos.jornadas.map((j, i) => normalizarJornada(j, i)),
          quinielas: [],
          actualizado: ''
        };
        editor = null;
        resultadoOptimizador = null;
        guardarEstado();
        refrescar();
        actualizarDatalist();
      }

      if (accion === 'exportar') exportar();

      if (accion === 'vaciar') {
        if (!confirm('Se borrarán todas las jornadas y quinielas guardadas. ¿Seguro?')) return;
        estado = { jornadas: [], quinielas: [], actualizado: '' };
        editor = null;
        resultadoOptimizador = null;
        guardarEstado();
        refrescar();
      }

      if (accion === 'borrar-jornada') {
        const id = boton.dataset.id;
        if (!confirm('¿Eliminar esta jornada y las quinielas asociadas?')) return;
        estado.jornadas = estado.jornadas.filter(j => j.id !== id);
        estado.quinielas = estado.quinielas.filter(q => q.jornadaId !== id);
        if (editor && editor.jornadaId === id) editor = null;
        if (resultadoOptimizador && resultadoOptimizador.jornadaId === id) resultadoOptimizador = null;
        guardarEstado();
        refrescar();
      }

      if (accion === 'nueva-quiniela') abrirEditor($('#selector-jornada-quiniela').value);
      if (accion === 'toggle-signo') alternarSigno(Number(boton.dataset.indice), boton.dataset.signo);
      if (accion === 'guardar-quiniela') guardarQuiniela();
      if (accion === 'importar-quinielas') importarQuinielas();
      if (accion === 'ir-a-revisar') {
        activarTab('metodos');
        const tarjeta = $('#tarjeta-revisar');
        if (tarjeta) tarjeta.scrollIntoView({ behavior: 'smooth', block: 'start' });
        const campo = $('#texto-quiniela');
        if (campo) campo.focus({ preventScroll: true });
      }
      if (accion === 'cancelar-quiniela') { editor = null; render(); }

      if (accion === 'borrar-quiniela') {
        estado.quinielas = estado.quinielas.filter(q => q.id !== boton.dataset.id);
        guardarEstado();
        refrescar();
      }

      if (accion === 'preset') {
        $('#input-columnas').value = boton.dataset.columnas;
        const campoMax = $('#input-presupuesto-optimizador');
        if (campoMax) campoMax.value = '';
      }
      if (accion === 'optimizar') calcularOptimizador();
      if (accion === 'pdf-optimizador') abrirPdfOptimizador();
      if (accion === 'imprimir-pdf') window.print();
      if (accion === 'cerrar-pdf') cerrarPdfOptimizador();
      if (accion === 'preparar-fase2') prepararFase2();
      if (accion === 'guardar-pronostico') guardarPronostico();
      if (accion === 'borrar-pronostico') borrarPronostico(boton.dataset.clave);
      if (accion === 'copiar-prompt-fase2') copiarPromptFase2(boton.dataset.bloque);
      if (accion === 'limpiar-fase2') limpiarFase2();
      if (accion === 'exportar-fase2') exportarFase2();
      if (accion === 'importar-fase2') {
        const campo = $('#input-fase2');
        if (campo) campo.click();
      }
      if (accion === 'filtrar-fase2') {
        filtroFase2 = boton.dataset.filtro || 'todas';
        renderTablaFase2();
      }
      if (accion === 'ver-fase2') alternarPopupFase2(boton);
      if (accion === 'aconsejar') calcularConsejo();
      if (accion === 'presupuesto') calcularConsejo(boton.dataset.modo);
      if (accion === 'aplicar-presupuesto') aplicarPresupuesto();
      if (accion === 'limpiar-consejo') {
        consejo = null;
        $('#texto-quiniela').value = '';
        const campoE8 = $('#input-elige8-revision');
        if (campoE8) campoE8.value = '';
        $('#aviso-consejo').textContent = '';
        renderConsejo();
      }
      if (accion === 'clave-usuario') {
        const id = boton.dataset.id;
        const nueva = prompt(`Nueva contraseña para «${id}» (mínimo 8 caracteres):`);
        if (nueva === null) return;
        try {
          await enviarJson('/api/admin/usuarios/' + encodeURIComponent(id), { contrasena: nueva });
          mensajeUsuarios('Contraseña actualizada.', true);
        } catch (error) {
          mensajeUsuarios(error.message);
        }
      }
      if (accion === 'borrar-usuario') {
        const id = boton.dataset.id;
        if (!confirm(`¿Borrar la cuenta «${id}» y todas sus quinielas?`)) return;
        try {
          await enviarJson('/api/admin/usuarios/' + encodeURIComponent(id), {}, 'DELETE');
          mensajeUsuarios('Cuenta borrada.', true);
          await cargarUsuarios();
        } catch (error) {
          mensajeUsuarios(error.message);
        }
      }
      if (accion === 'abrir-usuarios') abrirVentanaUsuarios();
      if (accion === 'cerrar-usuarios') cerrarVentanaUsuarios();
      if (accion === 'sincronizar') sincronizarResultados();
      if (accion === 'cargar-calendario') cargarCalendario();
      if (accion === 'estado-sync') cargarEstadoSync();
    });

    // Vista previa del PDF: se cierra al pulsar el fondo.
    document.addEventListener('click', evento => {
      if (evento.target && evento.target.id === 'pdf-overlay') cerrarPdfOptimizador();
    });

    // Popup del cálculo de Fase 2: se cierra al pulsar fuera o con Escape.
    document.addEventListener('click', evento => {
      if (!popupFase2) return;
      const dentro = evento.target.closest && (evento.target.closest('.fase2-popup')
        || evento.target.closest('[data-accion="ver-fase2"]'));
      if (!dentro) cerrarPopupFase2();
    });
    document.addEventListener('keydown', evento => {
      if (evento.key === 'Escape') {
        cerrarPopupFase2();
        cerrarPdfOptimizador();
      }
    });
    document.addEventListener('scroll', () => { if (popupFase2) posicionarPopupFase2(); }, true);
    window.addEventListener('resize', () => { if (popupFase2) posicionarPopupFase2(); });

    $('#form-jornada').addEventListener('submit', enviarFormulario);

    // Enter en el máximo equivale a pulsar «Ver plan y precio total».
    document.addEventListener('keydown', evento => {
      if (evento.key !== 'Enter' || !evento.target || evento.target.id !== 'input-presupuesto-max') return;
      evento.preventDefault();
      aplicarPresupuesto();
    });

    // El pleno se escribe, no se marca. En el boleto solo caben 0, 1, 2 y M:
    // si tecleas 3 o más, se guarda y se muestra como M.
    document.addEventListener('input', evento => {
      const respuestaFase2 = evento.target.closest && evento.target.closest('[data-fase2-respuesta]');
      if (respuestaFase2) {
        fase2.respuestas[String(respuestaFase2.dataset.bloque)] = respuestaFase2.value;
        guardarFase2();
        mensajeEstadoFase2(respuestaFase2.dataset.bloque);
        renderTablaFase2();
        return;
      }
      const campo = evento.target.closest && evento.target.closest('[data-pleno]');
      if (!campo || !editor) return;
      let limpio = String(campo.value || '').toUpperCase().replace(/[^0-2M3-9]/g, '').slice(0, 1);
      if (/[3-9]/.test(limpio)) limpio = 'M';
      if (limpio !== campo.value) campo.value = limpio;
      editor.pleno = editor.pleno || { local: '', visitante: '' };
      editor.pleno[campo.dataset.pleno] = limpio;
      refrescarResumenEditor();
    });

    // El Elige 8 se marca con casillas: como máximo 8 de las 14.
    document.addEventListener('change', evento => {
      const campo = evento.target.closest && evento.target.closest('[data-e8]');
      if (!campo || !editor) return;
      const indice = Number(campo.dataset.e8);
      const marcadas = new Set(editor.elige8 || []);
      if (campo.checked) {
        if (marcadas.size >= 8) {
          campo.checked = false;
          alert('El Elige 8 son exactamente 8 casillas: desmarca una antes de añadir otra.');
          return;
        }
        marcadas.add(indice);
      } else {
        marcadas.delete(indice);
      }
      editor.elige8 = Array.from(marcadas).sort((a, b) => a - b);
      refrescarResumenEditor();
    });

    $('#orden-equipos').addEventListener('change', evento => {
      seleccion.orden = evento.target.value;
      renderEquipos();
    });

    $('#selector-jornada-quiniela').addEventListener('change', evento => {
      seleccion.jornadaQ = evento.target.value;
      editor = null;
      renderQuinielas();
    });

    $('#selector-pendiente').addEventListener('change', evento => {
      if (fase2.jornadaId && fase2.jornadaId !== evento.target.value) {
        fase2 = fase2Vacia();
      }
      seleccion.pendiente = evento.target.value;
      resultadoOptimizador = null;
      renderMetodos();
    });

    const casillaAjusteX = $('#check-ajustar-x');
    const campoObjetivoX = $('#input-objetivo-x');
    if (casillaAjusteX && campoObjetivoX) {
      const actualizarObjetivoX = () => {
        campoObjetivoX.disabled = !casillaAjusteX.checked;
      };
      casillaAjusteX.addEventListener('change', actualizarObjetivoX);
      actualizarObjetivoX();
    }

    // Si cambias el boleto, el consejo anterior ya no vale.
    $('#texto-quiniela').addEventListener('input', () => {
      if (consejo && $('#texto-quiniela').value !== consejo.texto) {
        consejo = null;
        renderConsejo();
      }
    });

    // Lo mismo si cambias las casillas del Elige 8.
    const campoElige8 = $('#input-elige8-revision');
    if (campoElige8) {
      campoElige8.addEventListener('input', () => {
        if (consejo) {
          consejo = null;
          renderConsejo();
        }
      });
    }

    $('#input-csv').addEventListener('change', async evento => {
      const archivo = evento.target.files && evento.target.files[0];
      if (!archivo) return;
      try {
        const texto = await leerArchivo(archivo);
        const total = importarCSV(texto);
        alert(`Importadas ${total} jornadas desde CSV.`);
        actualizarDatalist();
      } catch (error) {
        alert('No he podido leer el CSV: ' + error.message);
      }
      evento.target.value = '';
    });

    $('#input-fase2').addEventListener('change', async evento => {
      const archivo = evento.target.files && evento.target.files[0];
      if (archivo) await importarFase2(archivo);
      evento.target.value = '';
    });

    $('#input-json').addEventListener('change', async evento => {
      const archivo = evento.target.files && evento.target.files[0];
      if (!archivo) return;
      try {
        const texto = await leerArchivo(archivo);
        const datos = JSON.parse(texto);
        const jornadas = Array.isArray(datos) ? datos : (datos.jornadas || []);
        if (!jornadas.length) throw new Error('El archivo no contiene jornadas.');
        fusionarJornadas(jornadas.map((j, i) => normalizarJornada(j, i)));
        alert(`Importadas ${jornadas.length} jornadas desde JSON.`);
        actualizarDatalist();
      } catch (error) {
        alert('No he podido leer el JSON: ' + error.message);
      }
      evento.target.value = '';
    });
  }

  /* ------------------------------ sesión y acceso -------------------- */
  function mensajeAuth(texto, ok) {
    const el = $('#auth-mensaje');
    if (!el) return;
    el.textContent = texto || '';
    el.hidden = !texto;
    el.className = ok ? 'nota ok' : 'nota';
  }

  /** Ventana de acceso: crear administrador (primer arranque), entrar o registrarse. */
  function mostrarAuth(hayAdmin, registroAbierto, mensaje) {
    const pantalla = $('#pantalla-auth');
    if (!pantalla) return;
    pantalla.hidden = false;
    const abierto = registroAbierto !== false;
    $('#form-admin-inicial').hidden = Boolean(hayAdmin);
    $('#auth-acceso').hidden = !hayAdmin;
    $('#form-registro').hidden = true;
    $('#form-entrar').hidden = false;
    const botonRegistro = document.querySelector('[data-accion="auth-mostrar-registro"]');
    if (botonRegistro) botonRegistro.hidden = !abierto;
    const avisoCerrado = $('#auth-registro-cerrado');
    if (avisoCerrado) avisoCerrado.hidden = abierto;
    const chip = $('#usuario-actual');
    if (chip) chip.textContent = 'Sin sesión';
    const salir = $('#boton-salir');
    if (salir) salir.hidden = true;
    const subtitulo = $('#auth-subtitulo');
    if (subtitulo) {
      subtitulo.textContent = hayAdmin
        ? (abierto ? 'Inicia sesión o crea una cuenta de usuario.' : 'Inicia sesión con tu cuenta.')
        : 'Primer arranque: crea la cuenta de administrador.';
    }
    mensajeAuth(mensaje || '');
  }

  function ocultarAuth() {
    const pantalla = $('#pantalla-auth');
    if (pantalla) pantalla.hidden = true;
  }

  /** Muestra u oculta lo que es solo para administradores y coloca la pestaña inicial. */
  function aplicarRol() {
    const admin = esAdmin();
    document.querySelectorAll('[data-solo-admin]').forEach(el => { el.hidden = !admin; });
    if (!admin) cerrarVentanaUsuarios();
    const chip = $('#usuario-actual');
    if (chip && usuarioActual) {
      chip.textContent = `${usuarioActual.nombre} · ${admin ? 'administrador' : 'usuario'}`;
      chip.className = admin ? 'chip' : 'chip neutro';
    }
    const salir = $('#boton-salir');
    if (salir) salir.hidden = !usuarioActual;
    if (!admin) activarTab('quinielas');
  }

  function valorCampo(form, nombre) {
    const campo = form ? form.elements[nombre] : null;
    return campo ? String(campo.value || '') : '';
  }

  function conectarAuth() {
    const entrar = $('#form-entrar');
    if (entrar) {
      entrar.addEventListener('submit', async evento => {
        evento.preventDefault();
        mensajeAuth('');
        const usuario = valorCampo(entrar, 'usuario').trim();
        const contrasena = valorCampo(entrar, 'contrasena');
        if (!usuario || !contrasena) { mensajeAuth('Escribe tu usuario y tu contraseña.'); return; }
        try {
          await enviarJson('/api/sesion', { usuario, contrasena }, 'POST');
          location.reload();
        } catch (error) {
          mensajeAuth(error.message === 'HTTP 401' ? 'Usuario o contraseña incorrectos.' : error.message);
        }
      });
    }

    const registro = $('#form-registro');
    if (registro) {
      registro.addEventListener('submit', async evento => {
        evento.preventDefault();
        mensajeAuth('');
        const usuario = valorCampo(registro, 'usuario').trim();
        const contrasena = valorCampo(registro, 'contrasena');
        const repetir = valorCampo(registro, 'repetir');
        if (contrasena !== repetir) { mensajeAuth('Las dos contraseñas no coinciden.'); return; }
        try {
          await enviarJson('/api/registro', { usuario, contrasena }, 'POST');
          location.reload();
        } catch (error) {
          mensajeAuth(error.message);
        }
      });
    }

    const inicial = $('#form-admin-inicial');
    if (inicial) {
      inicial.addEventListener('submit', async evento => {
        evento.preventDefault();
        mensajeAuth('');
        const usuario = valorCampo(inicial, 'usuario').trim();
        const contrasena = valorCampo(inicial, 'contrasena');
        const repetir = valorCampo(inicial, 'repetir');
        if (contrasena !== repetir) { mensajeAuth('Las dos contraseñas no coinciden.'); return; }
        try {
          await enviarJson('/api/registro-inicial', { usuario, contrasena }, 'POST');
          location.reload();
        } catch (error) {
          mensajeAuth(error.message);
        }
      });
    }

    document.addEventListener('click', async evento => {
      const boton = evento.target.closest && evento.target.closest('[data-accion]');
      if (!boton) return;
      if (boton.dataset.accion === 'auth-mostrar-registro') {
        $('#form-entrar').hidden = true;
        $('#form-registro').hidden = false;
        mensajeAuth('');
      }
      if (boton.dataset.accion === 'auth-mostrar-login') {
        $('#form-registro').hidden = true;
        $('#form-entrar').hidden = false;
        mensajeAuth('');
      }
      if (boton.dataset.accion === 'salir') {
        try {
          await enviarJson('/api/salir', {}, 'POST');
        } catch (error) { /* la sesión se limpia igualmente */ }
        location.reload();
      }
    });
  }

  /* ------------------------------ usuarios (administrador) ---------- */
  let usuariosAdmin = [];
  let registroAbierto = true;

  function mensajeUsuarios(texto, ok) {
    const el = $('#mensaje-usuarios');
    if (!el) return;
    el.textContent = texto || '';
    el.className = ok ? 'mensaje ok' : 'mensaje';
  }

  function abrirVentanaUsuarios() {
    if (!esAdmin()) return;
    const ventana = $('#ventana-usuarios');
    if (!ventana) return;
    ventana.hidden = false;
    mensajeUsuarios('');
    cargarUsuarios();
  }

  function cerrarVentanaUsuarios() {
    const ventana = $('#ventana-usuarios');
    if (ventana) ventana.hidden = true;
  }

  /** Lista de cuentas y estado del registro; solo para el administrador. */
  async function cargarUsuarios() {
    if (!esAdmin()) return;
    try {
      const datos = await pedirJson('/api/admin/usuarios');
      usuariosAdmin = Array.isArray(datos.usuarios) ? datos.usuarios : [];
      registroAbierto = Boolean(datos.registroAbierto);
      renderUsuarios();
    } catch (error) {
      console.warn('No se pudieron cargar los usuarios:', error);
    }
  }

  function renderUsuarios() {
    const cont = $('#lista-usuarios');
    if (!cont) return;
    const check = $('#check-registro-abierto');
    if (check) check.checked = registroAbierto;
    const chip = $('#chip-usuarios');
    if (chip) chip.textContent = `${num(usuariosAdmin.length)} ${plural(usuariosAdmin.length, 'cuenta', 'cuentas')}`;
    const yo = usuarioActual ? usuarioActual.id : '';
    cont.innerHTML = `<div class="tabla-scroll"><table class="tabla">
      <thead><tr><th>Usuario</th><th>Rol</th><th>Creado</th><th class="num">Quinielas</th><th>Acciones</th></tr></thead>
      <tbody>${usuariosAdmin.map(u => `<tr>
        <td>${esc(u.nombre)}${u.id === yo ? ' <span class="chip neutro">tú</span>' : ''}</td>
        <td><select class="selector rol-usuario" data-id="${esc(u.id)}" ${u.id === yo ? 'disabled title="No puedes cambiar tu propio rol"' : ''}>
          <option value="usuario"${u.rol === 'usuario' ? ' selected' : ''}>Usuario normal</option>
          <option value="admin"${u.rol === 'admin' ? ' selected' : ''}>Administrador</option>
        </select></td>
        <td>${esc(fechaHoraTexto(u.creado))}</td>
        <td class="num">${num(u.quinielas)}</td>
        <td><div class="acciones-usuario">
          <button class="boton secundario" data-accion="clave-usuario" data-id="${esc(u.id)}">Cambiar contraseña</button>
          ${u.id === yo ? '' : `<button class="boton peligro" data-accion="borrar-usuario" data-id="${esc(u.id)}">Borrar</button>`}
        </div></td>
      </tr>`).join('')}</tbody></table></div>`;
  }

  function conectarUsuarios() {
    const form = $('#form-crear-usuario');
    if (form) {
      form.addEventListener('submit', async evento => {
        evento.preventDefault();
        mensajeUsuarios('');
        const usuario = valorCampo(form, 'usuario').trim();
        const contrasena = valorCampo(form, 'contrasena');
        const rol = valorCampo(form, 'rol');
        try {
          await enviarJson('/api/admin/usuarios', { usuario, contrasena, rol }, 'POST');
          form.reset();
          mensajeUsuarios('Usuario creado.', true);
          await cargarUsuarios();
        } catch (error) {
          mensajeUsuarios(error.message);
        }
      });
    }
    const check = $('#check-registro-abierto');
    if (check) {
      check.addEventListener('change', async () => {
        mensajeUsuarios('');
        try {
          const datos = await enviarJson('/api/admin/registro', { abierto: check.checked });
          registroAbierto = Boolean(datos.registroAbierto);
          mensajeUsuarios(registroAbierto
            ? 'Registro abierto: cualquiera puede crear una cuenta de usuario.'
            : 'Registro bloqueado: solo el administrador puede crear cuentas.', true);
        } catch (error) {
          check.checked = registroAbierto;
          mensajeUsuarios(error.message);
        }
      });
    }
    const ventana = $('#ventana-usuarios');
    if (ventana) {
      ventana.addEventListener('click', evento => {
        if (evento.target === ventana) cerrarVentanaUsuarios();
      });
    }
    document.addEventListener('keydown', evento => {
      if (evento.key === 'Escape' && ventana && !ventana.hidden) cerrarVentanaUsuarios();
    });
    document.addEventListener('change', async evento => {
      const select = evento.target.closest && evento.target.closest('.rol-usuario');
      if (!select || select.disabled) return;
      mensajeUsuarios('');
      try {
        await enviarJson('/api/admin/usuarios/' + encodeURIComponent(select.dataset.id), { rol: select.value });
        mensajeUsuarios('Rol actualizado.', true);
      } catch (error) {
        mensajeUsuarios(error.message);
      }
      await cargarUsuarios();
    });
  }

  /** Carga los datos de la sesión desde la base local y pinta la app. */
  async function cargarDatosDeServidor() {
    await cargarEstadoServidor();
    await cargarFase2DeServidor();
    await cargarPronosticosDeServidor();
    avisoFalloGuardado = false;
    refrescar();
    actualizarDatalist();
    ponerEstadoGuardado(estado.jornadas.length || estado.quinielas.length
      ? 'Guardado en la base local'
      : 'Sin datos guardados');
    if (esAdmin()) {
      cargarEstadoSync();
      cargarUsuarios();
    }
  }

  /* ------------------------------ arranque --------------------------- */
  async function iniciar() {
    crearFormulario();
    conectarEventos();
    conectarAuth();
    conectarUsuarios();
    try {
      const sesion = await pedirJson('/api/sesion');
      if (!sesion.usuario) {
        mostrarAuth(Boolean(sesion.hayAdmin), sesion.registroAbierto !== false);
        return;
      }
      usuarioActual = sesion.usuario;
      ocultarAuth();
      aplicarRol();
      await cargarDatosDeServidor();
    } catch (error) {
      console.error('No se pudo iniciar la app:', error);
      mostrarAuth(true, true, 'No se pudo conectar con el servidor local. Ejecuta «npm start» y abre http://localhost:5173.');
    }
  }

  document.addEventListener('DOMContentLoaded', iniciar);
  if (document.readyState !== 'loading') iniciar();
})();
