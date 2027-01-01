# Diseño de la calibración · Quiniela Lab

Borrador de diseño. **Nada de esto se aplica todavía**: ni el Elo, ni las probabilidades, ni los
pesos de la Fase 2, ni el pleno cambian hasta que haya datos suficientes y se siga el protocolo de
abajo. Fecha: 31 de diciembre de 2026.

## 1 · Qué queremos medir

1. Si las probabilidades que da el modelo (1, X, 2) se parecen a lo que pasa de verdad: cuando dice
   «60 %», ¿acierta cerca del 60 % de las veces?
2. Si la Fase 2 mejora o empeora esas probabilidades, partido a partido, frente al mismo modelo sin
   Fase 2.
3. Si el pleno al 15 (marcador exacto) está bien calibrado.
4. Solo si hay error claro y con muestra suficiente: qué parámetro tocar y cuánto.

## 2 · De dónde salen los datos

### A) Histórico ya cargado (sirve para el 1X2)

`construirModelo(jornadas)` en `js/analisis.js` ya guarda, para cada partido jugado
(`modelo.partidos`), las probabilidades calculadas **antes** de conocer el resultado:

- `probs` (`p1`, `pX`, `p2`), `signoProbable`, `probSignoProbable`
- `signo` real, `golesLocal`, `golesVisitante`, jornada e índice

Con eso se puede medir la calibración del 1X2 sin trampa y sin pedir datos nuevos. Con las jornadas
1-30 cargadas hay unos 450 partidos. El histórico no guarda la Fase 2 ni el pleno, así que no sirve
para medir esas dos cosas.

### B) Pronósticos guardados (sirven para Fase 2 y pleno)

En `localStorage['quinielaLab.pronosticos']` cada jornada guardada incluye, por partido:

- `probs` y `probsBase` (con Fase 2 y sin Fase 2)
- `signo`, `signoBase`, `probSigno`, `probSignoBase`
- `marcador` y `marcadorBase` del pleno (mejor marcador y su probabilidad)
- `ajuste` (fichas y contexto aplicados)

Estos datos solo viven en el navegador. Para no perderlos conviene exportarlos o copiarlos antes de
limpiar el navegador (hoy no hay botón de exportar pronósticos; si se quiere, se diseña aparte).

## 3 · Métricas (se fijan antes de mirar resultados)

Para el 1X2, por partido:

- **Log-loss**: −log₂ de la probabilidad dada al signo real. Premia estar seguro cuando aciertas y
  castiga fuerte estar muy seguro cuando fallas. Menos es mejor. Referencia: log-loss de predecir
  siempre las frecuencias base (1, X, 2) de un tramo anterior de jornadas.
- **Brier multiclass**: suma de (probabilidad − resultado)² para 1, X, 2. Menos es mejor. Referencia:
  el mismo modelo sin Fase 2 o las frecuencias base.
- **Tabla de fiabilidad**: agrupar los partidos por tramos de probabilidad del signo elegido
  (50-60 %, 60-70 %, 70-80 %, 80-90 %, 90-100 %) y comparar la media de lo predicho con la
  frecuencia real de acierto, con el número de partidos de cada tramo.
- **Aciertos**: porcentaje de veces que el signo más probable coincide con el real. Es informativo;
  las decisiones se toman con log-loss y Brier.

Para la Fase 2:

- Comparación **emparejada** en los mismos partidos: log-loss y Brier con Fase 2 menos log-loss y
  Brier sin Fase 2; también diferencia de aciertos.
- Intervalo de confianza por **bootstrap agrupado por jornada** (remuestrear jornadas, no partidos
  sueltos, porque los partidos de una jornada comparten datos).
- Exploratorio, sin decidir nada con esto: diferencia por fichas frente a contexto, y por fichas
  verificadas frente a candidatas.

Para el pleno:

- Log-loss de la probabilidad dada al marcador real y acierto del marcador más probable. Para
  hacerlo bien en jornadas futuras hará falta guardar la distribución de marcadores (o la
  probabilidad de cada marcador), no solo el mejor; el diseño actual del pronóstico guarda solo el
  mejor marcador y su probabilidad.

## 4 · Muestra mínima (propuesta, a cerrar antes de mirar)

- **1X2 del modelo (backtest):** los ~450 partidos de las jornadas 1-30 ya dan una primera señal.
  Para conclusiones estables, objetivo de 500 partidos.
- **Fase 2:** mínimo 100 partidos (unas 7 jornadas guardadas) solo para ver la tendencia; no se
  decide nada con eso. Objetivo: 300-400 partidos (20-27 jornadas) con el mismo pronóstico guardado.
- **Pleno:** 1 partido por jornada; objetivo 100-150 plenos. Con menos, solo se describe.

Estos números se fijan ahora. No se cambian después de ver los resultados para justificar una
decisión.

## 5 · Protocolo

1. **Ahora:** esperar a que la jornada 31 tenga resultados; sincronizar o cargar los resultados y
   revisar el pronóstico guardado en «Pronósticos guardados y Fase 2».
2. **Sin tocar el modelo:** cuando haya mínimo 100 partidos con Fase 2, hacer el informe de
   calibración del 1X2 con el histórico y, si hay datos, el de Fase 2.
3. **Antes de cambiar nada:** decidir qué mejora se exige (por ejemplo, mejora de log-loss y Brier
   fuera de muestra y que el intervalo de confianza no cruce el cero).
4. **Si se propone un cambio:** ajustar con las jornadas antiguas (primeras 60-70 %) y comprobar en
   las últimas 30-40 %, que no se usan para ajustar. Un solo parámetro por vez. Si en la prueba
   fuera de muestra no mejora, se revierte.
5. **Si no hay error claro:** no se toca nada. El modelo se queda como está.

## 6 · Qué NO se toca ahora

- Elo: rating inicial, ventaja local, K, amplificación por goles.
- Curva de empates (`pX = 0,30 · e^−(diff/220)²`).
- Pesos, topes y reglas de contexto y fichas de la Fase 2.
- Goles esperados y Poisson del pleno.
- `datos/estado.json` (datos reales del usuario).
- Sin dependencias nuevas.

## 7 · Pendiente de decidir

- Si el informe de calibración del 1X2 se hace como script de solo lectura (`scripts/`) o como
  tarjeta dentro de «Métodos»; recomendación: script o test de solo lectura primero, sin interfaz.
- Si se añade exportar/importar pronósticos guardados, para no perderlos al limpiar el navegador.
- Si se amplía el pronóstico guardado para guardar la distribución de marcadores del pleno.
