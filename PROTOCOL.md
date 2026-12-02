# Protocolo de eventos

Fuente de verdad del contrato: `shared/protocol.js`. Cualquier cambio (mensaje nuevo, campo nuevo, código de error nuevo) se acuerda entre ambos integrantes y se refleja allí y en este archivo, con su prueba.

Transporte: WebSocket de texto (JSON) en `/ws`, mismo origen que la interfaz (`ws://` en local, `wss://` detrás del túnel HTTPS).

## Cliente → Servidor

| type | Campos | Notas |
|---|---|---|
| `join` | `room`, `name` | Obligatorio como primer mensaje (límite de 5 s). Sala: 4 a 8 caracteres alfanuméricos (se normaliza a mayúsculas). Nombre: 1 a 20 caracteres (letras, números, espacio, `_ . -`). |
| `op` | `op: { opId, kind, elementId, baseVersion?, payload }` | `opId` único por operación (lo genera el cliente). |
| `cursor` | `x`, `y` | Se limita en el servidor con `throttleTime` y no se devuelve al emisor. |

### Operaciones (`op.kind`)
- `create`: `payload: { type, props }`
  - `stroke`: `x, y, points: [[dx,dy],...], color, width` (puntos relativos a `x,y`, máx. 2000)
  - `rect` / `ellipse`: `x, y, w, h, color`
  - `note`: `x, y, text (≤500), color`
- `move`: `payload: { x, y }` (posición absoluta).
- `update`: `payload: { props: { ...subconjunto de props del tipo } }`.
- `delete`: sin payload.
- Colores `#rrggbb`; coordenadas entre -10000 y 10000.
- `baseVersion` (opcional): versión del elemento que el cliente conocía al editar. Si no coincide con la del servidor, la operación **se acepta** (gana la última aceptada) y se marca `conflict: true` y `overwrote: { version, by }`. El cliente web envía `baseVersion` solo en el primer movimiento de cada arrastre.

## Servidor → Cliente

| type | Campos | Destinatario |
|---|---|---|
| `welcome` | `userId, room, name` | Solo al que entra. `userId` identifica la conexión (cambia en cada reconexión). |
| `snapshot` | `seq, elements[], history[] (últimos 50), users[]` | Solo al que entra o reconecta. Reemplaza todo el estado local. |
| `applied` | `seq, opId, kind, elementId, element\|null, by, at, elementVersion, conflict, overwrote, origin` | Toda la sala. **Es también la confirmación (ack)** para el emisor: `origin === userId` y mismo `opId`. `seq` es consecutivo; un hueco obliga a resincronizar. |
| `rejected` | `to, opId, error: { code, message }` | Solo a la conexión `to`. |
| `presence` | `users: [{ id, name, joinedAt }]` | Toda la sala |
| `cursor` | `userId, x, y` | Toda la sala, menos el dueño |
| `error` | `error: { code, message }` | Solo al emisor (mensaje mal formado, no unido, etc.) |

### Códigos de error
`invalid_room_code, invalid_user_name, invalid_message, invalid_operation, invalid_context, unknown_kind, invalid_payload, element_exists, element_not_found, not_joined, already_joined, rate_limited, room_full, server_busy, join_timeout, internal_error`.

## Límites y comportamiento del servidor
| Aspecto | Valor |
|---|---|
| Tamaño máximo de mensaje | 256 KB (si se excede, el servidor cierra con 1009) |
| Ritmo por conexión | cubeta de 150 mensajes, 100/s de reposición (`rate_limited`) |
| Usuarios por sala / salas | 20 / 100 |
| Tiempo para identificarse (`join`) | 5 s (cierra con código 4001) |
| Heartbeat ping/pong | 30 s |
| Sala vacía | conserva su estado 10 min (permite que un único usuario reconecte) y luego se libera |
| Origen | solo mismo origen (o sin encabezado `Origin`) |

## Cómo está armado el servidor (referencia)
`server/shell/server.js` solo parsea, aplica límites y delega: `parseClientMessage` (núcleo) → `registry.push(sala, mensaje)` → pipeline RxJS de la sala → `applyOperation` (núcleo). Los eventos de salida vuelven por `applied$`, `rejected$` y `presence$`, que el `registry` reparte a los sockets de la sala.
