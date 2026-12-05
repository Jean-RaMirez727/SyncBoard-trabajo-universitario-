// Contrato compartido entre cliente y servidor (Fase 0 / H0).
// Cualquier cambio aquí debe acordarse entre A y B.

export const C2S = Object.freeze({ JOIN: 'join', OP: 'op', CURSOR: 'cursor' });

export const S2C = Object.freeze({
  WELCOME: 'welcome',
  SNAPSHOT: 'snapshot',
  APPLIED: 'applied',
  REJECTED: 'rejected',
  PRESENCE: 'presence',
  CURSOR: 'cursor',
  ERROR: 'error',
});

export const OP_KINDS = Object.freeze({
  CREATE: 'create',
  MOVE: 'move',
  UPDATE: 'update',
  DELETE: 'delete',
});

export const ELEMENT_TYPES = Object.freeze(['stroke', 'rect', 'ellipse', 'note']);

export const ERR = Object.freeze({
  INVALID_ROOM_CODE: 'invalid_room_code',
  INVALID_USER_NAME: 'invalid_user_name',
  INVALID_OPERATION: 'invalid_operation',
  INVALID_CONTEXT: 'invalid_context',
  UNKNOWN_KIND: 'unknown_kind',
  INVALID_PAYLOAD: 'invalid_payload',
  ELEMENT_EXISTS: 'element_exists',
  ELEMENT_NOT_FOUND: 'element_not_found',
  INTERNAL: 'internal_error',
  INVALID_MESSAGE: 'invalid_message',
  JOIN_TIMEOUT: 'join_timeout',
  ALREADY_JOINED: 'already_joined',
  NOT_JOINED: 'not_joined',
  RATE_LIMITED: 'rate_limited',
  ROOM_FULL: 'room_full',
  SERVER_BUSY: 'server_busy',
});

export const LIMITS = Object.freeze({
  MESSAGE_MAX_BYTES: 256 * 1024,
  COORD: 10000,
  SIZE_MAX: 5000,
  WIDTH_MAX: 50,
  POINTS_MAX: 2000,
  TEXT_MAX: 500,
  HISTORY_MAX: 500,
  SNAPSHOT_HISTORY: 50,
  USER_NAME_MAX: 20,
});

export const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
