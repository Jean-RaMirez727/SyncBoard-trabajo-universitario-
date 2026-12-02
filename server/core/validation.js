import { ok, err } from './result.js';
import { ERR, ELEMENT_TYPES, LIMITS } from '../../shared/protocol.js';

export const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const inRange = (min, max) => (v) => isNum(v) && v >= min && v <= max;

const coord = inRange(-LIMITS.COORD, LIMITS.COORD);
const size = inRange(1, LIMITS.SIZE_MAX);
const isColor = (v) => typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v);
const isText = (v) => typeof v === 'string' && v.length <= LIMITS.TEXT_MAX;
const isPoints = (v) =>
  Array.isArray(v) &&
  v.length >= 1 &&
  v.length <= LIMITS.POINTS_MAX &&
  v.every((p) => Array.isArray(p) && p.length === 2 && p.every(coord));

// Esquema por tipo de elemento: propiedad -> predicado.
const SCHEMAS = Object.freeze({
  stroke: { x: coord, y: coord, points: isPoints, color: isColor, width: inRange(1, LIMITS.WIDTH_MAX) },
  rect: { x: coord, y: coord, w: size, h: size, color: isColor },
  ellipse: { x: coord, y: coord, w: size, h: size, color: isColor },
  note: { x: coord, y: coord, text: isText, color: isColor },
});

export const isElementType = (t) => ELEMENT_TYPES.includes(t);

// partial=false: exige todas las propiedades (crear). partial=true: subconjunto (actualizar).
export const validateProps = (type, props, { partial = false } = {}) => {
  const schema = SCHEMAS[type];
  if (!schema) return err(ERR.INVALID_PAYLOAD, `Tipo de elemento desconocido: ${String(type)}`);
  if (!isPlainObject(props)) return err(ERR.INVALID_PAYLOAD, 'props debe ser un objeto');
  const keys = Object.keys(props);
  const unknown = keys.filter((k) => !Object.hasOwn(schema, k));
  if (unknown.length > 0) return err(ERR.INVALID_PAYLOAD, `Propiedades no permitidas: ${unknown.join(', ')}`);
  const invalid = keys.filter((k) => !schema[k](props[k]));
  if (invalid.length > 0) return err(ERR.INVALID_PAYLOAD, `Valores inválidos: ${invalid.join(', ')}`);
  if (partial && keys.length === 0) return err(ERR.INVALID_PAYLOAD, 'props no puede estar vacío');
  if (!partial) {
    const missing = Object.keys(schema).filter((k) => !Object.hasOwn(props, k));
    if (missing.length > 0) return err(ERR.INVALID_PAYLOAD, `Faltan propiedades: ${missing.join(', ')}`);
  }
  return ok(props);
};

export const validatePosition = (payload) =>
  isPlainObject(payload) && coord(payload.x) && coord(payload.y)
    ? ok({ x: payload.x, y: payload.y })
    : err(ERR.INVALID_PAYLOAD, 'move requiere {x, y} numéricos dentro de rango');

// Normaliza (trim + mayúsculas) y valida el código de sala.
export const validateRoomCode = (code) => {
  if (typeof code !== 'string') return err(ERR.INVALID_ROOM_CODE, 'El código de sala debe ser texto');
  const normalized = code.trim().toUpperCase();
  return /^[A-Z0-9]{4,8}$/.test(normalized)
    ? ok(normalized)
    : err(ERR.INVALID_ROOM_CODE, 'El código debe tener de 4 a 8 caracteres alfanuméricos');
};

export const validateUserName = (name) => {
  if (typeof name !== 'string') return err(ERR.INVALID_USER_NAME, 'El nombre debe ser texto');
  const trimmed = name.trim();
  return trimmed.length >= 1 && trimmed.length <= LIMITS.USER_NAME_MAX && /^[\p{L}\p{N} _.-]+$/u.test(trimmed)
    ? ok(trimmed)
    : err(ERR.INVALID_USER_NAME, `Nombre inválido (1 a ${LIMITS.USER_NAME_MAX} caracteres, letras, números, espacio, _ . -)`);
};
