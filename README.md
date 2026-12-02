# SyncBoard — lienzo colaborativo en tiempo real

Aplicación web en la que varias personas entran a una misma sala y dibujan simultáneamente (trazos, rectángulos, elipses, notas), con presencia, cursores remotos, historial, recuperación de estado y resolución de conflictos.
Stack: Node.js · `ws` · RxJS · JavaScript (ES modules) · Canvas · Cloudflare Tunnel.

## Integrantes
- [COMPLETAR] Integrante A — núcleo funcional, pipeline RxJS, servidor, cliente base
- [COMPLETAR] Integrante B — ...

## Instalación y ejecución
Requisitos: Node.js ≥ 20 (probado con 22).
```bash
npm install
npm start            # http://localhost:3000   (PORT=4000 HOST=0.0.0.0 para cambiar)
npm test             # pruebas del núcleo, pipeline, servidor y cliente
npm run e2e          # prueba extremo a extremo en navegadores reales (requiere Chrome; CHROME_PATH=...)
npm run demo:conflict
```
Abre `http://localhost:3000`, crea una sala ("Nueva sala") y comparte el código o el enlace.

## Uso del túnel (prueba remota)
```bash
npm start
cloudflared tunnel --url http://localhost:3000     # imprime una URL https://….trycloudflare.com
```
La interfaz y el WebSocket salen del mismo origen, así que una sola URL pública basta (el cliente usa `wss://` automáticamente). Cierra el túnel al terminar las pruebas. Resultados: [docs/pruebas-remotas.md](docs/pruebas-remotas.md).

## Arquitectura (Functional Core, Imperative Shell)
```
Navegador (client/)  ── interfaz, Canvas, eventos del usuario, reconexión, ack con tiempo límite
        ↕  HTTPS / WSS (túnel)
Shell imperativo (server/shell/)  ── HTTP estático, WebSocket, salas, límites, heartbeat, timers
        ↕
Pipeline reactivo RxJS (server/rx/)  ── filter · map · scan · groupBy · throttleTime · share
        ↕
Functional Core (server/core/)  ── validación, reglas, transformaciones inmutables, errores explícitos
```
| Capa | Archivos | Efectos |
|---|---|---|
| Núcleo | `server/core/*.js`, `client/js/state.js`, `client/js/geometry.js` | Ninguno: funciones puras, el reloj entra como argumento |
| Pipeline | `server/rx/room-pipeline.js` | Solo flujos observables (un pipeline por sala) |
| Periferia | `server/shell/*.js`, `client/js/net.js`, `client/js/app.js` | Red, timers, DOM, archivos |

Estado compartido: el servidor es la fuente autoritativa de cada sala; ordena (`seq`) y versiona (`version` por elemento) cada operación aceptada antes de informar a los clientes.

### Qué es asíncrono y qué es síncrono
- **Asíncrono (efectos):** conexiones y mensajes WebSocket (event loop), `throttleTime` de cursores, reconexión con *backoff*, heartbeat, temporizador de *join* (5 s), período de gracia de salas vacías y **la confirmación de cada operación con tiempo límite** (`client/js/ack.js`: Promise que se resuelve con el `applied` propio, se rechaza con `rejected` o vence a los 5 s con `AckTimeoutError`).
- **Síncrono (dominio):** `applyOperation`, `parseClientMessage`, validadores, presencia, cubeta de tokens y el reductor del cliente. Reciben valores y devuelven valores; no esperan nada.

### Flujo reactivo (RxJS)
`push()` alimenta un `Subject` por sala. De él salen:
1. **Operaciones**: `filter(op) → scan(estado autoritativo) → share()`. Consumidores: **sincronización** (`applied$`/`rejected$`, difundidos por el registro) y **métricas** (`scan` de contadores). Las operaciones **nunca** se limitan ni se descartan.
2. **Presencia**: `join/leave` inmediatos; cursores con `groupBy(usuario) → throttleTime(50 ms, leading+trailing)`, de modo que una ráfaga de cursores no afecta a las ediciones.
3. Errores: cualquier excepción inesperada se convierte en un `internal_error` explícito sin romper el flujo. Al cerrar la sala (`dispose`) se completan los flujos y se liberan todas las suscripciones.

### Política de conflictos
*Última modificación aceptada gana.* El servidor procesa las operaciones en orden de llegada; cada una incrementa la versión del elemento. Si `baseVersion` del cliente no coincide con la versión actual, la operación se acepta igualmente y se marca como conflicto (`conflict: true`, `overwrote: { version, by }`). Todos los clientes aplican el mismo evento en el mismo orden (`seq`), por lo que convergen al mismo estado; la interfaz resalta el elemento y avisa quién fue sobrescrito. Se eligió por simplicidad y determinismo (no se exige CRDT ni transformación operacional). `npm run demo:conflict` lo muestra por consola.

## Protocolo de eventos
Ver [PROTOCOL.md](PROTOCOL.md).

## Pruebas
| Archivo | Qué verifica |
|---|---|
| `tests/core.test.js` | Operaciones del núcleo, inmutabilidad, determinismo, errores explícitos, conflicto, presencia |
| `tests/messages.test.js` | Interpretación pura de mensajes, cubeta de tokens |
| `tests/pipeline.test.js` | Pipeline RxJS: difusión, aislamiento, ráfagas sin perder operaciones, `dispose` |
| `tests/server.test.js` | Servidor con sockets reales: salas, aislamiento, reconexión, límites, origen, *path traversal* |
| `tests/client.test.js` | Ack con tiempo límite, estado del cliente, geometría, reconexión real contra el servidor |
| `scripts/e2e-browser.mjs` | Dos navegadores reales: dibujo, conflicto, caída de red y recuperación (capturas en `docs/evidencias/`) |

## Declaración de uso de IA
[COMPLETAR — cada integrante debe revisar y ajustar este borrador a lo que realmente hizo]
> Se usó un asistente de IA (Claude) para generar y refactorizar el núcleo, el pipeline RxJS, el servidor y el cliente base, y para escribir pruebas. Cada aporte se verificó ejecutando las pruebas automatizadas, la prueba en navegadores reales y la prueba remota con dispositivos distintos, y leyendo y explicando el código en revisión cruzada. [Añadir qué entendió, modificó o rechazó cada integrante.]

## Video demostrativo
[COMPLETAR — enlace accesible, 3 a 5 minutos, con la participación de todos]

## Seguridad
Datos ficticios; todo mensaje y código de sala se valida en el servidor; límites de tamaño, ritmo, usuarios y salas; solo mismo origen; sin credenciales en el repositorio; el túnel se cierra al finalizar las pruebas.
"# SyncBoard-trabajo-universitario-" 
