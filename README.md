# SyncBoard · Lienzo colaborativo en tiempo real

Programación Funcional · Unidad 4 · Reto integrador.

SyncBoard es un lienzo compartido: varias personas entran a una sala con un código, dibujan, mueven y borran elementos, y todos ven los cambios al instante, sin recargar la página. Está construido con Node.js, WebSocket (`ws`) y RxJS, siguiendo la arquitectura **núcleo funcional, shell imperativo** (FCIS: *Functional Core, Imperative Shell*).

## Contenido

1. [Inicio rápido](#inicio-rápido)
2. [Qué puede hacer](#qué-puede-hacer)
3. [Arquitectura](#arquitectura)
4. [Estructura del proyecto](#estructura-del-proyecto)
5. [Colaboración y conflictos](#colaboración-y-conflictos)
6. [Flujo reactivo (RxJS)](#flujo-reactivo-rxjs)
7. [Protocolo y límites](#protocolo-y-límites)
8. [Pruebas](#pruebas)
9. [Pruebas remotas](#pruebas-remotas)
10. [Seguridad](#seguridad)
11. [Limitaciones conocidas](#limitaciones-conocidas)
12. [Entrega pendiente de verificar](#entrega-pendiente-de-verificar)

## Inicio rápido

Requiere **Node.js 20 o superior** y npm.

```sh
npm install
npm test        # 95 pruebas automatizadas
npm start       # http://localhost:3000
```

Abre <http://localhost:3000>, escribe un nombre ficticio y un código de sala (de 4 a 8 letras o números) y entra. Una segunda pestaña con el mismo código verá la misma sala.

### En Windows, sin escribir comandos

Doble clic en **INICIAR.bat**. El script `iniciar.ps1`:

1. Verifica Node.js 20+ y, si falta, lo instala con `winget`.
2. Ejecuta `npm install` si faltan dependencias.
3. Verifica `cloudflared` y, si falta, lo instala con `winget`.
4. Pregunta el modo: Internet (túnel), red Wi-Fi o solo esta PC.
5. Inicia el servidor y abre el navegador. El enlace para invitar aparece en la página.

Si arrancaste sin túnel, el botón **«Permitir compartir»** de la página lo abre en cualquier momento. Para detener el servidor, cierra la ventana o pulsa Ctrl + C.

### Comandos y variables de entorno

| Comando | Qué hace |
|---|---|
| `npm start` | Servidor solo en tu PC (`127.0.0.1:3000`) |
| `npm run share` | Igual, y abre además un túnel público de Cloudflare al arrancar |
| `npm test` | Ejecuta todas las pruebas (`node --test`) |
| `npm run demo:conflict` | Demuestra por consola la política de conflictos |

| Variable | Valor por defecto | Para qué sirve |
|---|---|---|
| `PORT` | `3000` | Puerto del servidor |
| `HOST` | `127.0.0.1` | Con `0.0.0.0` acepta conexiones de tu red local (en PowerShell: `$env:HOST='0.0.0.0'`) |
| `PUBLIC_URL` | (vacía) | Enlace público ya existente, si el túnel se abrió por fuera |

## Qué puede hacer

- **Herramientas:** mover, trazo libre, rectángulo, elipse, nota de texto y eliminar.
- **Edición simultánea:** cada operación se confirma por el servidor y se distribuye a toda la sala.
- **Presencia:** lista de usuarios conectados y cursores remotos en vivo.
- **Historial:** cada operación muestra quién la hizo y cuándo; las que provocaron un conflicto llevan aviso ⚠.
- **Reconexión automática:** si se corta la red, el cliente reintenta y recibe el estado actual de la sala al volver.
- **Salas aisladas:** lo que ocurre en una sala no se ve ni afecta a otra.
- **Compartir:** enlace público por túnel, URLs de red local o solo en tu equipo, desde el botón de la página.
- **Tema claro/oscuro:** se recuerda en cada navegador.

## Arquitectura

```
Cliente (Canvas)
     │  HTTP estático + WebSocket (mismo origen)
     ▼
Shell imperativo ── conexiones, temporizadores, suscripciones
     │
     ▼
Pipeline RxJS (uno por sala) ── filter · map · scan · throttleTime
     │
     ▼
Núcleo funcional ── funciones puras, estado inmutable, errores explícitos
```

Un **núcleo funcional** es el conjunto de reglas escritas como funciones puras: reciben datos y devuelven datos nuevos, sin red, sin pantalla y sin reloj interno. El **shell imperativo** es todo lo que toca el mundo exterior (sockets, temporizadores, HTTP) y llama al núcleo para decidir. Por eso las reglas del lienzo se prueban sin levantar ningún servidor.

- **Estado inmutable:** ninguna operación modifica el estado anterior; devuelve uno nuevo.
- **Errores explícitos:** el núcleo devuelve `Result` (`ok` o `err` con un código), sin lanzar excepciones para los casos esperados.
- **El tiempo entra como argumento:** el núcleo no consulta el reloj; el shell le pasa la hora. Así las pruebas son deterministas.
- **Sin polling:** el lienzo se sincroniza por eventos, nunca preguntando al servidor cada cierto tiempo.

## Estructura del proyecto

```
server/
  core/        reglas puras
    result.js        tipo Result (ok / err)
    validation.js    validación de salas, usuarios y propiedades de cada elemento
    operations.js    crear, mover, actualizar y eliminar; versiones e historial
    presence.js      usuarios y cursores, inmutables
    messages.js      validación de los mensajes que llegan por el socket
    rate-limit.js    limitador de tasa (cubeta de tokens pura)
  rx/
    room-pipeline.js flujo reactivo de una sala
  shell/
    server.js        HTTP estático + WebSocket + /healthz + /share-info
    registry.js      salas: creación, límites, salas inactivas
    tunnel.js        túnel de Cloudflare y URLs de red local
  index.js           punto de entrada
client/
  index.html, css/style.css
  js/  app.js (interfaz) · net.js (WebSocket y reconexión) · ack.js (confirmación con límite de tiempo)
       state.js (estado confirmado) · geometry.js (dibujo y detección) · render.js · share.js · theme-init.js
shared/protocol.js   contrato de mensajes (ver PROTOCOL.md)
scripts/             demo-conflict.js · e2e-browser.mjs
tests/               6 archivos de pruebas automatizadas
docs/                pruebas-remotas.md · evidencias/
```

## Colaboración y conflictos

El servidor ordena las operaciones con un número de secuencia (`seq`) y asigna a cada elemento una versión. **La última modificación aceptada gana.** Si una operación llega con una `baseVersion` desactualizada (es decir, su autor editó una copia vieja del elemento), no se descarta: se aplica, y la respuesta lleva un aviso de conflicto que indica a quién se pisó. Las operaciones sobre un elemento que ya no existe se rechazan con `element_not_found`.

Esta política se puede ver en funcionamiento con `npm run demo:conflict`:

```
#1 Ana create caja -> v1
#2 Ana update caja -> v2
#3 Luis update caja -> v3  ⚠ CONFLICTO (pisó v2 de Ana)
✗ rechazada x1: element_not_found

Estado final: #0000ff | versión 3
Métricas: {"received":4,"accepted":3,"rejected":1,"conflicts":1,...}
```

En el cliente:

- Los arrastres se previsualizan localmente y se envían al soltar.
- `sendOp` registra una `Promise` antes de enviar y espera `applied` o `rejected` durante **5 segundos**; si no llega respuesta, avisa de que la operación no se confirmó.
- Si se pierde la conexión, el cliente reintenta con espera creciente (0,5 s, 1 s, 2 s… hasta 10 s, más un pequeño margen aleatorio) y, al volver, recibe un *snapshot* completo (una foto del estado actual de la sala).
- Las salas vacías conservan su estado **10 minutos**; no hay persistencia: al reiniciar el servidor, todo se pierde.

## Flujo reactivo (RxJS)

Cada sala tiene su propio pipeline, lo que garantiza el aislamiento entre salas. Entra un solo flujo de mensajes y salen cuatro:

| Flujo de salida | Contenido | Consumidor |
|---|---|---|
| `applied$` | operaciones aceptadas | sincronización (se difunden a toda la sala) |
| `rejected$` | operaciones rechazadas, con su código de error | sincronización (solo a quien la envió) |
| `presence$` | entradas, salidas y cursores | sincronización |
| `metrics$` | recibidas, aceptadas, rechazadas, conflictos, por tipo y por error | métricas (`/healthz`) |

Operadores usados:

- `filter` separa los mensajes por tipo (`op`, `join`, `leave`, `cursor`).
- `map` convierte el resultado del núcleo en el mensaje que viaja al cliente.
- `scan` acumula el estado autoritativo de la sala, la presencia y las métricas (la forma funcional de un acumulador).
- `throttleTime` (50 ms, con primer y último valor) limita los **cursores** por usuario mediante `groupBy`. Las **operaciones de edición no pasan por el throttle**, así que ninguna se pierde.
- `takeUntil` y `Subscription` cierran todas las suscripciones al destruir la sala, para no dejar memoria retenida.
- Un error inesperado en el núcleo se convierte en un error explícito (`internal_error`) y no rompe el flujo de la sala.

## Protocolo y límites

Los mensajes entre cliente y servidor están definidos en `shared/protocol.js` y documentados en [PROTOCOL.md](PROTOCOL.md).

| Límite | Valor |
|---|---|
| Código de sala | 4 a 8 caracteres alfanuméricos (se normaliza a mayúsculas) |
| Nombre de usuario | 1 a 20 caracteres (letras, números, espacio, `_`, `.`, `-`) |
| Tamaño de un mensaje | 256 KB |
| Texto de una nota | 500 caracteres |
| Puntos de un trazo | 2000 |
| Historial guardado por sala | 500 operaciones (50 en el snapshot) |
| Usuarios por sala / salas por servidor | 20 / 100 |
| Mensajes por cliente | ráfaga de 150, reposición de 100 por segundo |
| Tiempo para identificarse al conectar | 5 s |

Cada violación devuelve un error con un código explícito (`invalid_room_code`, `rate_limited`, `room_full`, etc.), nunca un cierre silencioso.

## Pruebas

```sh
npm test
```

El resultado verificado es **95 pruebas, 95 correctas, 0 fallidas**:

| Archivo | Pruebas | Qué verifica |
|---|---|---|
| `tests/core.test.js` | 25 | operaciones, versiones, historial, conflictos, validación y presencia |
| `tests/messages.test.js` | 14 | validación de mensajes entrantes y limitador de tasa |
| `tests/pipeline.test.js` | 9 | flujo reactivo, throttle de cursores y liberación de suscripciones |
| `tests/server.test.js` | 22 | salas aisladas, snapshot, confirmaciones, estáticos, `/healthz` |
| `tests/client.test.js` | 15 | confirmación con tiempo límite, estado, geometría y reconexión |
| `tests/share.test.js` | 10 | enlaces de sala y URLs para compartir |

Las 48 primeras no necesitan red ni pantalla; son la prueba de que el núcleo es puro.

**Prueba en navegadores reales (opcional).** `scripts/e2e-browser.mjs` abre dos navegadores aislados contra un servidor local y guarda capturas en `docs/evidencias/`. Necesita Chrome o Chromium y la dependencia `puppeteer-core`, que **no** está instalada por defecto:

```sh
npm install --save-dev puppeteer-core
CHROME_PATH=/ruta/al/navegador node scripts/e2e-browser.mjs
```

Esta prueba corre en **una sola máquina**, así que sus capturas no sustituyen las pruebas remotas de la sección siguiente.

## Pruebas remotas

Forma rápida (un solo comando; requiere tener `cloudflared` instalado):

```sh
npm run share
```

El servidor abre el túnel por su cuenta y, en unos segundos, el enlace público aparece en la barra **«Invita a otros a esta sala»** de la página, listo para copiar. Si prefieres hacerlo a mano, con el servidor en marcha abre otra terminal:

```sh
cloudflared tunnel --url http://localhost:3000
```

Comparte la URL temporal con los integrantes y prueba desde **dispositivos y redes distintos**. Usa datos ficticios y cierra el túnel al terminar. Registra los resultados reales y las capturas en [docs/pruebas-remotas.md](docs/pruebas-remotas.md). No publiques el enlace de un túnel activo ni códigos privados.

> Las capturas que ya existen en `docs/evidencias/` salen del script de pruebas en navegadores reales (una sola máquina). No deben presentarse como evidencia de pruebas remotas.

## Seguridad

- **Mismo origen:** el servidor solo acepta conexiones WebSocket del mismo origen que la página.
- **Archivos estáticos:** se sirven solo desde `client/`; los intentos de salir de esa carpeta (`..`, rutas codificadas) se rechazan.
- **Cabeceras:** `X-Content-Type-Options: nosniff` y una política de seguridad de contenido (CSP).
- **Entrada validada:** cada mensaje se valida antes de tocar el estado; los mensajes mal formados reciben un error explícito.
- **Límites de uso:** tamaño de mensaje, tasa por cliente, usuarios por sala y salas por servidor.
- **Sin datos personales:** los nombres son ficticios y nada se guarda en disco.

## Limitaciones conocidas

- No hay persistencia: reiniciar el servidor borra todas las salas.
- No hay autenticación: quien conoce el código de sala puede entrar. Los códigos cortos no son secretos.
- El túnel de Cloudflare es temporal; el enlace cambia cada vez que se abre.
- Es un servidor de un solo proceso: no está pensado para repartir salas entre varias máquinas.

## Entrega pendiente de verificar

- [ ] **Integrantes:** completar los nombres reales del equipo y qué bloque desarrolló cada uno.
- [x] **Pruebas automatizadas:** `npm test` → 95 correctas, 0 fallidas (verificado). Repetir el comando antes de entregar y actualizar la cifra si cambia.
- [ ] **Pruebas remotas:** realizarlas con dispositivos y redes distintos y completar `docs/pruebas-remotas.md`.
- [ ] **Video de 3 a 5 minutos:** añadir un enlace accesible para el docente.
- [ ] **Uso de IA:** declarar con exactitud qué herramientas se usaron, para qué y qué validó el equipo. Versión anterior de esta sección: «se utilizó ChatGPT para revisar el contrato y proponer correcciones; el equipo debe ejecutar las pruebas, revisar los cambios y documentar su validación efectiva antes de entregar». Reemplazar por la declaración real y completa.
