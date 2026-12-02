// Functional Core: interpretación PURA de los mensajes que llegan por el socket.
// El shell solo entrega el texto recibido; aquí se decide si es válido y qué significa.

import { ok, err } from './result.js';
import { isPlainObject, validateRoomCode, validateUserName } from './validation.js';
import { C2S, ERR, LIMITS } from '../../shared/protocol.js';

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

const parseJson = (raw) => {
  try {
    return ok(JSON.parse(raw));
  } catch {
    return err(ERR.INVALID_MESSAGE, 'El mensaje no es JSON válido');
  }
};

// Un intérprete por tipo de mensaje (despacho por tabla, sin if/else encadenados).
const INTERPRETERS = {
  [C2S.JOIN]: (m) => {
    const room = validateRoomCode(m.room);
    if (!room.ok) return room;
    const name = validateUserName(m.name);
    if (!name.ok) return name;
    return ok({ type: C2S.JOIN, room: room.value, name: name.value });
  },
  [C2S.OP]: (m) =>
    isPlainObject(m.op) ? ok({ type: C2S.OP, op: m.op }) : err(ERR.INVALID_MESSAGE, 'op debe ser un objeto'),
  [C2S.CURSOR]: (m) =>
    isNum(m.x) && isNum(m.y) ? ok({ type: C2S.CURSOR, x: m.x, y: m.y }) : err(ERR.INVALID_MESSAGE, 'cursor requiere x e y numéricos'),
};

// texto crudo -> Result<mensaje normalizado>
export const parseClientMessage = (raw) => {
  if (typeof raw !== 'string') return err(ERR.INVALID_MESSAGE, 'Se esperaba un mensaje de texto');
  if (raw.length > LIMITS.MESSAGE_MAX_BYTES) return err(ERR.INVALID_MESSAGE, 'Mensaje demasiado grande');
  const parsed = parseJson(raw);
  if (!parsed.ok) return parsed;
  const msg = parsed.value;
  if (!isPlainObject(msg)) return err(ERR.INVALID_MESSAGE, 'El mensaje debe ser un objeto JSON');
  const interpret = Object.hasOwn(INTERPRETERS, msg.type) ? INTERPRETERS[msg.type] : null;
  return interpret ? interpret(msg) : err(ERR.INVALID_MESSAGE, `Tipo de mensaje desconocido: ${String(msg.type).slice(0, 30)}`);
};
