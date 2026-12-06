# SyncBoard · Lienzo colaborativo en tiempo real

Programación Funcional · Unidad 4 · Reto integrador.

SyncBoard es un lienzo compartido: varias personas entran a una sala con un código, dibujan, mueven y borran elementos, y todos ven los cambios al instante, sin recargar la página. Está construido con Node.js, WebSocket (`ws`) y RxJS, siguiendo la arquitectura **núcleo funcional, shell imperativo** (FCIS: *Functional Core, Imperative Shell*).

## Integrantes

| Integrante | Usuario de GitHub | Bloque | Responsabilidad |
|---|---|---|---|
| **JEAN PIERRE RAMIREZ TOMALA** | [Jean-RaMirez727](https://github.com/Jean-RaMirez727) | A | Núcleo funcional (`server/core`), flujo reactivo (`server/rx`) y pruebas del núcleo |
| **ALEX ARIEL GUALE MUÑOZ** | [alexguale0508](https://github.com/alexguale0508) | B | Servidor y conexiones (`server/shell`), cliente (`client`), túnel y pruebas remotas |

## Video demostrativo

[https://youtu.be/xw7cTgfobRg](https://youtu.be/xw7cTgfobRg) (colaboración remota, reconexión y decisiones técnicas; participan todos los integrantes).

## Contenido

1. [Inicio rápido](#inicio-rápido)
2. [Qué puede hacer](#qué-puede-hacer)
3. [Arquitectura](#arquitectura)
4. [Qué es asíncrono y qué es síncrono](#qué-es-asíncrono-y-qué-es-síncrono)
5. [Estructura del proyecto](#estructura-del-proyecto)
6. [Colaboración y conflictos](#colaboración-y-conflictos)
7. [Flujo reactivo (RxJS)](#flujo-reactivo-rxjs)
8. [Manejo de errores](#manejo-de-errores)
9. [Protocolo de eventos y límites](#protocolo-de-eventos-y-límites)
10. [Pruebas automatizadas](#pruebas-automatizadas)
11. [Pruebas remotas](#pruebas-remotas)
12. [Seguridad](#seguridad)
13. [Limitaciones conocidas](#limitaciones-conocidas)
14. [Declaración del uso de IA](#declaración-del-uso-de-ia)

## Inicio rápido

Requiere **Node.js 20 o superior** y npm.

```sh
npm install
npm test        # 100 pruebas automatizadas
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
- **Sin polling:** el lienzo se sincroniza por eventos, nunca preguntando al servidor cada cierto tiempo. La única consulta periódica del cliente es la de la URL del túnel (`/share-info`, cada 1 a 3 s mientras el enlace de invitación aún no existe); no transporta operaciones del lienzo.

## Qué es asíncrono y qué es síncrono

**Asíncrono** es lo que espera algo externo (red, disco, un temporizador) sin bloquear el resto: el *event loop* de Node atiende a otros clientes mientras tanto. **Síncrono** es una transformación que se calcula completa de inmediato, sin esperar nada. En SyncBoard, todo lo asíncrono vive en la periferia y todo lo síncrono en el núcleo.

| Operación | Tipo | Dónde |
|---|---|---|
| Aceptar conexiones WebSocket y enviar/recibir mensajes | Asíncrona (red) | `server/shell/server.js` |
| Servir los archivos del cliente | Asíncrona (disco, `fs/promises`) | `server/shell/server.js` |
| Esperar que un socket se identifique (`join`) con límite de 5 s | Asíncrona con tiempo límite | `server/shell/server.js` |
| Comprobar que el cliente sigue vivo (*heartbeat*, 30 s) | Asíncrona (temporizador) | `server/shell/server.js` |
| Liberar una sala vacía tras 10 min | Asíncrona (temporizador) | `server/shell/registry.js` |
| Limitar cursores a un evento cada 50 ms por usuario | Asíncrona (planificador de RxJS) | `server/rx/room-pipeline.js` |
| Confirmar cada operación (`applied` o `rejected`) en un máximo de 5 s | Asíncrona: `Promise` con *timeout* | `client/js/ack.js` |
| Reconexión con espera creciente | Asíncrona (temporizadores) | `client/js/net.js` |
| Validar mensajes, salas, nombres y propiedades | **Síncrona y pura** | `server/core/messages.js`, `validation.js` |
| Aplicar una operación: versionar, registrar historial, detectar conflicto | **Síncrona y pura** | `server/core/operations.js` |
| Presencia y cursores | **Síncrona y pura** | `server/core/presence.js` |
| Limitador de tasa (el reloj entra como argumento) | **Síncrona y pura** | `server/core/rate-limit.js` |
| Acumular estado, presencia y métricas dentro de `scan` | **Síncrona y pura** | `server/rx/room-pipeline.js` |

Por eso el servidor puede atender a muchos clientes con un solo hilo: lo que tarda (la red) es asíncrono y no bloquea, y lo que decide (el dominio) es instantáneo.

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
scripts/demo-conflict.js   demostración por consola de la política de conflictos
tests/                     7 archivos de pruebas automatizadas
docs/pruebas-remotas.md    registro de la prueba colaborativa remota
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

## Manejo de errores

Los errores se tratan en cada capa, de adentro hacia afuera, y ninguno debe terminar el proceso ni cerrar una sala:

1. **Núcleo:** los casos esperados (operación inválida, elemento inexistente) devuelven un `Result` con un código de error; no lanzan excepciones.
2. **Pipeline:** `safeApply` convierte una excepción inesperada al aplicar una operación en el error explícito `internal_error`. `guard(reductor, respaldo)` es una función de orden superior que protege los `scan` de presencia y métricas: si el reductor lanza, el mensaje se ignora y el flujo sigue. Esto importa porque en RxJS un error dentro de `scan` cierra el observable para siempre y la sala dejaría de sincronizar presencia. Todas las suscripciones internas tienen manejador de error (`onError`).
3. **Shell:** `safeSend` envía a cada cliente dentro de un `try/catch`. Un socket roto se registra y se omite; los demás clientes de la sala siguen recibiendo los eventos. Cada suscripción del registro tiene su manejador `error`.
4. **Conexión:** mensajes mal formados, demasiado grandes o demasiado frecuentes reciben un error explícito (`invalid_message`, cierre `1009`, `rate_limited`); un socket que no se identifica a tiempo se cierra (`join_timeout`).
5. **Cliente:** si la confirmación no llega en 5 s se avisa «El servidor no confirmó la operación a tiempo» y se muestra el contador de operaciones sin confirmar; si cae la conexión, se reintenta solo.

Estas protecciones tienen pruebas que fallan sin ellas (`tests/pipeline.test.js` y `tests/registry.test.js`).

## Protocolo de eventos y límites

Los mensajes viajan como JSON por WebSocket. El contrato está en `shared/protocol.js` y el detalle de campos, en [PROTOCOL.md](PROTOCOL.md).

**Cliente → servidor**

| `type` | Campos principales | Para qué |
|---|---|---|
| `join` | `room`, `name` | Entrar a una sala (y reingresar tras una reconexión) |
| `op` | `op: { opId, kind, elementId, baseVersion?, payload }` | Crear, mover, actualizar o eliminar un elemento (`kind`: `create`, `move`, `update`, `delete`) |
| `cursor` | `x`, `y` | Informar la posición del cursor |

**Servidor → cliente**

| `type` | Destinatario | Contenido |
|---|---|---|
| `welcome` | el socket que entra | `userId`, `room`, `name` |
| `snapshot` | el que entra o reconecta | `seq`, `elements`, `history`, `users`: el estado vigente de la sala |
| `applied` | toda la sala | operación aceptada con `seq`, `elementVersion`, `by`, `at`, `conflict`, `origin` (sirve de confirmación para quien la envió) |
| `rejected` | solo quien envió | `opId` y `error` con código y mensaje |
| `presence` | toda la sala | lista de usuarios conectados |
| `cursor` | toda la sala (menos el emisor) | `userId`, `x`, `y` |
| `error` | el socket afectado | `error: { code, message }` |

Códigos de error: `invalid_room_code`, `invalid_user_name`, `invalid_operation`, `invalid_context`, `unknown_kind`, `invalid_payload`, `element_exists`, `element_not_found`, `invalid_message`, `join_timeout`, `already_joined`, `not_joined`, `rate_limited`, `room_full`, `server_busy`, `internal_error`.

**Límites**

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

## Pruebas automatizadas

```sh
npm test
```

Resultado verificado: **100 pruebas, 100 correctas, 0 fallidas.**

| Archivo | Pruebas | Qué verifica |
|---|---|---|
| `tests/core.test.js` | 25 | operaciones, versiones, historial, conflictos, validación y presencia |
| `tests/messages.test.js` | 14 | validación de mensajes entrantes y limitador de tasa |
| `tests/pipeline.test.js` | 11 | flujo reactivo, throttle de cursores, `guard`, mensaje envenenado y liberación de suscripciones |
| `tests/registry.test.js` | 2 | un socket roto no afecta a los demás ni escapa al proceso |
| `tests/server.test.js` | 23 | salas aisladas, snapshot, confirmaciones, estáticos, origen (también con URL de túnel) y `/healthz` |
| `tests/client.test.js` | 15 | confirmación con tiempo límite, estado, geometría y reconexión |
| `tests/share.test.js` | 10 | enlaces de sala y URLs para compartir |

Las pruebas de `core`, `messages`, `pipeline` y `registry` (52) no necesitan red ni pantalla: son la prueba de que el núcleo y el flujo reactivo son puros y se pueden verificar sin servidor.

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

### Resultados de la prueba remota

- **Fecha y entorno:** Diciembre de 2026. Prueba realizada entre una computadora y un dispositivo móvil, en redes distintas y conectados mediante un túnel público de **Cloudflare** (`npm run share`).
- **Sala compartida y edición simultánea:** Ambos integrantes ingresaron con el mismo código de sala; tras corregir la sincronización de eventos, los trazos y figuras se reflejaron en tiempo real en ambas pantallas.
- **Manejo de conflictos:** Al mover un mismo elemento de forma simultánea desde ambos equipos, el servidor aplicó la política *Last-Write-Wins*, resolvió la concurrencia sin bloquear el lienzo y notificó el aviso ⚠ correspondiente.
- **Aislamiento entre salas:** Las operaciones realizadas en salas con distinto código permanecieron completamente separadas sin interferencia entre sesiones.
- **Desconexión, reconexión e historial:** Al simular pérdida de conexión, el cliente reingresó automáticamente y recibió el *snapshot* actualizado de la sala conservando el historial de operaciones y autores.

El registro detallado y las capturas se encuentran en [docs/pruebas-remotas.md](docs/pruebas-remotas.md).

## Seguridad

- **Mismo origen:** el servidor solo acepta conexiones WebSocket cuyo origen coincide con el de la página; con un túnel activo acepta también el origen de su URL pública. Un sitio ajeno es rechazado con 403.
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

## Declaración del uso de IA

| Herramienta | Para qué se usó |
|---|---|
| ChatGPT | Desarrollo del Bloque B (periferia imperativa: `server/shell` y `client`). Asistencia en la implementación del servidor Node.js (HTTP estático y WebSockets con `ws`, salas aisladas), la gestión del ciclo de vida de las conexiones (*snapshots* de estado al ingresar o reconectar) y las confirmaciones de operaciones mediante promesas con *timeout*. También apoyó la interfaz del cliente: herramientas de dibujo en el lienzo, presencia, cursores remotos, historial y lógica de reconexión automática. |
| Claude (Anthropic) | Desarrollo del Bloque A (núcleo funcional y flujo reactivo: `server/core`, `server/rx` y `tests`). Apoyo en el diseño de funciones puras e inmutables para el estado del lienzo (versionado, historial y política de conflictos *Last-Write-Wins*), la validación de mensajes, el pipeline RxJS (`filter`, `map`, `scan`, `throttleTime` y limpieza de suscripciones) y la suite de 100 pruebas. También apoyó la revisión del manejo de errores (`guard` y `safeSend`) y la redacción de este README. |

**Cómo se verificó lo aportado por la IA**

- Se ejecutó `npm test` tras cada cambio (100 pruebas correctas). Las pruebas añadidas para las correcciones de errores se comprobaron también contra el código anterior, donde fallan.
- Se contrastó cada afirmación de este README con el código fuente.
- Se ejecutó `npm run demo:conflict` para ver la política de conflictos en funcionamiento.

### Validación e Integración (Bloques A y B)

Para asegurar la correcta comunicación entre ambos módulos del sistema, el equipo ejecutó una sesión de pruebas remotas en vivo (registrada en video) utilizando un túnel de **Cloudflare** para exponer el entorno local y permitir la conexión simultánea entre los responsables de cada bloque.

**Hallazgos y mejoras aplicadas tras la revisión cruzada de código:**
- **Sincronización en tiempo real:** Se solucionó el error que impedía que los trazos realizados por un usuario se reflejaran en la pantalla del otro dentro de la misma sala/enlace.
- **Manejo de concurrencia:** Se resolvió el conflicto generado cuando ambos participantes intentaban desplazar un mismo elemento del lienzo de forma simultánea.
- **Consistencia de interfaz:** Se depuraron errores visuales en el renderizado del lienzo y se unificaron criterios de diseño entre el Bloque A y el Bloque B.
