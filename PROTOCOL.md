# Protocolo de eventos y guía de integración (Persona A → Persona B)

Fuente de verdad del contrato: `shared/protocol.js`. Cualquier cambio se acuerda entre ambos.

## Cliente → Servidor (JSON por WebSocket)

| type | Campos | Notas |
|---|---|---|
| `join` | `room`, `name` | El shell valida con `validateRoomCode` y `validateUserName` (devuelven `ok(valorNormalizado)`). |
| `op` | `op: { opId, kind, elementId, baseVersion?, payload }` | `opId` único por operación (lo genera el cliente). |
| `cursor` | `x`, `y` | Se limita en el servidor (throttle); el cliente puede enviarlo libremente. |

### Operaciones (`op.kind`)
- `create`: `payload: { type, props }`. Tipos: `stroke`, `rect`, `ellipse`, `note`.
  - `stroke`: `x, y, points: [[dx,dy],...], color, width`
  - `rect` / `ellipse`: `x, y, w, h, color`
  - `note`: `x, y, text, color`
- `move`: `payload: { x, y }` (posición absoluta).
- `update`: `payload: { props: { ...subconjunto de props } }`.
- `delete`: sin payload.
- `baseVersion`: versión del elemento que el cliente vio al editarlo. Si no coincide con la del servidor,
  la operación se **acepta** (gana la última aceptada) y se marca `conflict: true`.

## Servidor → Cliente

| type | Campos | Destinatario |
|---|---|---|
| `welcome` | `userId, room, name` | Solo al nuevo socket, antes del snapshot |
| `error` | `error: { code, message }` | Solo al socket afectado |
| `snapshot` | `seq, elements[], history[], users[]` | Solo al que entra o reconecta |
| `applied` | `seq, opId, kind, elementId, element\|null, by, at, elementVersion, conflict, overwrote, origin` | Toda la sala. `origin` = id de conexión de quien envió (úsenlo como ACK: si `origin` es la propia conexión, se confirma `opId`). |
| `rejected` | `to, opId, error: { code, message }` | Solo a la conexión `to` |
| `presence` | `users: [{ id, name, joinedAt }]` | Toda la sala |
| `cursor` | `userId, x, y` | Toda la sala (excepto, opcionalmente, el emisor) |

Códigos de error: `invalid_room_code, invalid_user_name, invalid_operation, invalid_context, unknown_kind, invalid_payload, element_exists, element_not_found, invalid_message, join_timeout, already_joined, not_joined, rate_limited, room_full, server_busy, internal_error`.

## Cómo usar el pipeline desde el shell (B)

```js
import { createRoomPipeline } from './server/rx/room-pipeline.js';
import { validateRoomCode, validateUserName } from './server/core/validation.js';

const rooms = new Map(); // code -> pipeline

function getRoom(code) {
  if (!rooms.has(code)) {
    const room = createRoomPipeline({ code });
    room.applied$.subscribe((e) => broadcast(code, e));       // a todos los sockets de la sala
    room.rejected$.subscribe((e) => sendTo(e.to, e));         // solo al emisor
    room.presence$.subscribe((e) => broadcast(code, e));
    rooms.set(code, room);
  }
  return rooms.get(code);
}

// join: validar, crear/obtener sala, registrar presencia y enviar snapshot
const roomCode = validateRoomCode(msg.room);   // { ok, value | error }
const userName = validateUserName(msg.name);
// si !ok -> enviar { type: 'error', error: result.error } y no registrar
const room = getRoom(roomCode.value);
room.push({ type: 'join', user: { id: connId, name: userName.value } });
send(socket, { type: 'welcome', userId: connId, room: roomCode.value, name: userName.value });
send(socket, room.getSnapshot());

// op / cursor
room.push({ type: 'op', user: { id: connId, name: userName.value }, op: msg.op });
room.push({ type: 'cursor', userId: connId, x: msg.x, y: msg.y });

// cierre de socket
room.push({ type: 'leave', userId: connId });
// si queda vacía: iniciar temporizador de 10 minutos; cancelar al entrar otro usuario.
// al vencer sin usuarios: room.dispose(); rooms.delete(code)
```

Reglas para el shell:
1. Nunca modificar `room.getState()`; es de solo lectura (el núcleo lo reemplaza por uno nuevo).
2. El shell **no** valida reglas de dominio; solo parsea JSON y delega con `push`.
3. Envuelvan `JSON.parse` en `try/catch` y respondan `error` ante JSON inválido.
4. Al reconectar, el cliente vuelve a enviar `join` y recibe `snapshot` con el estado vigente.
5. `room.getMetrics()` / `room.metrics$` exponen contadores (aceptadas, rechazadas, conflictos).
6. La confirmación asíncrona con *timeout* (`ack`) es de B: una `Promise` que se resuelve al recibir `applied` con el `opId` propio y se rechaza tras N ms.
