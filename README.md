<div align="center">

# 🎯 Quiniela Lab

**Analiza tus quinielas, descubre qué equipos fallan y optimiza tu probabilidad de acertar los 15.**
Una web local con cuentas y roles, sin dependencias y sin nube. Todo se calcula en tu equipo y los datos viven en una base SQLite local.

[![Sin dependencias](https://img.shields.io/badge/dependencias-0-2ea44f?style=flat-square)](package.json)
[![Hecho con JavaScript](https://img.shields.io/badge/JavaScript-vanilla-f7df1e?style=flat-square&logo=javascript&logoColor=black)](js/)
[![Local y privado](https://img.shields.io/badge/datos-100%25%20locales-1f6feb?style=flat-square)](#-dónde-se-guardan-tus-datos)
[![Tests](https://img.shields.io/badge/tests-127%20passing-2ea44f?style=flat-square)](tests/)
[![Español](https://img.shields.io/badge/idioma-español-dc380c?style=flat-square)](#)

</div>

---

## 📖 Índice

- [Cómo abrirla](#-cómo-abrirla)
- [Despliegue gratis en Fly.io](#despliegue-gratis-en-flyio)
- [Capturas](#-capturas)
- [Usuarios y roles](#-usuarios-y-roles)
- [Qué hace](#-qué-hace)
- [El modelo](#-el-modelo)
- [Precios, Elige 8 y pleno al 15](#-precios-elige-8-y-pleno-al-15)
- [Dónde se guardan tus datos](#-dónde-se-guardan-tus-datos)
- [Límites](#-límites)
- [Estructura](#-estructura)
- [Tests](#-tests)
- [Documentación](#-documentación)

---

## 🚀 Cómo abrirla

```bash
npm start          # abre http://localhost:5173
```

Hace falta `npm start`: las cuentas, la sesión y los datos viven en el servidor local. Abrir `index.html` directamente con doble clic ya no sirve, porque no hay servidor que valide la sesión.

| | Resultado |
|---|---|
| Cálculo en tu navegador | ✅ |
| Sincronizar resultados | ✅ |
| Guardar datos en tu disco | ✅ `datos/quiniela.db` (SQLite) |
| Cuentas con contraseña | ✅ |

No hay que instalar nada: solo fontanería estándar de Node.js y HTML/CSS/JS. Hace falta Node 22.5 o superior (para `node:sqlite`).

---

## Despliegue gratis en Fly.io

El proyecto ya está preparado: el servidor lee `HOST`, `PORT`, `QUINIELA_BD` y `QUINIELA_DATOS`; en Fly escucha en `0.0.0.0` y guarda la base en un volumen persistente `/data`. Los archivos `Dockerfile`, `.dockerignore` y `fly.toml` están en el repositorio.

Requisitos: cuenta en Fly.io, `flyctl` instalado y una tarjeta añadida en Billing. El plan gratuito da 5 $ de uso al mes; esta app cabe de sobra en ese crédito.

1. **Instala `flyctl`**

   Windows (PowerShell):

   ```powershell
   iwr https://fly.io/install.ps1 -useb | iex
   ```

   macOS o Linux:

   ```bash
   curl -L https://fly.io/install.sh | sh
   ```

2. **Entra o crea tu cuenta**

   ```bash
   fly auth signup    # o: fly auth login
   ```

   Añade una tarjeta en la web de Fly (Billing) para activar el crédito mensual de 5 $. Dentro del crédito no cobra.

3. **Cambia el nombre de la app**

   En `fly.toml`, cambia `app = "quiniela-lab-tuusuario"` por un nombre único en todo Fly (solo minúsculas, números y guiones). La región `mad` (Madrid) ya está puesta; puedes cambiarla por la tuya.

4. **Crea la app y el volumen de la base**

   ```bash
   fly launch --no-deploy
   fly volumes create quiniela_data --region mad --size 1
   ```

   Acepta los valores de `fly.toml` y responde que no a desplegar todavía.

5. **Publica la app**

   ```bash
   fly deploy
   ```

   Fly construye la imagen, la arranca y crea el certificado HTTPS. La primera vez tarda un par de minutos.

6. **Abre la app**

   Entra en `https://<tu-app>.fly.dev` (o `fly apps open`), crea la cuenta de administrador y listo. Después, desde la ventana «Usuarios», crea las cuentas que quieras y desmarca «Permitir nuevos registros» si no quieres altas públicas.

### Pasar tus datos actuales a Fly (opcional)

Si quieres llevarte tus jornadas, quinielas y cuentas actuales, sube una copia limpia de la base:

```bash
node -e "const {DatabaseSync}=require('node:sqlite'); const db=new DatabaseSync('datos/quiniela.db'); db.exec(\"VACUUM INTO 'datos/quiniela-fly.db'\")"
fly sftp put datos/quiniela-fly.db /data/quiniela.db
fly apps restart
```

La copia lleva tus contraseñas ya cifradas, tal cual. `datos/` está excluido de Git: no subas la base al repositorio.

### Comandos útiles

| Comando | Para qué sirve |
|---|---|
| `fly status` | Ver la máquina y su estado |
| `fly logs` | Ver los registros del servidor |
| `fly apps open` | Abrir la app en el navegador |
| `fly deploy` | Publicar cambios del código |
| `fly sftp shell` | Explorar el disco `/data` |

### Límites del plan gratuito

- El crédito es de 5 $ al mes con tarjeta; si lo superas, Fly cobra la diferencia. Esta app usa una máquina `shared-cpu-1x` de 512 MB y un volumen de 1 GB.
- La máquina se para sola tras un rato sin visitas y arranca en unos segundos con la primera petición (`auto_stop_machines = "stop"`).
- La base SQLite (`/data/quiniela.db`) no se pierde: está en el volumen persistente.
- La caché de sincronización (`datos/cache`) no está en el volumen; se regenera al sincronizar.
- El HTTPS y el subdominio `*.fly.dev` son gratis. Si quieres un dominio propio: `fly certs add tudominio.com` y apunta el DNS a Fly.

---

## 📸 Capturas

> Capturas tomadas con datos de demostración (copia de la base local).

<table>
<tr>
<td width="50%"><img src="docs/capturas/01-acceso.png" alt="Ventana de acceso"><br><sub><b>Acceso</b>: iniciar sesión o registrarse como usuario normal.</sub></td>
<td width="50%"><img src="docs/capturas/09-usuarios.png" alt="Ventana de usuarios y registro"><br><sub><b>Usuarios y registro</b>: solo el administrador crea cuentas, cambia roles y bloquea nuevos registros.</sub></td>
</tr>
<tr>
<td><img src="docs/capturas/02-jornadas.png" alt="Jornadas"><br><sub><b>Jornadas</b>: resultados cargados, sincronización y resumen.</sub></td>
<td><img src="docs/capturas/03-equipos.png" alt="Equipos"><br><sub><b>Equipos</b>: ranking de favoritos que fallan y rompequinielas.</sub></td>
</tr>
<tr>
<td><img src="docs/capturas/04-mis-quinielas.png" alt="Mis quinielas"><br><sub><b>Mis quinielas</b>: boletos guardados, rellenar jornada y carga rápida.</sub></td>
<td><img src="docs/capturas/06-optimizador.png" alt="Optimizador de quiniela"><br><sub><b>Optimizador</b>: la quiniela más probable según tu presupuesto, con probabilidades y cobertura.</sub></td>
</tr>
<tr>
<td><img src="docs/capturas/08-fase2.png" alt="Fase 2"><br><sub><b>Fase 2</b> (administrador): prompts, respuestas y fichas de bajas y contexto.</sub></td>
<td><img src="docs/capturas/07-contexto-bajas.png" alt="Contexto y bajas por equipo"><br><sub><b>Contexto y bajas por equipo</b>: visible para todos, con % de victorias, otras competiciones y bajas.</sub></td>
</tr>
<tr>
<td><img src="docs/capturas/10-usuario-mis-quinielas.png" alt="Vista de un usuario normal en Mis quinielas"><br><sub><b>Usuario normal</b>: solo ve sus quinielas y el optimizador.</sub></td>
<td><img src="docs/capturas/11-usuario-normal-contexto.png" alt="Vista de un usuario normal en Métodos"><br><sub><b>Usuario normal en Métodos</b>: optimizador y tarjeta de contexto y bajas.</sub></td>
</tr>
</table>

---

## 👤 Usuarios y roles

La app pide iniciar sesión. Hay dos roles:

| Rol | Qué puede ver y hacer |
|---|---|
| **Administrador** | Todas las funciones: Jornadas, Equipos, Mis quinielas, optimizador, Fase 2, revisar boleto, pronósticos guardados y métodos |
| **Usuario** | Sus propias quinielas (ver, rellenar y guardar), el **optimizador** de Métodos y la tarjeta **Contexto y bajas por equipo**. No ve Jornadas, Equipos, la tarjeta de Fase 2, revisión de boleto, pronósticos ni la lista de métodos |

- **Primer arranque**: si no hay administrador, la app muestra la ventana «Crear el administrador». Esa cuenta recibe los datos que pertenecían al usuario antiguo `local` (las 14 quinielas, la Fase 2 y el pronóstico de la jornada 31).
- **Registro abierto**: cualquier persona puede crear una cuenta de usuario normal con nombre de usuario (3-30 caracteres: letras, números, punto, guion o guion bajo) y contraseña (mínimo 8 caracteres). Los administradores no se crean desde el registro.
- **Gestión de usuarios (administrador)**: el botón «Usuarios» de la cabecera abre la ventana «Usuarios y registro», que lista las cuentas con su rol, fecha de alta y número de quinielas. El administrador puede crear cuentas (de usuario o de administrador), cambiar contraseñas, cambiar roles y borrar cuentas junto con sus datos. No puede quitarse el rol ni borrarse a sí mismo, y no se puede borrar al último administrador.
- **Bloquear nuevos registros**: el administrador puede desactivar «Permitir nuevos registros». Con el registro cerrado, la ventana de acceso oculta «Registrarse» y el servidor rechaza cualquier alta pública; solo el administrador puede crear cuentas.
- **Optimizador para usuarios**: calcula con el modelo Elo y la Fase 2 que prepare el administrador, sin mostrarla ni permitir editarla.
- **Contraseñas**: se guardan cifradas con `scrypt` y sal aleatoria; nunca en claro. La sesión es una cookie `HttpOnly` que dura 30 días; el botón «Salir» la cierra.
- **Aislamiento**: cada usuario ve solo sus quinielas. El servidor comprueba el rol en cada petición: un usuario normal no puede modificar jornadas, Fase 2 ni pronósticos, aunque llame a la API directamente.

---

## ✨ Qué hace

### 📅 Jornadas

Carga resultados ya jugados para alimentar el modelo:

- **A mano** con «Añadir una jornada». Si dejas un signo vacío, el partido queda pendiente (útil para preparar la próxima jornada).
- **CSV**, con o sin cabecera, separador `,` o `;`:

  ```csv
  jornada,fecha,local,visitante,signo,goles_local,goles_visitante
  13,2026-11-08,Real Madrid,Getafe,1,3,0
  ```

  Los dos últimos campos son opcionales, pero con ellos el modelo de fuerza mejora.
- **JSON**: `{ "jornadas": [ { "numero": 13, "fecha": "2026-11-08", "partidos": [...] } ] }`.
- **Datos de ejemplo**: 9 jornadas simuladas (8 jugadas + 1 pendiente, 30 equipos). Son **inventados**.

<details>
<summary><b>🔄 Sincronización automática</b> <em>(pulsa para ver)</em></summary>

El botón «Sincronizar» descarga las jornadas ya jugadas. Necesita `npm start`. El rango no se escribe a mano: va siempre **de la jornada 1 a la próxima que se juega**.

La cadena de fuentes cae sola al siguiente eslabón:

1. **Loterías API** (boleto oficial), si hay `LOTERIAS_API_KEY` en `.env`.
2. **quiniela15.com**, web pública sin clave.
3. **Caché local** en `datos/cache/ultima-sincronizacion.json`.

Detalles importantes:

- Copia `.env.example` a `.env` para configurar la clave.
- SELAE responde 403 a peticiones automáticas; por eso la fuente web es quiniela15.
- Una jornada con menos de 10 resultados reales **no se importa**.
- Al sincronizar, una jornada con el mismo número se **sustituye**.
- La clave nunca llega al navegador: la usa solo el servidor local.
- Si quiniela15 cambia su HTML, hay que ajustar `interpretarQuiniela15`; los tests avisan.

</details>

### 👥 Equipos

Tabla con la fuerza de cada equipo y métricas propias de quiniela:

| Métrica | Qué mide |
|---|---|
| **Favorito** | Equipo al que el modelo da más probabilidad cuando la victoria es el signo más probable |
| **% fallo como favorito** | Cuántas veces, siendo favorito, no ganó. Los de porcentaje alto son malos fijos |
| **Rompequinielas** | Victorias sin ser favorito. Los que revientan quinielas |
| **Riesgo** | Mezcla de las dos: 0,7 × fallo como favorito + 0,3 × rompequinielas |
| **Veredicto** | «Problemático», «irregular», «fiable» o «sin historial» (desde 3 partidos como favorito) |

### 🎟️ Mis quinielas

Rellenas la jornada tal como la jugaste (con dobles y triples) y la app te dice:

- aciertos, fallos, columnas jugadas y coste;
- **tu mayor debilidad**: empate infravalorado, falta de cobertura, exceso de confianza en los fijos, sesgo hacia el 1 o una posición donde fallas siempre;
- cobertura por signo frente a lo que pasa de verdad en los resultados.

También puedes pegar varias quinielas a la vez, una por línea:

```text
8 | 1 X 2 1 2 1 1 X 1 2 X 1 1 1 | 1-2
9 | 1 1 X 2 1 1 2 1 X 1 2 1 1 2 | 0-1
```

### 🧠 Métodos y optimizador

<details>
<summary><b>⚙️ Optimizador exacto y presupuesto</b></summary>

Eliges una jornada futura y un presupuesto: un máximo en euros o, si lo dejas vacío, un número de columnas. El optimizador decide qué casillas doblar o triplicar para maximizar P(15) **exactamente** (programación dinámica) y muestra P(15), P(14+), P(13+) y P(12+).

- Con un máximo en euros elige cuántas columnas caben: más P(15), luego más P(8), luego la más barata.
- Desplegable «Dobles y triples»: «Todo», «Sin dobles» o «Sin triples».
- «Ajustar empates al X %» cambia casillas simples por la X más cercana al favorito hasta cubrir ese porcentaje. No toca dobles ni triples ni añade columnas. Es cobertura, no mejora de P(15).
- **Plan de mitigación por partido**: cada casilla lleva su motivo («Valencia no ganó en 5 de 5 como favorito», «fijo arriesgado»…).
- **Guardar en PDF**: vista previa con signos, probabilidades, coste, Elige 8 y detalle de Fase 2. El PDF lo genera el navegador, sin dependencias.

</details>

<details>
<summary><b>🔍 Revisar tu quiniela antes de jugarla</b></summary>

En «Métodos» pegas el boleto de la próxima jornada (14 signos + marcador del pleno) y la app lo revisa casilla por casilla cruzando tres fuentes:

- **El modelo**: probabilidades y cobertura de tu elección.
- **El historial del equipo**: resultados de las jornadas cargadas (es de la liga, no tuyo).
- **Tu historial**: solo tus quinielas jugadas (los boletos de ejemplo no cuentan).

Cada casilla sale como **bien**, **ojo**, **riesgo** o **cambia**. Debajo tienes las correcciones ordenadas por impacto, los dobles que añadiría y el boleto corregido con sus columnas, coste y probabilidad de 15. El pleno se compara contra la mejor casilla posible (0/1/2/M).

</details>

<details>
<summary><b>🧩 Capa externa · Fase 2 (fichas, contexto y fuentes)</b></summary>

En «Métodos» generas **4 prompts** para pegar en un modelo externo, uno por bloque de partidos. Los prompts sirven para equipos masculinos y femeninos y piden el nombre en el campo `futbolista`.

La app valida el JSON de respuesta (jornada, partido, equipo, estado, URL y fecha), muestra una tabla de fichas con filtro de verificadas y candidatas y guarda prompts y respuestas en la **base local del servidor** (`datos/quiniela.db`). «Exportar Fase 2» descarga un JSON e «Importar Fase 2» lo vuelve a cargar en este u otro navegador.

**Cómo pesa en el pronóstico:**

| Ficha | Puntos de Elo |
|---|---|
| Baja o sanción | −40 |
| Selección | −30 |
| Duda | −15 |
| Alta | 0 |

- La ficha **verificada** cuenta entera; la **candidata**, la mitad.
- Tope de 120 puntos por equipo y partido.
- Se aplica al pulsar «Calcular», en «Analizar mi quiniela» y al pulsar «Guardar pronóstico» (también al pleno al 15).

**Contexto de cada equipo** (`equipos` en el JSON):

- **% de victorias en la condición del partido**: +2 de Elo por cada 10 puntos sobre el 50 % y −2 por cada 10 por debajo (tope ±10, desde 5 partidos).
- **Otras competiciones** (Champions, Europa League, Conference, Copa del Rey, Copa de la Reina, Supercopa): −5 de Elo por cada competición con un partido a 7 días o menos del cierre (tope −10).
- El contexto total de un equipo queda entre **+10 y −15** de Elo.

La columna **Fase 2** del optimizador dice, partido a partido, qué equipo baja, cuántos puntos pierde y cómo cambia su probabilidad. Cada celda con ajuste tiene un botón **ver más** con el cálculo completo (Elo base, fichas, contexto, motivos, Elo en el partido y probabilidades antes → después), con enlaces a sus fuentes.

</details>

<details>
<summary><b>📌 Guardar pronóstico y revisarlo después</b></summary>

Cuando una jornada futura tiene la Fase 2 preparada con al menos una respuesta válida, el botón «Guardar pronóstico» guarda en la base local una foto fija: el signo más probable de los 14 partidos y el marcador del pleno, con Fase 2 y sin ella, más el detalle de fichas y contexto.

En «Métodos», la tarjeta «Pronósticos guardados y Fase 2» muestra cada pronóstico:

- **pendiente** mientras la jornada no tiene resultados;
- cuando la jornada acaba (o se cargan sus resultados): aciertos con y sin Fase 2, si acertó el pleno, cuántos partidos ajustó la Fase 2 y, partido a partido, si las fichas y el contexto **ayudaron** o **perjudicaron**.

Cada pronóstico se puede borrar y no entra en las jornadas comunes.

</details>

<details>
<summary><b>🔎 Buscar la próxima jornada</b></summary>

El optimizador necesita una jornada sin resultados. Si no tienes ninguna, en «Métodos» aparece **Buscar la próxima jornada**: el servidor revisa las páginas de quiniela15 a partir de tu última jornada y añade la primera con calendario y sin marcadores (parser `interpretarCalendario`). Después calcula la quiniela directamente.

</details>

---

## 🧮 El modelo

1. Cada equipo tiene una puntuación **Elo** que empieza en 1500 y se actualiza después de cada partido (`K = 26`; la diferencia de goles amplifica el cambio).
2. Jugar en casa suma **90 puntos** de Elo.
3. La diferencia de Elo se convierte en probabilidades 1 · X · 2. El empate se modela con una campana que es máxima (~30 %) cuando los equipos están igualados y cae rápido con la diferencia.
4. Las probabilidades se calculan **antes** de conocer el resultado, así que el análisis no hace trampas.

> El pronóstico de quiniela15 (`Q15`) se guarda como dato informativo, pero **no** se usa para calcular probabilidades, ni para el plan de mitigación, ni cuenta como acierto. El único modelo que decide es el Elo propio.

---

## 💰 Precios, Elige 8 y pleno al 15

### Pleno al 15

Las casillas 1-14 se juegan con signos (1, X, 2). La casilla 15 es el **Pleno al 15**: hay que acertar el **marcador** del boleto.

- Cada equipo solo admite **0, 1, 2 y M** (M = 3 o más goles).
- `M-1` acierta un 3-1, un 4-1 o un 5-1. Si aciertas el signo pero no el marcador, cuenta como «signo sí» y no suma.
- El pleno **no multiplica columnas**: es un único marcador por boleto.
- El optimizador lo propone con un **Poisson** (fuerza ofensiva y defensiva de cada equipo, suavizada, más ventaja de campo).

### Elige 8

Se marcan **8 de los 14 partidos** y se juega una apuesta extra con su propio premio.

- **Quiniela**: 0,75 € por columna.
- **Elige 8**: 0,50 € por cada combinación de los 8 partidos marcados. Un doble o triple **dentro** de esos 8 multiplica la extra; los de fuera no.

| Combinación | Sin Elige 8 | Con Elige 8 |
|---|---|---|
| 1 simple (mínimo 2 apuestas) | 1,50 € | 1,25 € |
| 1 doble fuera de los 8 | 1,50 € | 2,00 € |
| 1 doble dentro de los 8 | 1,50 € | 2,50 € |
| 2 dobles fuera de los 8 | 3,00 € | 3,50 € |
| 2 dobles dentro de los 8 | 3,00 € | 5,00 € |
| 1 triple fuera de los 8 | 2,25 € | 2,75 € |
| 1 triple dentro de los 8 | 2,25 € | 3,75 € |
| 1 triple + 1 doble dentro | 4,50 € | 7,50 € |

Una simple sola no se puede sellar: sin Elige 8, el mínimo son **dos apuestas (1,50 €)**. Con Elige 8 no aplica ese mínimo.

En el optimizador hay tres estrategias para elegir los 8 partidos:

- **Más probabilidad**: los 8 con más cobertura (maximiza P(8)).
- **Lo más barato**: los 8 más seguros **sin dobles dentro** (la extra se queda en 0,50 €).
- **Lo mejor que quepa**: solo con presupuesto máximo en euros; reparte lo que sobra entre columnas y combinaciones del 8.

---

## 🔒 Dónde se guardan tus datos

- **Con `npm start`**: el servidor guarda todo en una base **SQLite** local, `datos/quiniela.db`, usando el SQLite que ya trae Node.js (sin dependencias). El archivo no se sirve por HTTP, no se sube a ninguna parte y puedes copiarlo como respaldo.
- **Tablas**: `jornadas` (datos comunes), `usuarios` (cuentas con rol y contraseña cifrada), `sesiones` (cookie de acceso), `quinielas` (de cada usuario), `fase2` y `pronosticos` (del administrador).
- **Sesión**: cookie `HttpOnly` de 30 días; el navegador no guarda datos de la app en `localStorage`.
- **Migración desde el sistema antiguo**: al arrancar, si la base está vacía y existe `datos/estado.json`, se importan sus jornadas y quinielas. Antes se hace una copia de respaldo (`datos/estado.json.bak-AAAA-MM-DD`) y el original no se borra. Los datos del usuario antiguo `local` pasan al administrador cuando se crea su cuenta.
- `datos/estado.json`, `datos/*.bak-*`, `datos/quiniela.db*`, `datos/cache/` y `.env` están excluidos del repositorio.

---

## ⚠️ Límites

- Con pocas jornadas el Elo está frío: a partir de **5-6 jornadas** empieza a ser útil.
- El modelo solo usa los datos que le das. No sabe de lesiones, sanciones, calendario europeo ni motivación. Si añades jornadas, se recalcula todo.
- Acertar 15 sigue siendo improbable: una columna perfecta suele estar entre **1 de 10.000 y 1 de 100.000**. La app te ayuda a elegir mejor, no a ganar seguro.
- El precio de 0,75 €/columna y el mínimo de dos apuestas sin Elige 8 están en `js/analisis.js` (`CONFIG.PRECIO_COLUMNA` y `CONFIG.MINIMO_COLUMNAS`).
- La sincronización depende de una web de terceros: si cambia su HTML, habrá que ajustar el parser.

---

## 🗂️ Estructura

```text
index.html                     interfaz
css/estilos.css                estilos
js/analisis.js                 motor: Elo, probabilidades, diagnóstico, optimizador, Elige 8, pleno
js/app.js                      interfaz, sesión y roles, sincronización, revisión de boleto
js/fase2.js                    capa externa Fase 2: prompts y validación de JSON
js/ejemplo.js                  datos de ejemplo embebidos (generados)
datos/ejemplo.json             los mismos datos de ejemplo
sincronizacion/proveedores.js  fuentes de resultados, caché y cadena de respaldo
sincronizacion/base.js         base SQLite (node:sqlite), usuarios, sesiones, esquema multiusuario y migración
sincronizacion/auth.js         contraseñas (scrypt) y tokens de sesión
sincronizacion/almacen.js      guardado antiguo en estado.json (solo para migrar)
servidor.js                    servidor local: app + API (sesión, jornadas, quinielas, fase2, pronósticos, sincronizar y administración de usuarios)
Dockerfile                     imagen para desplegar en Fly.io (Node 24, sin dependencias)
fly.toml                       configuración de Fly.io: puerto, volumen /data y HTTPS
.dockerignore                  lo que no se copia a la imagen (datos privados, tests, docs)
scripts/generar-ejemplo.mjs    regenera los datos de ejemplo
tests/*.test.js                tests del motor, fuentes, base/migración, cuentas y roles, almacén y Fase 2 (sin dependencias)
docs/capturas/                 capturas de pantalla para este README
.env.example                   plantilla de configuración (copiar a .env)
diagramas.html                 diagramas del proyecto
CALIBRACION.md                 diseño del plan de calibración (no aplicado)
ESTADO.md                      resumen técnico para retomar el trabajo
```

---

## ✅ Tests

```bash
npm test
```

`node --test`, sin dependencias. Las fuentes se prueban con servidores simulados y la base SQLite con archivos temporales (incluida la migración desde `estado.json`).

---

## 📚 Documentación

- [`CALIBRACION.md`](CALIBRACION.md) — protocolo y métricas para medir la calibración del modelo (diseño, todavía no aplicado).
- [`ESTADO.md`](ESTADO.md) — estado técnico del proyecto y decisiones tomadas.
- [`diagramas.html`](diagramas.html) — diagramas de la app (ábrelo en el navegador).

---

<div align="center">

Hecho para jugar con cabeza. 🍀

</div>
